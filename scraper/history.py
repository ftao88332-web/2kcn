"""拍卖成交历史采集：全局游标翻页 → 标准化 → 幂等批量写入 Worker/D1。

设计要点（对应用户已确认的 SPEC）：
  1. 成交 ID 用源接口真实 id，唯一键是 (source_pool, sale_id)；
  2. platform 由采集池推导，再用 id 前缀交叉校验；冲突/未知前缀记异常，不静默归类；
  3. 徽章只到等级：hof / legend / gold / unknown，映射版本号随数据一起落库；
  4. 补录（history-backfill）与增量（history-incremental）各自维护游标，互不覆盖；
  5. 限速：≥1.5 秒/页 + 抖动 + 指数退避，被 Cloudflare 拦时退避重试而不是空转。
"""
import datetime as dt
import hashlib
import json
import os
import random
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = "https://2kdb.net/api/trpc"
PROC = "auctionHouse.getSalesHistory"
VERSION = "27"
BADGE_MAPPING_VERSION = "2k27-v1"

# 采集池 → 平台（实测 xbox≡pc、playstation≡consoles）
POOL_PLATFORM = {
    "pc": "pc",
    "xbox": "pc",
    "consoles": "consoles",
    "playstation": "consoles",
}
POOLS = ("pc", "consoles")

# 徽章等级 id 集合，来自 2KDB 前端包（版本 27）
HOF_27 = {
    3, 11, 15, 19, 27, 31, 47, 63, 79, 91, 95, 99, 111, 115, 123, 127, 135, 139, 179, 191,
    203, 207, 215, 239, 255, 259, 267, 359, 363, 367, 375, 379, 387, 403, 415, 419, 431,
    502, 507, 512, 517, 522, 527, 532, 537, 542, 547, 552, 557, 562, 567, 572, 577,
}
LEGEND_27 = {
    436, 438, 439, 440, 442, 443, 444, 445, 447, 448, 449, 450, 451, 452, 453, 454, 455, 456,
    460, 462, 463, 464, 466, 469, 470, 471, 473, 480, 481, 482, 484, 485, 487, 491, 494, 495,
    498, 503, 508, 513, 518, 523, 528, 533, 538, 543, 548, 553, 558, 563, 568, 573, 578,
}
GOLD_27 = {
    2, 10, 14, 18, 26, 30, 46, 62, 78, 90, 94, 98, 110, 114, 122, 126, 134, 138, 178, 190,
    202, 206, 214, 238, 254, 258, 266, 358, 362, 366, 374, 378, 386, 402, 414, 418, 430,
    501, 506, 511, 516, 521, 526, 531, 536, 541, 546, 551, 556, 561, 566, 571, 576,
}

# 已知 id 前缀 → 平台
PREFIX_PLATFORM = (
    ("360287970", "pc"),
    ("720575940", "consoles"),
    ("288230376", "consoles"),
    ("144115188", "consoles"),
    ("216172782", "consoles"),
)


def badge_level(badge_id: int, version: str = VERSION) -> str:
    """徽章 id → 等级。规则只认已验证的集合，落不进任何集合就是 unknown。"""
    if badge_id in HOF_27:
        return "hof"
    if badge_id in LEGEND_27:
        return "legend"
    if badge_id in GOLD_27:
        return "gold"
    return "unknown"


def platform_from_id(sale_id: str) -> str | None:
    for prefix, plat in PREFIX_PLATFORM:
        if sale_id.startswith(prefix):
            return plat
    if sale_id.isdigit() and 5 <= len(sale_id) <= 9:
        return "consoles"
    return None


def platform_of(pool: str, sale_id: str) -> tuple[str, str | None]:
    """返回 (platform, anomaly)。anomaly 非空表示池与前缀冲突，需要上报而不是入库。"""
    plat = POOL_PLATFORM[pool]
    guess = platform_from_id(sale_id)
    if guess is None:
        return plat, f"未知 id 前缀 {sale_id[:10]}…"
    if guess != plat:
        return plat, f"池 {pool} 前缀 {sale_id[:10]}… 判为 {guess}"
    return plat, None


def iso_to_unix(s: str) -> int:
    return int(dt.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp())


class Fetcher:
    """限速 + 退避的成交翻页器。"""

    def __init__(self, min_interval: float = 1.6, timeout: float = 40.0):
        self.min_interval = min_interval
        self.timeout = timeout
        self._last = 0.0
        self.stats = {"requests": 0, "blocked": 0, "retries": 0}

    def _pace(self) -> None:
        gap = time.time() - self._last
        need = self.min_interval + random.uniform(0, 0.6)
        if gap < need:
            time.sleep(need - gap)
        self._last = time.time()

    def _request(self, platform: str, cursor: dict | None, limit: int) -> dict:
        payload = {"version": VERSION, "platform": platform, "limit": limit}
        if cursor:
            payload["cursor"] = {"value": cursor["value"], "id": cursor["id"]}
        url = (f"{BASE}/{PROC}?input="
               + urllib.parse.quote(json.dumps({"json": payload})))
        req = urllib.request.Request(url, headers={
            "User-Agent": "2kcn-scraper/0.2",
            "Accept-Language": "en-US,en;q=0.9",
            "Referer": "https://2kdb.net/auction-house",
        })

        for attempt in range(5):
            self._pace()
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                    self.stats["requests"] += 1
                    body = json.loads(resp.read())
                data = body["result"]["data"]
                return data.get("json", data)
            except urllib.error.HTTPError as exc:
                detail = exc.read()[:200].decode("utf-8", "ignore")
                if exc.code == 429 or "<!doctype html" in detail.lower():
                    self.stats["blocked"] += 1
                    time.sleep(min(60, 6 * (2 ** attempt)) + random.uniform(0, 3))
                    self.stats["retries"] += 1
                    continue
                raise
            except Exception:
                self.stats["retries"] += 1
                time.sleep(3 + attempt * 4)
        raise RuntimeError(f"连续 {5} 次失败：{platform} cursor={cursor}")

    def page(self, platform: str, cursor: dict | None = None, limit: int = 60) -> tuple[list[dict], dict | None]:
        data = self._request(platform, cursor, limit)
        return data.get("sales") or [], data.get("nextCursor")


def normalize(sale: dict, pool: str) -> tuple[dict | None, str | None]:
    """源记录 → Worker 入参。返回 (记录, 异常说明)。"""
    sale_id = str(sale.get("id") or "").strip()
    if not sale_id:
        return None, "缺 sale_id"

    platform, anomaly = platform_of(pool, sale_id)
    if anomaly:
        return None, anomaly

    player = sale.get("player") or {}
    cid = player.get("relationId")
    if not cid:
        return None, "缺 card_id"

    badges_raw = sale.get("userCardBadge") or []
    badges = []
    for b in badges_raw:
        try:
            bid = int(b)
        except (TypeError, ValueError):
            continue
        badges.append({"id": bid, "level": badge_level(bid)})

    counts = {"hof": 0, "legend": 0, "gold": 0, "unknown": 0}
    for b in badges:
        counts[b["level"]] += 1

    end = sale.get("endtimeUtc")
    if not end:
        return None, "缺 endtimeUtc"

    record = {
        "sale_id": sale_id,
        "source_pool": pool,
        "card_id": int(cid),
        "player_id": player.get("playerId"),
        "player_name": player.get("name"),
        "overall": player.get("overall"),
        "tier": player.get("tier"),
        "collection": player.get("collection"),
        "theme": player.get("theme"),
        "sold_price": int(sale.get("soldPrice") or 0),
        "buyout_value": int(sale.get("buyoutValue") or 0),
        "bid_count": int(sale.get("bidCount") or 0),
        "avg_price": sale.get("averagePrice"),
        "sold_at": iso_to_unix(end),
        "badges": badges,
        "badge_count": len(badges),
        "hof_count": counts["hof"],
        "legend_count": counts["legend"],
        "gold_count": counts["gold"],
        "foil": int(sale.get("foil") or 0),
        "is_original": int(sale.get("isOriginal") or 0),
        "serial_number": sale.get("serialNumber"),
        "max_number": sale.get("maxNumber"),
        "raw_hash": hashlib.sha1(
            json.dumps(sale, sort_keys=True, separators=(",", ":")).encode()
        ).hexdigest(),
    }
    return record, None


def pull(fetcher: Fetcher, pool: str, pages: int = 1, cursor: dict | None = None):
    """连续取若干页，返回 (记录列表, 异常列表, 下一页游标)。"""
    records, anomalies = [], []
    for _ in range(pages):
        sales, nxt = fetcher.page(pool, cursor)
        if not sales:
            return records, anomalies, None
        for s in sales:
            rec, why = normalize(s, pool)
            if rec:
                records.append(rec)
            else:
                anomalies.append({"sale_id": s.get("id"), "reason": why})
        cursor = nxt
        if not nxt:
            break
    return records, anomalies, cursor


# ---------- Worker 侧 ----------

def _post(url: str, token: str, body: dict, timeout: float = 60.0) -> dict:
    data = json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, method="POST", headers={
        "content-type": "application/json",
        "authorization": f"Bearer {token}",
        "user-agent": "2kcn-history/0.1",
    })
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read())


def _get(url: str, token: str = "", timeout: float = 30.0) -> dict:
    headers = {"user-agent": "2kcn-history/0.1"}
    if token:
        headers["authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read())


def push_batch(api: str, token: str, records: list[dict], *, collector: str,
               platform: str, run_id: str, started_at: int) -> dict:
    """按 200 条一批提交；单批失败不影响已成功的批次，游标继续由调用方决定。"""
    totals = {"inserted": 0, "duplicates": 0, "failed": 0, "badges_inserted": 0}
    for i in range(0, len(records), 200):
        chunk = records[i: i + 200]
        res = _post(f"{api}/internal/ingest", token, {
            "collector": collector,
            "platform": platform,
            "run_id": f"{run_id}-{i // 200}",
            "started_at": started_at,
            "sales": chunk,
        })
        for k in ("inserted", "duplicates", "failed", "badges_inserted"):
            totals[k] += int(res.get(k) or 0)
    return totals


def get_state(api: str, token: str, collector: str, platform: str) -> dict | None:
    res = _get(f"{api}/internal/state?collector={collector}&platform={platform}", token)
    return res.get("state")


def put_state(api: str, token: str, collector: str, platform: str,
              cursor: dict | None, status: str = "ok", full_scan: bool = False) -> None:
    _post(f"{api}/internal/state", token, {
        "collector": collector,
        "platform": platform,
        "cursor": cursor,
        "status": status,
        "full_scan": full_scan,
    })


def api_from_env() -> tuple[str, str]:
    return (os.environ.get("HISTORY_API", "").rstrip("/"),
            os.environ.get("HISTORY_TOKEN", ""))

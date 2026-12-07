"""真实在售挂单采集（2KDB auctionHouse.getAllActiveListings）。

实测结论（2026-12 多轮采样）：
  2KDB 公开接口只返回“临近结束”的挂单，不存在全量在售清单。
  单轮可见约 24 条（主机）+ 9 条（PC），单条可见时长中位 ~150 秒，最长 ~172 秒。
因此本模块只做滚动采集与状态维护：不推断、不补位、不拿成交记录冒充挂单。

产出 site/public/data/listings.json：
  {ts, serverNow, scan:{status,lastOkAt,lastAttemptAt,platforms}, items:[...]}

scan.status 语义（前端空态据此区分原因）：
  ok       两个价格池都完整拉取成功 —— 此时才允许清理已结束/失联条目
  partial  只成功一个池 —— 保留旧条目，标注可能过期
  failed   全部失败 —— 保留旧条目，标注数据不可用

条目字段（全部来自接口，无派生价格）：
  id 挂单唯一 ID / c 卡 relationId / n 名称 / ov 总评 / tier 卡种 / th 系列
  p 平台 / b 当前出价 / nb 竞标数 / o 一口价(0=无) / bd 徽章数
  e 结束时间 / f 本站首次采集到 / l 最后一次采集到
"""
import datetime as dt
import json
import os

from .common import Client
from .market import _trpc_get

VERSION = "27"
PLATFORMS = ("consoles", "pc")
MAX_ITEMS = 800
# 完整扫描成功时，保留“已结束但刚结束”多久（秒）：仅用于让页面上的条目自然收尾
KEEP_AFTER_END = 0
# partial/failed 时，超过这个时长没再被看到的条目视为失联（仅提示，不删除）
STALE_SECONDS = 900

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                        "site", "public", "data")
PATH = os.path.join(DATA_DIR, "listings.json")


def _iso(ts: dt.datetime | None = None) -> str:
    return (ts or dt.datetime.now(dt.timezone.utc)).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse(iso: str | None) -> dt.datetime | None:
    if not iso:
        return None
    try:
        return dt.datetime.fromisoformat(iso.replace("Z", "+00:00"))
    except ValueError:
        return None


def _fetch_platform(http: Client, platform: str) -> tuple[bool, list[dict], str | None]:
    """单池拉取：返回 (成功?, 原始 listings, 服务端时间)。"""
    try:
        rows = _trpc_get(http, ["auctionHouse.getAllActiveListings"],
                         [{"version": VERSION, "platform": platform,
                           "limit": 60, "direction": "asc"}])
    except Exception as exc:
        print(f"[warn] listings {platform}: {exc}")
        return False, [], None
    payload = rows[0] if rows else None
    if not isinstance(payload, dict):
        print(f"[warn] listings {platform}: 空响应")
        return False, [], None
    return True, payload.get("listings") or [], payload.get("serverNow")


def _normalise(item: dict, seen_at: str) -> dict | None:
    pid = item.get("id")
    player = item.get("player") or {}
    cid = player.get("relationId")
    if not pid or not cid:
        return None
    return {
        "id": str(pid),
        "c": cid,
        "n": player.get("name"),
        "ov": player.get("overall"),
        "tier": player.get("tier"),
        "th": player.get("theme") or player.get("collection"),
        "p": item.get("platform") or "consoles",
        "b": item.get("current_high_bid"),
        "nb": item.get("bid_count"),
        "o": item.get("buyout_value") or 0,
        "bd": len(item.get("user_card_badge") or []),
        "e": item.get("endtime_utc"),
        "f": seen_at,
        "l": seen_at,
    }


def load_baseline() -> dict:
    """读回上一次发布的 listings.json（CI 每个 job 是全新进程，必须续上）。"""
    empty = {"ts": None, "serverNow": None,
             "scan": {"status": "failed", "lastOkAt": None, "lastAttemptAt": None,
                      "platforms": {}},
             "items": []}
    text = None
    token = os.environ.get("GITHUB_TOKEN")
    repo = os.environ.get("PRICES_REPO") or os.environ.get("GITHUB_REPOSITORY")
    if token and repo:
        try:
            import base64
            import urllib.request
            url = f"https://api.github.com/repos/{repo}/contents/data/listings.json?ref=gh-pages"
            req = urllib.request.Request(url, headers={
                "Authorization": f"Bearer {token}",
                "Accept": "application/vnd.github+json",
                "User-Agent": "2kcn-prices",
            })
            with urllib.request.urlopen(req, timeout=40) as resp:
                meta = json.loads(resp.read() or b"{}")
            if meta.get("content"):
                text = base64.b64decode(meta["content"]).decode("utf-8")
        except Exception as exc:
            print(f"[warn] listings 基线（Contents API）: {exc}")
    if text is None:
        try:
            import urllib.request
            repo = repo or "ftao88332-web/ftao88332-web.github.io"
            url = (f"https://raw.githubusercontent.com/{repo}/gh-pages/data/listings.json"
                   f"?t={int(dt.datetime.now().timestamp())}")
            req = urllib.request.Request(url, headers={"User-Agent": "2kcn-prices"})
            with urllib.request.urlopen(req, timeout=40) as resp:
                text = resp.read().decode("utf-8")
        except Exception as exc:
            print(f"[warn] listings 基线（raw）: {exc}")
    if not text:
        return empty
    try:
        doc = json.loads(text)
    except ValueError:
        return empty
    if not isinstance(doc.get("items"), list):
        return empty
    print(f"[base] listings {len(doc['items'])} 条 / scan {doc.get('scan', {}).get('status')}")
    return doc


def poll(http: Client, doc: dict) -> dict:
    """一轮采集（两个池）→ 合并进 doc，返回 doc。"""
    now = dt.datetime.now(dt.timezone.utc)
    seen_at = _iso(now)
    olds = {str(x["id"]): x for x in (doc.get("items") or []) if x.get("id")}

    results = {}
    server_now = None
    for platform in PLATFORMS:
        ok, rows, srv = _fetch_platform(http, platform)
        results[platform] = (ok, rows)
        if ok and srv:
            server_now = srv

    hits = 0
    for platform, (ok, rows) in results.items():
        if not ok:
            continue
        for raw in rows:
            item = _normalise(raw, seen_at)
            if not item:
                continue
            hits += 1
            prev = olds.get(item["id"])
            if prev:
                item["f"] = prev.get("f") or item["f"]   # 首次采集时间一旦确定不再变
            olds[item["id"]] = item

    ok_count = sum(1 for ok, _ in results.values() if ok)
    status = "ok" if ok_count == len(PLATFORMS) else ("partial" if ok_count else "failed")

    items = list(olds.values())
    if status == "ok":
        # 只有完整成功才清理：已结束的移除，失联超时的移除
        cutoff = now - dt.timedelta(seconds=KEEP_AFTER_END)
        kept = []
        for it in items:
            end = _parse(it.get("e"))
            if end and end <= cutoff:
                continue
            last = _parse(it.get("l"))
            if last and (now - last).total_seconds() > STALE_SECONDS:
                continue
            kept.append(it)
        items = kept

    items.sort(key=lambda x: (x.get("e") or "", x.get("id")))
    if len(items) > MAX_ITEMS:
        items = items[:MAX_ITEMS]

    scan = dict(doc.get("scan") or {})
    scan.update({
        "status": status,
        "lastAttemptAt": seen_at,
        "platforms": {p: ("ok" if ok else "failed") for p, (ok, _) in results.items()},
    })
    if status == "ok":
        scan["lastOkAt"] = seen_at

    doc.update({"ts": seen_at, "serverNow": server_now or doc.get("serverNow"),
                "scan": scan, "items": items})
    print(f"[listings] round: 本次 {hits} 条 / 库内 {len(items)} 条 / scan {status}")
    return doc


def write(doc: dict) -> None:
    os.makedirs(DATA_DIR, exist_ok=True)
    with open(PATH, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(doc, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"site/public/data/listings.json 已写 {len(doc.get('items') or [])} 条")

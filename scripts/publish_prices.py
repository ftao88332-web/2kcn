"""把本地行情文件写到 gh-pages（只更新 data/*.json，不触发整站重建）。

三个文件分工：
  prices.json  5 分钟一次的全量快照（含每卡最近成交与徽章数）
  live.json    1 分钟一次的活跃卡最新价 + 最近成交（供行情页/详情页实时刷新）
  hist.json    自建历史点位（24h 10 分钟粒度 / 7d 1 小时粒度）
  listings.json 真实在售挂单（采集端已在本地与上一版合并，这里原样发布）

依赖环境变量：GITHUB_TOKEN、PRICES_REPO（默认取 GITHUB_REPOSITORY）。
"""
import base64
import json
import os
import sys
import time
import urllib.error
import urllib.request

API = "https://api.github.com"
BRANCH = "gh-pages"
DATA = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    "site", "public", "data")


def call(url: str, token: str, method: str = "GET", body: dict | None = None) -> dict:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "2kcn-prices",
        "Content-Type": "application/json",
    })
    with urllib.request.urlopen(req, timeout=120) as resp:
        return json.loads(resp.read() or b"{}")


def merge_prices(old: dict, new: dict) -> dict:
    """新快照为准，本轮没抓到的卡保留上一版（条目自带更新时间，不会假装新鲜）。"""
    cards = dict(old.get("cards") or {})
    cards.update(new.get("cards") or {})
    new["cards"] = cards
    for key in ("active", "activePc"):
        if not new.get(key):
            new[key] = old.get(key) or []
    return new


def merge_hist(old: dict, new: dict) -> dict:
    """两个任务（1 分钟采样 / 15 分钟全库）可能各累积一段，按时间戳取并集。"""
    cards = dict(old.get("cards") or {})
    for cid, ent in (new.get("cards") or {}).items():
        cur = dict(cards.get(cid) or {})
        for key, arr in (ent or {}).items():
            merged = {p[0]: p[1] for p in (cur.get(key) or [])}
            for p in arr or []:
                merged[p[0]] = p[1]
            cur[key] = [[t, merged[t]] for t in sorted(merged)]
        cards[cid] = cur
    new["cards"] = cards
    return new


MERGERS = {"prices": merge_prices, "hist": merge_hist}


def publish(name: str, token: str, repo: str) -> bool:
    path = f"data/{name}.json"
    local = os.path.join(DATA, f"{name}.json")
    if not os.path.exists(local):
        print(f"[skip] 本地没有 {name}.json")
        return True
    with open(local, "r", encoding="utf-8") as fh:
        fresh = json.load(fh)

    url = f"{API}/repos/{repo}/contents/{path}"
    merger = MERGERS.get(name)
    for attempt in range(1, 4):
        try:
            sha = None
            payload = fresh
            same = False
            try:
                meta = call(f"{url}?ref={BRANCH}", token)
                sha = meta.get("sha")
                if meta.get("content"):
                    raw = base64.b64decode(meta["content"])
                    old = json.loads(raw)
                    payload = merger(old, fresh) if merger else fresh
                    old_text = json.dumps(old, ensure_ascii=False, separators=(",", ":"))
                    new_text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
                    same = old_text == new_text
            except urllib.error.HTTPError as exc:
                if exc.code != 404:
                    raise

            text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
            desc = (f"{len(payload.get('cards') or {})} 卡" if "cards" in payload
                    else f"{len(payload.get('items') or [])} 条挂单")
            print(f"{path}: 本轮 {desc} → 合并后 {len(text)} 字节")
            if same:
                print(f"{path}: 内容无变化，跳过")
                return True
            body = {"message": f"{name}: {time.strftime('%F %T UTC', time.gmtime())}",
                    "content": base64.b64encode(text.encode()).decode(), "branch": BRANCH}
            if sha:
                body["sha"] = sha
            res = call(url, token, "PUT", body)
            print(f"已发布 {path} @ {res.get('commit', {}).get('sha', '?')[:7]}")
            return True
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode(errors="ignore")[:300]
            print(f"[warn] {path} 第 {attempt} 次失败：HTTP {exc.code} {detail}")
        except Exception as exc:
            print(f"[warn] {path} 第 {attempt} 次失败：{exc}")
        time.sleep(4 * attempt)
    return False


def main() -> int:
    token = os.environ.get("GITHUB_TOKEN")
    repo = os.environ.get("PRICES_REPO") or os.environ.get("GITHUB_REPOSITORY")
    if not token or not repo:
        print("缺少 GITHUB_TOKEN / PRICES_REPO", file=sys.stderr)
        return 1
    ok = True
    for name in ("prices", "live", "hist", "listings"):
        ok = publish(name, token, repo) and ok
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())

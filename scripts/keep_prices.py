"""构建前把线上更新的行情快照留下来。

整站发布是 `git push --force` 到 gh-pages，会用仓库里的 data/*.json 覆盖线上；
而 prices-fast / prices-full 工作流直接写 gh-pages，不进 main。
所以在构建前逐个比 ts：线上更新就用线上的，否则保留仓库里的。

覆盖四个文件：prices（全量快照）/ live（1 分钟池）/ hist（区间点位）/ listings（在售挂单）。

用法：`python scripts/keep_prices.py`（取不到线上数据时安静跳过，不影响发布）
"""
import json
import os
import time
import urllib.request

NAMES = ("prices", "live", "hist", "listings")
DATA = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    "site", "public", "data")


def fetch_live(name: str) -> dict | None:
    """优先 raw.githubusercontent（CDN 不缓存），退回 Pages（Fastly 最多缓存 10 分钟）。"""
    repo = os.environ.get("GITHUB_REPOSITORY", "ftao88332-web/2kcn")
    urls = [f"https://raw.githubusercontent.com/{repo}/gh-pages/data/{name}.json",
            f"https://2kcardlab.top/data/{name}.json?t={int(time.time())}"]
    for url in urls:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "2kcn-build"})
            with urllib.request.urlopen(req, timeout=40) as resp:
                return json.loads(resp.read())
        except Exception as exc:
            print(f"[warn] {url} 取不到：{exc}")
    return None


def main() -> int:
    os.makedirs(DATA, exist_ok=True)
    for name in NAMES:
        local = os.path.join(DATA, f"{name}.json")
        cur = {}
        if os.path.exists(local):
            try:
                with open(local, encoding="utf-8") as fh:
                    cur = json.load(fh)
            except Exception:
                cur = {}
        live = fetch_live(name)
        if not live:
            print(f"[skip] {name}: 线上取不到，按仓库里的发布")
            continue
        if (live.get("ts") or "") > (cur.get("ts") or ""):
            with open(local, "w", encoding="utf-8", newline="\n") as fh:
                json.dump(live, fh, ensure_ascii=False, separators=(",", ":"))
            print(f"{name}: 沿用线上 {live.get('ts')}（仓库 {cur.get('ts') or '无'}）")
        else:
            print(f"{name}: 保留仓库 {cur.get('ts')}（线上 {live.get('ts') or '无'}）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

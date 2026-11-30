"""抓取真实出卡日期（2kdb date added），供卡库"最新出卡"排序使用。

  python scripts/fetch_release_dates.py

输入：无（走 players.getPlayersForTable 列表，cols 含 date）
输出：scraper/out/release_dates.json  {"<card_id>": "YYYY-MM-DD"}
说明：date 是 2kdb 上的 date added（真实发布日期），不是本站抓取时间。
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from scraper.common import Client                      # noqa: E402
from scraper.main import fetch_players_page, load_full  # noqa: E402

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "scraper", "out", "release_dates.json")


def day(raw: object) -> str | None:
    if not isinstance(raw, str) or len(raw) < 10:
        return None
    return raw[:10]


def main() -> None:
    http = Client()
    found: dict[str, str] = {}
    rows_total = 0
    for page in range(1, 41):
        rows = fetch_players_page(http, page, "27")
        if not rows:
            break
        rows_total += len(rows)
        for r in rows:
            d = day(r.get("date"))
            if d:
                found[str(r["relationId"])] = d
        print(f"page {page}: +{len(rows)} → {len(found)} dates")
        if len(rows) < 50:
            break

    pool = load_full()
    ids = [k for k, v in pool.items() if v.get("version") == "2k27"]
    missing = [i for i in ids if i not in found]
    with open(OUT, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(found, fh, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    print(f"列表 {rows_total} 行 / 日期 {len(found)} 条 / 库内 {len(ids)} 张 / 缺日期 {len(missing)} 张")
    if missing:
        print("缺失示例:", missing[:10])


if __name__ == "__main__":
    main()

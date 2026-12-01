"""抓取 2K27 徽章原版图标（每个 badge_id 一张），落到站点静态目录。

  python scripts/fetch_badge_icons.py

数据来源：2kdb 卡页里的签名图片地址（imgproxy 需要签名，无法自己拼 URL），
按"哪张卡拥有该徽章"反查卡页，从页面里提取徽章图地址再下载。
注意：图片文件名里的数字是 2kdb 的图标美术档位，不是徽章等级，等级由页面另行着色。

输出：site/public/img/badges/{badge_id}.webp
      site/data/badge_icons.json  {"badge_id": "/img/badges/xxx.webp"}
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from scraper.common import Client, S   # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CARDS = os.path.join(ROOT, "site", "data", "cards.json")
BADGE_DIR = os.path.join(ROOT, "site", "public", "img", "badges")
MANIFEST = os.path.join(ROOT, "site", "data", "badge_icons.json")

BADGE_URL_RE = re.compile(
    r"https://img\.2kdb\.net/\S+?assets%2Fbadges%2F(\d+)%2F([a-z0-9]+)_(\d+)\.png"
)


def load_json(path: str, default):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return default


def main() -> None:
    cards = load_json(CARDS, [])
    manifest: dict[str, str] = load_json(MANIFEST, {})
    if not isinstance(manifest, dict):
        manifest = {}

    owned: set[str] = set()
    for row in cards:
        for slug, tier in (row.get("badges") or {}).items():
            if isinstance(tier, int) and tier > 0:
                owned.add(slug)

    todo = {b for b in owned if b not in manifest or not os.path.exists(
        os.path.join(ROOT, "site", "public", manifest.get(b, "").lstrip("/")) )}
    print(f"库内徽章 {len(owned)} 种，已有 {len(owned) - len(todo)}，待补 {len(todo)}")
    if not todo:
        print("无需补抓")
        return

    cover: dict[int, set[str]] = {}
    for row in cards:
        own = {s for s, t in (row.get("badges") or {}).items()
               if isinstance(t, int) and t > 0 and s in todo}
        if own:
            cover[row["id"]] = own

    http = Client()
    os.makedirs(BADGE_DIR, exist_ok=True)
    saved = 0
    pages = 0
    while todo and cover:
        cid = max(cover, key=lambda k: len(cover[k] & todo))
        hits = cover.pop(cid)
        if not (hits & todo):
            continue
        try:
            html = http.get(f"{S.base}/player/{cid}").text
        except Exception as exc:
            print(f"[fail] {cid}: {exc}")
            continue
        pages += 1
        found: dict[str, str] = {}
        for m in BADGE_URL_RE.finditer(html):
            found[m.group(2)] = m.group(0)
        for name, url in found.items():
            for slug in todo:
                if slug.replace("_", "") != name:
                    continue
                dst = os.path.join(BADGE_DIR, f"{slug}.webp")
                try:
                    data = http.get_binary(url)
                    with open(dst, "wb") as fh:
                        fh.write(data)
                except Exception as exc:
                    print(f"[warn] 下载失败 {slug}: {exc}")
                    break
                manifest[slug] = f"/img/badges/{slug}.webp"
                todo.discard(slug)
                saved += 1
                break
        print(f"  card {cid} → 已存 {saved}，剩 {len(todo)}")
        if pages % 5 == 0:
            with open(MANIFEST, "w", encoding="utf-8", newline="\n") as fh:
                json.dump(manifest, fh, ensure_ascii=False, separators=(",", ":"), sort_keys=True)

    with open(MANIFEST, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(manifest, fh, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    print(f"完成：抓页 {pages} 张，保存图标 {saved} 个，未覆盖 {len(todo)} 个")
    if todo:
        print("未覆盖:", sorted(todo))


if __name__ == "__main__":
    main()

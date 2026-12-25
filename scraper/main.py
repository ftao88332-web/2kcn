"""2K27 抓取命令行。

  python -m scraper.main parse <html> [--save]   # 解析单卡（调试）
  python -m scraper.main full27 [--limit N]      # 枚举全量并补抓（断点续跑）
  python -m scraper.main rescrape                # 用当前解析器重抓全部
  python -m scraper.main market                  # 实时行情 → prices.json

数据池：scraper/out/cards_full.json
站点数据：运行 `python scripts/build_index.py` 生成。
"""
import argparse
import datetime as dt
import json
import os
import sys
import time
import urllib.parse

from .common import BrowserClient, Client, S, out_dir, save_image
from .parse import best_image, card_row, parse_card, parse_images

FULL_PATH = os.environ.get("SCRAPER_POOL_FILE") or os.path.join(out_dir(), "cards_full.json")
INDEX_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                          "site", "data", "cards_index.json")
TRPC = f"{S.base}/api/trpc"
COLS_27 = ["average_price_playstation", "average_price_xbox", "badges_summary", "date",
           "height", "overall", "position", "weight", "wingspan"]


def load_full() -> dict[str, dict]:
    if os.path.exists(FULL_PATH):
        with open(FULL_PATH, "r", encoding="utf-8") as fh:
            return json.load(fh)
    return {}


def save_full(pool: dict[str, dict]) -> None:
    with open(FULL_PATH, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(pool, fh, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def fetch_player_json(client: Client, card_id: str) -> dict:
    """正式数据源：tRPC players.page（返回完整 player 对象，键名与 card_row 一致）。

    2kdb 详情页改成 SPA 后，页面 HTML 里已经没有卡片数据，只有卡面图链接。
    """
    body = {"0": {"json": int(card_id)}}
    url = (f"{TRPC}/players.page?batch=1&input="
           + urllib.parse.quote(json.dumps(body, separators=(",", ":")), safe=""))
    data = client.get(url).json()
    payload = (data[0].get("result") or {}).get("data", {}).get("json") or {}
    player = payload.get("player")
    if not isinstance(player, dict) or not player.get("relationId"):
        raise ValueError("players.page 没有返回卡片数据")
    return player


def _looks_like_image(data: bytes) -> bool:
    return (
        (data[:4] == b"RIFF" and data[8:12] == b"WEBP")
        or data[:8] == b"\x89PNG\r\n\x1a\n"
        or data[:3] == b"\xff\xd8\xff"
    )


def fetch_and_parse(client: Client, card_id: str, browser=None) -> dict | None:
    """卡片 JSON + 卡面图 → 结构化行。任何一步失败返回 None（计入失败数）。"""
    url = f"{S.base}/player/{card_id}"
    try:
        raw = fetch_player_json(client, card_id)
        row = card_row(raw, source_url=url, image_url=None)
    except Exception as exc:
        print(f"[fail] {card_id}: 卡片数据 {exc}")
        return None

    try:
        # 页面与图片同源（2kdb 边缘），用浏览器指纹客户端既绕 403，也比 httpx 快数倍。
        fetcher = browser or BrowserClient()
        html = fetcher.get_text(url)
        img = best_image(parse_images(html))
        if not img:
            raise ValueError("页面里没有卡面图链接")
        data = fetcher.get_binary(img)
        if len(data) < 4096 or not _looks_like_image(data):
            raise ValueError(f"卡面图异常（{len(data)}B，非有效图片）")
        row["image_url"] = save_image(
            data, f"players/{row['version']}/{card_id}.webp"
        )
    except Exception as exc:
        print(f"[fail] {card_id}: 卡面图 {exc}")
        return None
    return row


def fetch_players_page(http: Client, page: int, version: str = "27") -> list[dict]:
    """players.getPlayersForTable 单页（50 条）。"""
    body = {"0": {"json": {"page": page, "name": None, "f": None, "match": None,
                           "sort": None, "desc": None, "cols": COLS_27, "version": version}}}
    url = (f"{TRPC}/players.getPlayersForTable?batch=1&input="
           + urllib.parse.quote(json.dumps(body, separators=(",", ":")), safe=""))
    data = http.get(url).json()
    rows = (data[0].get("result") or {}).get("data", {}).get("json") or {}
    return rows.get("players") or []


def fetch_all_players(version: str = "27", max_pages: int = 80) -> list[dict]:
    """翻页直到空页/不足 50 条，拿到该版本全部卡（卡池扩容也跟得上）。"""
    http = Client()
    out: dict[int, dict] = {}
    for page in range(1, max_pages + 1):
        rows = fetch_players_page(http, page, version)
        if not rows:
            break
        for p in rows:
            out[p["relationId"]] = p
        if len(rows) < 50:
            break
    return list(out.values())


def cmd_parse(args: argparse.Namespace) -> int:
    parsed = parse_card(open(args.html_file, "r", encoding="utf-8").read())
    row = card_row(parsed["card"], source_url=args.url or "file://", image_url=None)
    if args.save:
        pool = load_full()
        pool[str(row["id"])] = row
        save_full(pool)
    print(json.dumps({"card": row, "images": parsed["images"][:6]},
                     ensure_ascii=False, indent=2)[:1600])
    return 0


def cmd_full27(args: argparse.Namespace) -> int:
    rows = fetch_all_players()
    pool = load_full()
    missing = [r for r in rows if str(r["relationId"]) not in pool]
    target = min(args.limit, len(missing))
    print(f"列表 {len(rows)} 张；库内 {len(pool)} 张；待补抓 {len(missing)} 张；本轮目标 {target} 张")

    client = Client()
    browser = None
    if target:
        browser = BrowserClient()

    done = fails = 0
    for r in missing[: args.limit]:
        cid = str(r["relationId"])
        row = fetch_and_parse(client, cid, browser)
        if row:
            pool[cid] = row
            done += 1
            if done % 20 == 0:
                save_full(pool)
                print(f"  … {done}/{target}")
        else:
            fails += 1
        time.sleep(max(0.0, args.delay))
    save_full(pool)
    print(f"full27 完成：本轮新增 {done} 张 / 失败 {fails} 张 / 库内共 {len(pool)} 张")

    # 失败必须让定时任务报红：否则 2kdb 再改一次接口，站点会继续静默停更。
    if fails:
        print(f"::error::full27 有 {fails} 张抓取失败（卡片数据或卡面图），请检查 2kdb 接口是否再次改版")
        return 1
    if done < target:
        print(f"::error::full27 未达成本轮目标（{done}/{target}）")
        return 1
    return 0


def cmd_rescrape(args: argparse.Namespace) -> int:
    client = Client()
    browser = BrowserClient()
    pool = load_full()
    ids = sorted(pool, key=int, reverse=True)
    print(f"重抓 {len(ids)} 张（间隔 {args.delay}s）…")
    ok = fail = 0
    for n, cid in enumerate(ids, 1):
        old = pool[cid]
        url = old.get("source_url") or f"{S.base}/player/{cid}"
        try:
            row = card_row(fetch_player_json(client, cid), url, old.get("image_url"))
            pool[str(row["id"])] = row
            ok += 1
        except Exception as exc:
            fail += 1
            print(f"[fail] {cid}: {exc}")
        if n % 25 == 0:
            print(f"  … {n}/{len(ids)}")
        time.sleep(args.delay)
    save_full(pool)
    print(f"rescrape 完成：ok {ok} fail {fail}")
    return 1 if fail else 0


def _active_rows(overview: dict) -> tuple[list[dict], list[int]]:
    """marketOverview.mostActive → 榜单条目 + 卡 id 列表"""
    rows, ids = [], []
    for item in overview.get("mostActive") or []:
        p = item.get("player") or {}
        rows.append({
            "id": p.get("relationId"), "name": p.get("name"), "ovr": p.get("overall"),
            "theme": p.get("theme"), "camp": p.get("collection"),
            "price": item.get("averagePrice"), "sales": item.get("salesCount"),
            "volume": item.get("totalVolume"), "last": (item.get("lastSaleAt") or "")[:16],
        })
        ids.append(p.get("relationId"))
    return rows, [i for i in ids if i]


def load_ids() -> list[int]:
    """全库卡 id：优先站点索引（CI 里一定存在），退回本地抓取池。"""
    for path in (INDEX_PATH, FULL_PATH):
        if not os.path.exists(path):
            continue
        try:
            with open(path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
        except Exception:
            continue
        if isinstance(data, dict):
            return [int(k) for k in data.keys()]
        return [int(r["id"]) for r in data if r.get("id")]
    return []


def _merge_recent(old: list[dict], *groups: list[dict]) -> list[dict]:
    """最近成交去重合并（卡 + 时间 + 价格）；只留最新 40 条。"""
    seen: dict[tuple, dict] = {}
    for row in list(old or []) + [x for g in groups for x in (g or [])]:
        if not row:
            continue
        key = (row.get("c"), row.get("t"), row.get("b"))
        seen.setdefault(key, row)
    return sorted(seen.values(), key=lambda r: (r.get("t") or ""), reverse=True)[:40]


def cmd_market(args: argparse.Namespace) -> int:
    from . import hist as H
    from . import market as mkt
    from . import remote as R

    if args.base == "remote":
        base = R.load_baseline()
    else:
        base = {"prices": {}, "hist": {"cards": {}}, "recent": []}

    prices: dict[int, dict] = {int(k): v for k, v in (base["prices"].get("cards") or {}).items()}
    hist_cards: dict = dict(base["hist"].get("cards") or {})
    recent: list[dict] = list(base.get("recent") or [])
    active = base["prices"].get("active") or []
    active_pc = base["prices"].get("activePc") or []
    live_cards: dict = {}

    client = Client()
    rounds = max(1, args.loop)
    for r in range(rounds):
        t0 = time.time()
        # 2K27 只有两个价格池：consoles（主机 PS/XBOX/SWITCH）与 pc
        overview_co = mkt.fetch_market_overview(client) or {}
        overview_pc = mkt.fetch_market_overview(client, platform="pc") or {}
        rows_co, ids_co = _active_rows(overview_co)
        rows_pc, ids_pc = _active_rows(overview_pc)

        ids = list(dict.fromkeys(ids_co + ids_pc))
        if args.track:
            # 历史点位只跟活跃榜 + 成交笔数最高的卡（详情页最常被看的就是这些）
            hot = sorted(prices.items(), key=lambda kv: -((kv[1] or {}).get("s") or 0))
            ids = list(dict.fromkeys(ids + [cid for cid, _ in hot[: args.track]]))
        if not args.active_only:
            ids = list(dict.fromkeys(ids + load_ids()))
        print(f"[round {r + 1}/{rounds}] 实时价覆盖 {len(ids)} 张"
              f"（主机榜 {len(ids_co)} / PC 榜 {len(ids_pc)}）")

        snap = mkt.snapshot(client, ids)
        prices.update(snap)
        ts = int(time.time())
        for cid, ent in snap.items():
            H.add(hist_cards, cid, "co", ts, ent.get("co"))
            H.add(hist_cards, cid, "pc", ts, ent.get("pc"))
        for cid in ids:
            ent = snap.get(cid) or prices.get(cid) or {}
            live_cards[str(cid)] = {"co": ent.get("co"), "pc": ent.get("pc"), "u": ent.get("u")}

        recent = _merge_recent(recent,
                               mkt._live_rows(client, "consoles", args.sales_limit),
                               mkt._live_rows(client, "pc", args.sales_limit))
        if rows_co:
            active = rows_co
        if rows_pc:
            active_pc = rows_pc

        if r < rounds - 1:
            pause = max(0.0, args.interval - (time.time() - t0))
            time.sleep(pause)

    now_iso = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    live = {"ts": now_iso, "cards": live_cards, "active": active, "activePc": active_pc,
            "recent": recent}
    hist_doc = {"ts": now_iso, "cards": H.prune(hist_cards)}
    mkt.write_site_prices(prices, active, active_pc, live=live, hist=hist_doc)
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(prog="scraper")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("parse", help="解析本地 HTML（调试）")
    p.add_argument("html_file")
    p.add_argument("--url")
    p.add_argument("--save", action="store_true", help="写入数据池")
    p.set_defaults(func=cmd_parse)

    p = sub.add_parser("full27", help="全量 2K27（断点续跑）")
    p.add_argument("--limit", type=int, default=5000)
    p.add_argument("--delay", type=float, default=0.6)
    p.set_defaults(func=cmd_full27)

    p = sub.add_parser("rescrape", help="用当前解析器重抓全部已入库卡")
    p.add_argument("--delay", type=float, default=0.55)
    p.set_defaults(func=cmd_rescrape)

    p = sub.add_parser("market", help="实时行情 → prices / live / hist")
    p.add_argument("--loop", type=int, default=1, help="同一任务内采样轮数（每轮间隔 --interval 秒）")
    p.add_argument("--interval", type=float, default=60, help="轮间隔（秒），默认 60 = 1 分钟一次")
    p.add_argument("--active-only", action="store_true", help="只抓活跃榜卡（1 分钟级）")
    p.add_argument("--track", type=int, default=20,
                   help="额外按成交笔数跟进多少张热卡（历史点位用，0 = 关）")
    p.add_argument("--base", choices=["remote", "local", "none"], default="remote",
                   help="从线上 gh-pages 读回旧行情作为基线（默认 remote）")
    p.add_argument("--sales-limit", type=int, default=20, help="每个价格池拉多少条最近成交")
    p.set_defaults(func=cmd_market)

    args = ap.parse_args()
    rc = args.func(args)
    sys.stdout.flush()
    return rc


if __name__ == "__main__":
    raise SystemExit(main())

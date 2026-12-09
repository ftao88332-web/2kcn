"""成交历史采集入口（断点续传 / 增量）。

用法：
  python -m scraper.history_collect --mode incremental --pages 6
  python -m scraper.history_collect --mode backfill    --pages 40
  python -m scraper.history_collect --mode incremental --platform pc --pages 10 --dry

环境变量：
  HISTORY_API     Worker 基地址，如 https://api.2kcardlab.top 或 http://127.0.0.1:8787
  HISTORY_TOKEN   写入令牌（/internal/* 需要）

两种模式各自维护游标：
  history-incremental  只记「上次抓到的最新成交 id」，每次从表头向前翻，遇到旧 id 即停。
  history-backfill     记深度游标 {value,id}，每次从上次位置继续往更早翻，可无限续航。
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import uuid

from .history import (
    Fetcher, POOLS, api_from_env, get_state, normalize, push_batch, put_state,
)

INCREMENTAL = "history-incremental"
BACKFILL = "history-backfill"


def _log(**kw) -> None:
    print(json.dumps(kw, ensure_ascii=False), flush=True)


def run_incremental(api: str, token: str, pool: str, pages: int, limit: int,
                    dry: bool, fetcher: Fetcher) -> dict:
    """从表头往旧翻，直到撞上上次记录的最新 id 或翻满页数。"""
    state = get_state(api, token, INCREMENTAL, pool) or {}
    head_marker = None
    if state.get("cursor_value"):
        try:
            head_marker = json.loads(state["cursor_value"]).get("head_id")
        except (ValueError, AttributeError):
            head_marker = None

    run_id = f"{INCREMENTAL}-{pool}-{uuid.uuid4().hex[:8]}"
    started = int(time.time())
    totals = {"inserted": 0, "duplicates": 0, "failed": 0, "badges_inserted": 0,
              "pages": 0, "fetched": 0}
    anomalies: list[dict] = []
    newest_id = None
    cursor = None

    for i in range(pages):
        sales, nxt = fetcher.page(pool, cursor, limit)
        if not sales:
            break
        totals["pages"] += 1
        totals["fetched"] += len(sales)
        if newest_id is None:
            newest_id = str(sales[0].get("id"))

        # 命中上次的最新 id：这一页里它之前的部分才是新的，之后的都是老数据
        hit = False
        new_slice = sales
        if head_marker:
            idx = next((k for k, s in enumerate(sales) if str(s.get("id")) == head_marker), None)
            if idx is not None:
                hit = True
                new_slice = sales[:idx]
                _log(event="incremental_hit_marker", page=i + 1, marker=head_marker, fresh=len(new_slice))

        records = []
        for s in new_slice:
            rec, why = normalize(s, pool)
            if rec:
                records.append(rec)
            else:
                anomalies.append({"sale_id": s.get("id"), "reason": why})

        if records and not dry:
            res = push_batch(api, token, records, collector=INCREMENTAL,
                             platform=pool, run_id=run_id, started_at=started)
            for k in totals:
                if k in res:
                    totals[k] += res[k]

        if hit:
            break

        cursor = nxt
        if not nxt:
            break

    if not dry and newest_id and newest_id != head_marker:
        put_state(api, token, INCREMENTAL, pool, {"head_id": newest_id}, status="ok")

    _log(event="incremental_done", pool=pool, newest_id=newest_id,
         prev_marker=head_marker, **totals, anomalies=anomalies[:5],
         fetcher=fetcher.stats)
    return totals


def run_backfill(api: str, token: str, pool: str, pages: int, limit: int,
                 dry: bool, fetcher: Fetcher) -> dict:
    """从上次深度游标继续往更早翻，每页落库成功后再推进游标。"""
    state = get_state(api, token, BACKFILL, pool) or {}
    cursor = None
    if state.get("cursor_value"):
        try:
            cursor = json.loads(state["cursor_value"])
        except ValueError:
            cursor = None

    run_id = f"{BACKFILL}-{pool}-{uuid.uuid4().hex[:8]}"
    started = int(time.time())
    totals = {"inserted": 0, "duplicates": 0, "failed": 0, "badges_inserted": 0,
              "pages": 0, "fetched": 0}
    anomalies: list[dict] = []
    exhausted = False

    for i in range(pages):
        sales, nxt = fetcher.page(pool, cursor, limit)
        if not sales:
            exhausted = True
            break
        totals["pages"] += 1
        totals["fetched"] += len(sales)

        records = []
        for s in sales:
            rec, why = normalize(s, pool)
            if rec:
                records.append(rec)
            else:
                anomalies.append({"sale_id": s.get("id"), "reason": why})

        if records and not dry:
            res = push_batch(api, token, records, collector=BACKFILL,
                             platform=pool, run_id=run_id, started_at=started)
            for k in totals:
                if k in res:
                    totals[k] += res[k]

        # 先落库再存游标：崩溃时最多重放一页，重复由主键挡掉
        if nxt and not dry:
            put_state(api, token, BACKFILL, pool, nxt, status="ok")
        cursor = nxt
        if not nxt:
            exhausted = True
            break
        _log(event="backfill_page", pool=pool, page=i + 1, got=len(sales),
             next_cursor=(nxt or {}).get("value"), **{k: totals[k] for k in ("inserted", "duplicates")})

    _log(event="backfill_done", pool=pool, exhausted=exhausted,
         at_oldest=(cursor or {}).get("value"), **totals,
         anomalies=anomalies[:5], fetcher=fetcher.stats)
    return totals


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["incremental", "backfill"], default="incremental")
    ap.add_argument("--platform", default="both", help="pc | consoles | both")
    ap.add_argument("--pages", type=int, default=6, help="每个池最多翻多少页")
    ap.add_argument("--limit", type=int, default=60)
    ap.add_argument("--interval", type=float, default=1.7, help="每页最小间隔（秒）")
    ap.add_argument("--dry", action="store_true", help="只抓不写，用于试跑")
    ap.add_argument("--api", default=None)
    ap.add_argument("--token", default=None)
    args = ap.parse_args(argv)

    env_api, env_token = api_from_env()
    api = (args.api if args.api is not None else env_api).rstrip("/")
    token = args.token if args.token is not None else env_token
    if not api:
        print("缺少 --api 或 HISTORY_API", file=sys.stderr)
        return 2
    if not token and not args.dry:
        print("缺少 --token 或 HISTORY_TOKEN", file=sys.stderr)
        return 2

    pools = POOLS if args.platform == "both" else (args.platform,)
    for p in pools:
        if p not in POOLS:
            print(f"未知池 {p}，可选 {POOLS}", file=sys.stderr)
            return 2

    fetcher = Fetcher(min_interval=max(1.5, args.interval))
    grand = {"inserted": 0, "duplicates": 0, "failed": 0, "badges_inserted": 0}
    for p in pools:
        fn = run_incremental if args.mode == "incremental" else run_backfill
        got = fn(api, token, p, args.pages, args.limit, args.dry, fetcher)
        for k in grand:
            grand[k] += got[k]
    _log(event="run_total", mode=args.mode, **grand)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

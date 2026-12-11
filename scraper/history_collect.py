"""成交历史采集入口（断点续跑 / 增量）。

用法：
  python -m scraper.history_collect --mode incremental --pages 6
  python -m scraper.history_collect --mode backfill    --pages 40
  python -m scraper.history_collect --mode incremental --platform pc --pages 10 --dry
  python -m scraper.history_collect --mode window --from 2026-12-09T15:13:00+08:00 --to 2026-12-10T16:21:00+08:00

环境变量：
  HISTORY_API     Worker 基地址，如 https://api.2kcardlab.top 或 http://127.0.0.1:8787
  HISTORY_TOKEN   写入令牌（internal/* 需要）
  RUN_ID          可选，写进 collector_runs 的运行号（CI 里用 github.run_id）

三种模式各自维护游标（互不覆盖）：
  history-incremental  只记「上次抓到的最新成交 id」，每次从表头向前翻，遇到旧 id 即停。
  history-backfill     记深度游标 {value,id}，每次从上次位置继续往更早翻，可无限续航。
  history-window|起-止  按时间窗补录，一个窗口一个状态位，补完记 done。
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
import time
import uuid

from .history import (
    Fetcher, POOLS, api_from_env, get_state, normalize, push_batch, put_run,
    put_state, save_state,
)

INCREMENTAL = "history-incremental"
BACKFILL = "history-backfill"
WINDOW = "history-window"

# 每次运行先用多少页扫「表头 → 上次 head marker」这一段
HEAD_PAGES = 2


def _log(**kw) -> None:
    print(json.dumps(kw, ensure_ascii=False), flush=True)


def _load_state(api: str, token: str, collector: str, pool: str) -> tuple[dict, dict]:
    """返回 (解析后的 cursor 字典, 原始 state 行)。空/损坏一律当空状态处理。"""
    raw = get_state(api, token, collector, pool) or {}
    cur = raw.get("cursor_value")
    data: dict = {}
    if cur:
        try:
            parsed = json.loads(cur)
            if isinstance(parsed, dict):
                data = parsed
        except (ValueError, TypeError):
            data = {}
    return data, raw


def _new_totals() -> dict:
    return {"inserted": 0, "duplicates": 0, "failed": 0, "badges_inserted": 0,
            "pages": 0, "fetched": 0}


def _push(records: list[dict], totals: dict, api: str, token: str, collector: str,
          pool: str, run_id: str, started: int, dry: bool) -> bool:
    """写一批；返回是否全部成功。失败不抛穿，交给调用方决定是否推进游标。"""
    if not records or dry:
        return True
    try:
        res = push_batch(api, token, records, collector=collector,
                         platform=pool, run_id=run_id, started_at=started)
    except Exception as exc:  # WorkerError / 网络 / 其它
        _log(event="push_failed", pool=pool, count=len(records), error=str(exc)[:300])
        totals["failed"] += len(records)
        return False
    for k in ("inserted", "duplicates", "failed", "badges_inserted"):
        if k in res:
            totals[k] += int(res[k] or 0)
    return True


def _descend(api: str, token: str, pool: str, fetcher: Fetcher, *,
             start_cursor: dict | None, marker: str | None, budget: int, limit: int,
             collector: str, run_id: str, started: int, dry: bool,
             totals: dict, anomalies: list[dict], phase: str) -> dict:
    """从 start_cursor 往更早翻，直到撞上 marker / 翻完预算 / 数据到底。

    marker 为 None 表示「没有参照物」（首次运行），此时只看预算。
    """
    cursor = start_cursor
    found = False
    exhausted = False
    newest_id = None
    pages_used = 0
    last_cursor = start_cursor
    stop_cursor = start_cursor
    scanned = 0
    push_ok = True

    while pages_used < budget:
        sales, nxt = fetcher.page(pool, cursor, limit)
        pages_used += 1
        if not sales:
            exhausted = True
            stop_cursor = last_cursor
            break
        totals["pages"] += 1
        totals["fetched"] += len(sales)
        scanned += len(sales)
        if newest_id is None:
            newest_id = str(sales[0].get("id"))

        idx = None
        if marker:
            idx = next((k for k, s in enumerate(sales) if str(s.get("id")) == marker), None)

        slice_ = sales[:idx] if idx is not None else sales
        records = []
        for s in slice_:
            rec, why = normalize(s, pool)
            if rec:
                records.append(rec)
            else:
                anomalies.append({"sale_id": s.get("id"), "reason": why})

        if not _push(records, totals, api, token, collector, pool, run_id, started, dry):
            push_ok = False
            # 写失败就别再往前推游标，停在这里等下一轮重放（幂等，不会重复入库）
            stop_cursor = last_cursor
            break

        if idx is not None:
            found = True
            _log(event="marker_found", pool=pool, phase=phase, page=pages_used,
                 marker=marker, fresh=len(slice_), scanned=scanned)
            stop_cursor = cursor
            break

        if not nxt:
            exhausted = True
            stop_cursor = cursor
            break

        last_cursor = cursor
        cursor = nxt
        stop_cursor = cursor

    else:
        # 预算用完（没有 break）
        if pages_used >= budget:
            _log(event="page_limit_reached", pool=pool, phase=phase, pages=pages_used,
                 scanned=scanned, marker=marker)

    return {"found": found, "exhausted": exhausted, "newest_id": newest_id,
            "pages_used": pages_used, "stop_cursor": stop_cursor,
            "last_cursor": last_cursor, "scanned": scanned, "push_ok": push_ok}


def run_incremental(api: str, token: str, pool: str, pages: int, limit: int,
                    dry: bool, fetcher: Fetcher, run_id: str | None = None) -> dict:
    """增量：先扫表头，再续跑未完成的追赶段。

    规则（用户已确认）：
      * 每次从最新成交页开始；
      * 只有撞上旧 head marker 才推进 checkpoint（head_id）；
      * 没撞上就记 incomplete，并把「停在哪」存成待追赶区间，下一轮从那里继续；
      * 已抓到的记录照常幂等写入 D1，不会白跑。
    """
    started = int(time.time())
    run_id = run_id or f"{INCREMENTAL}-{pool}-{uuid.uuid4().hex[:8]}"
    state, _raw = _load_state(api, token, INCREMENTAL, pool)
    head_id = (str(state.get("head_id")) if state.get("head_id") else None)
    gaps = [g for g in (state.get("gaps") or []) if isinstance(g, dict) and g.get("marker")]

    totals = _new_totals()
    anomalies: list[dict] = []
    _log(event="incremental_start", pool=pool, run_id=run_id, head_id=head_id,
         gaps=[g.get("marker") for g in gaps], pages=pages)

    # ---- 阶段一：表头 → 上次 head marker ----
    head_budget = max(1, min(HEAD_PAGES, pages))
    head = _descend(api, token, pool, fetcher, start_cursor=None, marker=head_id,
                    budget=head_budget, limit=limit, collector=INCREMENTAL, run_id=run_id,
                    started=started, dry=dry, totals=totals, anomalies=anomalies, phase="head")
    if head_id and not head["found"]:
        _log(event="marker_not_found", pool=pool, phase="head", marker=head_id,
             scanned=head["scanned"], pages=head["pages_used"])

    new_head = head_id
    advanced = False
    if head_id is None:
        # 首次运行没有参照物：这一段的全部记录都算新数据
        new_head = head["newest_id"] or head_id
        advanced = bool(new_head)
    elif head["found"]:
        new_head = head["newest_id"] or head_id
        advanced = new_head != head_id

    # 头段没追上：把落点记成待追赶区间（下一轮从同一位置继续往旧翻）
    if head_id is not None and not head["found"] and head["push_ok"]:
        gaps.insert(0, {"cursor": head["stop_cursor"], "marker": head_id,
                        "created_at": int(time.time())})

    # ---- 阶段二：按队列追赶历史缺口 ----
    budget_left = pages - head["pages_used"]
    remaining_gaps: list[dict] = []
    push_ok = head["push_ok"]
    for gap in gaps:
        if budget_left <= 0 or not push_ok:
            remaining_gaps.append(gap)
            _log(event="page_limit_reached", pool=pool, phase="chase",
                 pages=pages, marker=gap.get("marker"))
            continue
        chase = _descend(api, token, pool, fetcher, start_cursor=gap.get("cursor"),
                         marker=gap.get("marker"), budget=budget_left, limit=limit,
                         collector=INCREMENTAL, run_id=run_id, started=started, dry=dry,
                         totals=totals, anomalies=anomalies, phase="chase")
        budget_left -= chase["pages_used"]
        push_ok = push_ok and chase["push_ok"]
        if chase["found"] or chase["exhausted"]:
            _log(event="chase_completed", pool=pool, marker=gap.get("marker"),
                 pages=chase["pages_used"], scanned=chase["scanned"])
        else:
            remaining_gaps.append({"cursor": chase["stop_cursor"], "marker": gap.get("marker"),
                                   "created_at": gap.get("created_at") or int(time.time())})

    # 缺口全部补上（或源已到底）→ 从表头到旧 head 这一段已完整覆盖，
    # 可以把 head 提到本次最新成交，下一轮的表头扫描就只覆盖新增的几十条。
    if not remaining_gaps and push_ok and head["newest_id"]:
        new_head = head["newest_id"]
        advanced = new_head != head_id

    incomplete = bool(remaining_gaps) or not push_ok
    status = "incomplete" if incomplete else "ok"
    snapshot = {"head_id": new_head, "gaps": remaining_gaps}

    if not dry:
        save_state(api, token, INCREMENTAL, pool, snapshot, status=status)

    if advanced:
        _log(event="checkpoint_advanced", pool=pool, **{"from": head_id, "to": new_head})
    if incomplete:
        _log(event="incremental_incomplete", pool=pool, gaps=remaining_gaps,
             scanned=head["scanned"], fetched=totals["fetched"], push_ok=push_ok)

    _log(event="incremental_done", pool=pool, run_id=run_id, status=status,
         head_id=new_head, prev_head=head_id, gaps=remaining_gaps,
         newest_id=head["newest_id"], **totals,
         anomalies=anomalies[:5], fetcher=fetcher.stats)

    if not dry:
        put_run(api, token, {
            "run_id": run_id, "collector": INCREMENTAL, "platform": pool,
            "started_at": started, "finished_at": int(time.time()), "status": status,
            "fetched": totals["fetched"], "inserted": totals["inserted"],
            "duplicates": totals["duplicates"], "failed": totals["failed"],
            "error": None if status == "ok" else json.dumps(remaining_gaps, ensure_ascii=False)[:300],
        })

    totals["status"] = status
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


def run_window_backfill(api: str, token: str, pool: str, pages: int, limit: int,
                        dry: bool, fetcher: Fetcher, *, from_ts: int, to_ts: int,
                        run_id: str | None = None) -> dict:
    """按时间窗补录：[from_ts, to_ts] 之间的成交。

    从表头往下翻，只落窗口内的记录；翻到比 from_ts 更早就可以停。
    独立 checkpoint（collector=history-window|from-to），与实时增量互不覆盖，
    不同时间窗也不会互相踩（每个窗口一个状态位）；
    中断后带着同一个窗口重新跑会自动接着上次的 cursor 继续。
    """
    started = int(time.time())
    run_id = run_id or f"{WINDOW}-{pool}-{uuid.uuid4().hex[:8]}"
    state_key = f"{WINDOW}|{from_ts}-{to_ts}"
    state, _raw = _load_state(api, token, state_key, pool)
    resumable = (state.get("from_ts") == from_ts and state.get("to_ts") == to_ts
                 and not state.get("done"))
    cursor = state.get("cursor") if resumable else None

    totals = _new_totals()
    totals.update({"in_window": 0, "skipped": 0})
    anomalies: list[dict] = []
    reason = "page_limit"
    in_window = 0
    push_ok = True

    _log(event="window_start", pool=pool, run_id=run_id, from_ts=from_ts, to_ts=to_ts,
         resumed=bool(cursor), pages=pages)

    for i in range(pages):
        sales, nxt = fetcher.page(pool, cursor, limit)
        if not sales:
            reason = "source_end"
            break
        totals["pages"] += 1
        totals["fetched"] += len(sales)

        records = []
        oldest = None
        for s in sales:
            rec, why = normalize(s, pool)
            if not rec:
                anomalies.append({"sale_id": s.get("id"), "reason": why})
                continue
            oldest = rec["sold_at"] if oldest is None else min(oldest, rec["sold_at"])
            if from_ts <= rec["sold_at"] <= to_ts:
                records.append(rec)
            else:
                totals["skipped"] += 1

        in_window += len(records)
        if not _push(records, totals, api, token, WINDOW, pool, f"{run_id}-p{i}", started, dry):
            push_ok = False
            reason = "push_failed"
            break

        if not dry:
            save_state(api, token, state_key, pool,
                       {"from_ts": from_ts, "to_ts": to_ts, "cursor": nxt,
                        "done": False, "pool": pool}, status="running")

        _log(event="window_page", pool=pool, page=i + 1, got=len(sales),
             kept=len(records), oldest=oldest, **{k: totals[k] for k in ("inserted", "duplicates")})

        if oldest is not None and oldest < from_ts:
            reason = "window_covered"
            break
        cursor = nxt
        if not nxt:
            reason = "source_end"
            break
    else:
        reason = "page_limit"

    done = reason in ("window_covered", "source_end")
    if not dry:
        save_state(api, token, state_key, pool,
                   {"from_ts": from_ts, "to_ts": to_ts,
                    "cursor": None if done else cursor, "done": done, "pool": pool},
                   status="ok" if done else "incomplete")

    totals["in_window"] = in_window
    totals["status"] = "ok" if (done and push_ok) else "incomplete"
    _log(event="window_backfill_done", pool=pool, run_id=run_id, reason=reason,
         from_ts=from_ts, to_ts=to_ts, **totals,
         anomalies=anomalies[:5], fetcher=fetcher.stats)

    if not dry:
        put_run(api, token, {
            "run_id": run_id, "collector": WINDOW, "platform": pool,
            "started_at": started, "finished_at": int(time.time()),
            "status": totals["status"], "fetched": totals["fetched"],
            "inserted": totals["inserted"], "duplicates": totals["duplicates"],
            "failed": totals["failed"], "error": None if done else reason,
        })
    return totals


def _parse_ts(value: str | None, default: int | None = None) -> int | None:
    """支持 2026-12-09T15:13:00+08:00 / 2026-12-09 15:13 / 纯秒级时间戳。"""
    if not value:
        return default
    raw = value.strip()
    if raw.isdigit():
        return int(raw)
    raw = raw.replace("Z", "+00:00")
    for fmt in ("%Y-%m-%dT%H:%M:%S%z", "%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d"):
        try:
            parsed = dt.datetime.strptime(raw, fmt)
        except ValueError:
            continue
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=dt.timezone(dt.timedelta(hours=8)))
        return int(parsed.timestamp())
    raise ValueError(f"无法解析时间：{value}")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["incremental", "backfill", "window"], default="incremental")
    ap.add_argument("--platform", default="both", help="pc | consoles | both")
    ap.add_argument("--pages", type=int, default=6, help="每个池最多翻多少页")
    ap.add_argument("--limit", type=int, default=60)
    ap.add_argument("--interval", type=float, default=1.7, help="每页最小间隔（秒）")
    ap.add_argument("--dry", action="store_true", help="只抓不写，用于试跑")
    ap.add_argument("--from", dest="from_ts", default=None, help="window 模式：窗口起点（ISO 或秒）")
    ap.add_argument("--to", dest="to_ts", default=None, help="window 模式：窗口终点，默认现在")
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

    from_ts = to_ts = None
    if args.mode == "window":
        if not args.from_ts:
            print("window 模式需要 --from", file=sys.stderr)
            return 2
        try:
            from_ts = _parse_ts(args.from_ts)
            to_ts = _parse_ts(args.to_ts, default=int(time.time()))
        except ValueError as exc:
            print(str(exc), file=sys.stderr)
            return 2

    fetcher = Fetcher(min_interval=max(1.5, args.interval))
    grand = {"inserted": 0, "duplicates": 0, "failed": 0, "badges_inserted": 0}
    bad = 0
    env_run = (os.environ.get("RUN_ID") or "").strip()
    for p in pools:
        run_id = f"{env_run}-{p}" if env_run else f"{args.mode}-{p}-{uuid.uuid4().hex[:8]}"
        if args.mode == "incremental":
            got = run_incremental(api, token, p, args.pages, args.limit, args.dry, fetcher, run_id)
        elif args.mode == "backfill":
            got = run_backfill(api, token, p, args.pages, args.limit, args.dry, fetcher)
        else:
            got = run_window_backfill(api, token, p, args.pages, args.limit, args.dry, fetcher,
                                      from_ts=from_ts, to_ts=to_ts, run_id=run_id)
        for k in grand:
            grand[k] += got.get(k, 0)
        if got.get("status") not in (None, "ok"):
            bad += 1
    _log(event="run_total", mode=args.mode, pools=list(pools), **grand)
    return 0 if bad == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())

"""增量游标逻辑的回归测试（不联网、不写库）。

跑法：python -m scraper.tests.test_incremental  或  python scraper/tests/test_incremental.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from scraper import history_collect as hc  # noqa: E402
from scraper.history import normalize  # noqa: E402

PC_PREFIX = "3602879701945"
CO_PREFIX = "1441151880841"


class FakeFetcher:
    """按页号取数：cursor=None 表示表头。"""

    def __init__(self, pages_by_pool):
        self.pages = pages_by_pool
        self.stats = {"requests": 0, "blocked": 0, "retries": 0}

    def page(self, pool, cursor=None, limit=60):
        n = 0 if not cursor else int(cursor["page"])
        pages = self.pages[pool]
        self.stats["requests"] += 1
        if n >= len(pages):
            return [], None
        nxt = {"page": n + 1, "id": "x"} if n + 1 < len(pages) else None
        return pages[n], nxt


def mk(pool, sid, sold_at):
    prefix = PC_PREFIX if pool == "pc" else CO_PREFIX
    sale = {
        "id": f"{prefix}{sid}",
        "player": {"relationId": 1000 + int(sid), "name": f"P{sid}", "playerId": 1},
        "soldPrice": 100000,
        "buyoutValue": 0,
        "bidCount": 3,
        "endtimeUtc": f"2026-12-11T0{int(sold_at) % 9}:00:00Z",
        "userCardBadge": [3, 436],
    }
    rec, why = normalize(sale, pool)
    assert rec, why
    return sale


class Store:
    """内存版 collector_state / collector_runs。"""

    def __init__(self):
        self.state = {}
        self.runs = {}
        self.inserted = []

    def get_state(self, api, token, collector, platform):
        cur = self.state.get((collector, platform))
        return {"cursor_value": json.dumps(cur) if cur else None}

    def save_state(self, api, token, collector, platform, cursor, status="ok"):
        self.state[(collector, platform)] = {"cursor": cursor, "status": status}

    def push_batch(self, api, token, records, *, collector, platform, run_id, started_at):
        self.inserted.extend(records)
        return {"inserted": len(records), "duplicates": 0, "failed": 0, "badges_inserted": 0}

    def put_run(self, api, token, run):
        self.runs[run["run_id"]] = run

    def snapshot(self, collector, platform):
        return (self.state.get((collector, platform)) or {}).get("cursor")


def install(store, push_fail=False):
    hc.get_state = store.get_state
    hc.save_state = store.save_state
    hc.put_run = store.put_run
    if push_fail:
        def boom(*a, **kw):
            raise RuntimeError("worker 500")
        hc.push_batch = boom
    else:
        hc.push_batch = store.push_batch


def run(pool, pages, fetcher, store):
    return hc.run_incremental("http://x", "t", pool, pages, 60, False, fetcher)


def case_marker_found():
    pages = {"consoles": [
        [mk("consoles", "903", 1), mk("consoles", "902", 2), mk("consoles", "901", 3)],
        [mk("consoles", "803", 4), mk("consoles", "802", 5), mk("consoles", "801", 6)],
    ]}
    store = Store()
    store.state[("history-incremental", "consoles")] = {"head_id": "1441151880841802"}
    install(store)
    got = run("consoles", 6, FakeFetcher(pages), store)
    snap = store.snapshot("history-incremental", "consoles")
    assert got["status"] == "ok", got
    assert snap["head_id"] == "1441151880841903", snap
    assert snap["gaps"] == [], snap
    assert len(store.inserted) == 4, len(store.inserted)  # 903,902,901 + 803
    print("ok  marker 命中 → 推进 checkpoint，不产生缺口")


def case_marker_missing():
    pages = {"consoles": [
        [mk("consoles", f"9{90 - i}{k}", i) for k in range(3)] for i in range(4)
    ]}
    store = Store()
    store.state[("history-incremental", "consoles")] = {"head_id": "1441151880841000"}
    install(store)
    got = run("consoles", 2, FakeFetcher(pages), store)
    snap = store.snapshot("history-incremental", "consoles")
    assert got["status"] == "incomplete", got
    assert snap["head_id"] == "1441151880841000", snap           # checkpoint 不动
    assert len(snap["gaps"]) == 1, snap
    assert snap["gaps"][0]["cursor"] == {"page": 2, "id": "x"}, snap
    assert len(store.inserted) == 6, len(store.inserted)
    print("ok  marker 未找到 → checkpoint 不变，记录缺口与续跑点")


def case_resume():
    # 头段 1 页就能命中 H1；缺口从 page2 继续，page2 里就能撞到 Z9
    pages = {"consoles": [
        [mk("consoles", "003", 1), mk("consoles", "002", 2), mk("consoles", "001", 3)],
        [mk("consoles", "703", 4), mk("consoles", "702", 5), mk("consoles", "701", 6)],
        [mk("consoles", "803", 7), mk("consoles", "802", 8), mk("consoles", "801", 9)],
    ]}
    store = Store()
    store.state[("history-incremental", "consoles")] = {
        "head_id": "1441151880841002",
        "gaps": [{"cursor": {"page": 2, "id": "x"}, "marker": "1441151880841802"}],
    }
    install(store)
    got = run("consoles", 4, FakeFetcher(pages), store)
    snap = store.snapshot("history-incremental", "consoles")
    assert got["status"] == "ok", got
    assert snap["head_id"] == "1441151880841003", snap
    assert snap["gaps"] == [], snap
    print("ok  中断后从原 checkpoint 续跑 → 缺口补完，checkpoint 前进")


def case_push_failure():
    pages = {"pc": [[mk("pc", "003", 1), mk("pc", "002", 2)]]}
    store = Store()
    store.state[("history-incremental", "pc")] = {"head_id": "3602879701945002"}
    install(store, push_fail=True)
    got = run("pc", 4, FakeFetcher(pages), store)
    snap = store.snapshot("history-incremental", "pc")
    assert got["status"] == "incomplete", got
    assert snap["head_id"] == "3602879701945002", snap   # 写失败绝不推进
    print("ok  写库失败 → 不推进 checkpoint，状态 incomplete")


def case_two_pools_independent():
    pages = {
        "pc": [[mk("pc", "003", 1), mk("pc", "002", 2)]],
        "consoles": [[mk("consoles", "903", 1), mk("consoles", "902", 2)]],
    }
    store = Store()
    install(store)
    f = FakeFetcher(pages)
    run("pc", 3, f, store)
    run("consoles", 3, f, store)
    pc = store.snapshot("history-incremental", "pc")
    co = store.snapshot("history-incremental", "consoles")
    assert pc["head_id"].startswith(PC_PREFIX), pc
    assert co["head_id"].startswith(CO_PREFIX), co
    assert pc["head_id"] != co["head_id"]
    print("ok  PC / consoles 状态互相独立")


def case_first_run():
    pages = {"consoles": [[mk("consoles", "903", 1), mk("consoles", "902", 2)]]}
    store = Store()
    install(store)
    got = run("consoles", 3, FakeFetcher(pages), store)
    snap = store.snapshot("history-incremental", "consoles")
    assert got["status"] == "ok", got
    assert snap["head_id"] == "1441151880841903", snap
    assert snap["gaps"] == []
    print("ok  首次运行（无 marker）→ 建立 checkpoint")


def case_chase_advances_head():
    """头段没撞到 marker、追赶段补平后 → head 应提到本次最新，下一轮只扫新增。"""
    pages = {"consoles": [
        [mk("consoles", "993", 1), mk("consoles", "992", 2), mk("consoles", "991", 3)],
        [mk("consoles", "983", 4), mk("consoles", "982", 5), mk("consoles", "981", 6)],
        [mk("consoles", "1002", 7), mk("consoles", "1001", 8)],
    ]}
    store = Store()
    store.state[("history-incremental", "consoles")] = {"head_id": CO_PREFIX + "1002"}
    install(store)
    got = run("consoles", 6, FakeFetcher(pages), store)
    snap = store.snapshot("history-incremental", "consoles")
    assert got["status"] == "ok", got
    assert snap["head_id"] == CO_PREFIX + "993", snap
    assert snap["gaps"] == [], snap
    print("ok  缺口追平 → head 推进到本次最新，下一轮只扫新增")


if __name__ == "__main__":
    case_marker_found()
    case_marker_missing()
    case_resume()
    case_push_failure()
    case_two_pools_independent()
    case_first_run()
    case_chase_advances_head()
    print("\n全部通过")
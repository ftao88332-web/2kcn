"""全量导出备份：拉 /internal/export 的所有分页，写 gzip 压缩的 NDJSON。

用法：
  python -m scraper.history_export --out backups/auction_sales.ndjson.gz
  环境变量 HISTORY_API / HISTORY_TOKEN（与采集器共用同一枚专用令牌）
"""
from __future__ import annotations

import argparse
import gzip
import json
import os
import sys
import urllib.parse
import urllib.request

from .history import api_from_env


def _get(api: str, token: str, cursor: str | None, limit: int) -> dict:
    q = f"/internal/export?limit={limit}"
    if cursor:
        q += "&cursor=" + urllib.parse.quote(cursor)
    req = urllib.request.Request(api + q, headers={
        "authorization": f"Bearer {token}",
        "user-agent": "2kcn-backup/0.1",
    })
    with urllib.request.urlopen(req, timeout=60) as resp:
        return json.loads(resp.read())


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="backups/auction_sales.ndjson.gz")
    ap.add_argument("--limit", type=int, default=500)
    ap.add_argument("--api", default=None)
    ap.add_argument("--token", default=None)
    args = ap.parse_args(argv)

    env_api, env_token = api_from_env()
    api = (args.api if args.api is not None else env_api).rstrip("/")
    token = args.token if args.token is not None else env_token
    if not api or not token:
        print("缺少 --api/--token 或 HISTORY_API/HISTORY_TOKEN", file=sys.stderr)
        return 2

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    cursor = None
    total = 0
    pages = 0
    with gzip.open(args.out, "wt", encoding="utf-8", newline="\n") as fh:
        while True:
            doc = _get(api, token, cursor, args.limit)
            for row in doc.get("items") or []:
                fh.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")
                total += 1
            pages += 1
            cursor = doc.get("next_cursor")
            if not doc.get("has_more") or not cursor:
                break
            if pages % 20 == 0:
                print(json.dumps({"event": "export_page", "pages": pages, "rows": total}), flush=True)

    size = os.path.getsize(args.out)
    print(json.dumps({"event": "export_done", "rows": total, "pages": pages,
                      "bytes": size, "out": args.out}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

"""Worker 调用重试层的回归测试（本地假 HTTP 服务，不碰生产）。"""
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

from scraper import history  # noqa: E402

STATE = {"fail_times": 0, "calls": 0, "status": 500, "retry_after": None}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        STATE["calls"] += 1
        if STATE["fail_times"] > 0:
            STATE["fail_times"] -= 1
            self.send_response(STATE["status"])
            if STATE["retry_after"]:
                self.send_header("Retry-After", STATE["retry_after"])
            self.end_headers()
            self.wfile.write(b"{}")
            return
        body = json.dumps({"ok": True, "state": None}).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


def serve():
    srv = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_port}"


def main():
    history.BASE_WAIT = 0.01
    history.MAX_WAIT = 0.05
    srv, base = serve()

    # 1) 5xx 两次后成功 → 重试生效，总共 3 次调用
    STATE.update(fail_times=2, calls=0, status=500)
    res = history._get(f"{base}/internal/state", "t", timeout=5)
    assert res["ok"] is True and STATE["calls"] == 3, (res, STATE)
    print("ok  HTTP 500 ×2 → 退避重试后成功（3 次请求）")

    # 2) 429 带 Retry-After → 读取该值并重试
    STATE.update(fail_times=1, calls=0, status=429, retry_after="1")
    res = history._get(f"{base}/internal/state", "t", timeout=5)
    assert res["ok"] is True and STATE["calls"] == 2, (res, STATE)
    print("ok  HTTP 429 → 按 Retry-After 等待后重试成功")

    # 3) 持续 5xx → 用尽次数后抛 WorkerError，且保留错误
    STATE.update(fail_times=99, calls=0, status=503, retry_after=None)
    try:
        history._get(f"{base}/internal/state", "t", timeout=5)
        raise AssertionError("应当抛出 WorkerError")
    except history.WorkerError as exc:
        assert "503" in str(exc), str(exc)
        assert STATE["calls"] == history.MAX_ATTEMPTS, STATE["calls"]
    print("ok  持续 503 → 重试 %d 次后抛 WorkerError" % history.MAX_ATTEMPTS)

    # 4) 4xx（非 429/408）不重试，立即失败
    STATE.update(fail_times=99, calls=0, status=401, retry_after=None)
    try:
        history._get(f"{base}/internal/state", "t", timeout=5)
        raise AssertionError("应当抛出 WorkerError")
    except history.WorkerError as exc:
        assert "401" in str(exc), str(exc)
        assert STATE["calls"] == 1, STATE["calls"]
    print("ok  HTTP 401 → 不重试，立即报错")

    srv.shutdown()
    print("\n全部通过")


if __name__ == "__main__":
    main()
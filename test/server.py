#!/usr/bin/env python3
"""Local demo server: static test page + a few JSON APIs."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import time
import os

ROOT = Path(__file__).resolve().parent
PORT = int(os.environ.get("RA_TEST_PORT", "8765"))

USERS = [
    {
        "id": 1001,
        "name": "林晓舟",
        "email": "xiaozhou.lin@example.com",
        "city": "杭州",
        "title": "资深前端工程师",
    },
    {
        "id": 1002,
        "name": "村上春树",
        "email": "haruki@example.com",
        "city": "京都",
        "title": "小说家",
    },
    {
        "id": 1003,
        "name": "Ada Lovelace",
        "email": "ada@analytical.engine",
        "city": "London",
        "title": "数学家",
    },
]

STATS = {
    "activeUsers": 48291,
    "revenue": 1938472,
    "errorRate": 0.13,
    "region": "华东节点-上海",
    "uptimeLabel": "连续在线 47 天",
}

POST = {
    "id": 88021,
    "headline": "观测窗口内的接口与界面",
    "author": "探针实验室",
    "summary": "把一次响应里的独特字段回写到页面区块，用于验证区域标注。",
}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def _json(self, payload, status=200, delay=0.12):
        if delay:
            time.sleep(delay)
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Demo-Token")
        self.end_headers()

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/users":
            return self._json({"users": USERS}, delay=0.15)
        if path == "/api/stats":
            return self._json(STATS, delay=0.28)
        if path == "/api/posts/88021":
            return self._json(POST, delay=0.2)
        if path in ("/", "/index.html"):
            self.path = "/index.html"
        return super().do_GET()

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        if path == "/api/users":
            return self._json({"users": USERS}, delay=0.15)
        if path == "/api/echo":
            try:
                data = json.loads(raw.decode("utf-8") or "{}")
            except Exception:
                data = {"raw": raw.decode("utf-8", "replace")}
            return self._json({"ok": True, "echo": data, "token": "echo-token-77419"}, delay=0.08)
        self.send_error(404)

    def log_message(self, fmt, *args):
        print("[test-server]", self.address_string(), fmt % args)


if __name__ == "__main__":
    httpd = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Locus test server http://127.0.0.1:{PORT}/", flush=True)
    httpd.serve_forever()

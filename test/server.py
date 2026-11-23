#!/usr/bin/env python3
"""Local demo server: static test page + a few JSON APIs."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse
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

EVAL_USERS = {
    "users": [
        {"id": 1, "name": "沈知夏", "email": "zhixia.shen@probe.test", "city": "杭州"},
        {"id": 2, "name": "周晚宁", "email": "wanning.zhou@probe.test", "city": "苏州"},
        {"id": 3, "name": "北岛", "email": "beidao@probe.test", "city": "北京"},
    ]
}

EVAL_ORDERS = {
    "orders": [
        {"id": 1, "sku": "PROBE-ORCHID-441", "total": 12880, "status": "ok"},
        {"id": 2, "sku": "PROBE-MAPLE-902", "total": 7600, "status": "ok"},
        {"id": 3, "sku": "PROBE-INK-330", "total": 420, "status": "hold"},
    ]
}

EVAL_METRICS = {
    "data": {
        "activeUsers": 48291,
        "revenue": 1938472,
        "ratio": 0.125,
        "queue": 1200,
        "updatedAt": 1732147200000,
    }
}

EVAL_REPO = {
    "name": "json-server",
    "language": "JavaScript",
    "stars": 12543,
    "description": "零代码搭一个完整的假 REST 接口，三十秒内可跑通。",
}

EVAL_PROFILE = {"region": "华东节点-上海", "owner": "探针实验室"}
EVAL_BANNER = {"headline": "华东节点-上海", "note": "公告条"}
EVAL_LATE = {"token": "late-render-token-66219", "label": "延迟渲染块"}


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

    def requested_delay(self, default=0.05):
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)
        try:
            if "ms" in qs:
                return max(0.0, min(float(qs["ms"][0]) / 1000.0, 8.0))
            if "delay" in qs:
                return max(0.0, min(float(qs["delay"][0]), 8.0))
        except Exception:
            return default
        return default

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/slow":
            waited = self.requested_delay(0.6)
            return self._json({"ok": True, "delayMs": round(waited * 1000), "label": "slow-probe"}, delay=waited)
        if path == "/api/users":
            return self._json({"users": USERS}, delay=0.15)
        if path == "/api/stats":
            return self._json({"data": STATS}, delay=0.28)
        if path == "/api/posts/88021":
            return self._json(POST, delay=0.2)
        if path == "/api/eval/users":
            return self._json(EVAL_USERS, delay=0.05)
        if path == "/api/eval/orders":
            return self._json(EVAL_ORDERS, delay=0.05)
        if path == "/api/eval/metrics":
            return self._json(EVAL_METRICS, delay=0.05)
        if path == "/api/eval/repo":
            return self._json(EVAL_REPO, delay=0.05)
        if path == "/api/eval/profile":
            return self._json(EVAL_PROFILE, delay=0.05)
        if path == "/api/eval/banner":
            return self._json(EVAL_BANNER, delay=0.05)
        if path == "/api/eval/late":
            return self._json(EVAL_LATE, delay=0.05)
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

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
EVAL_VIS_SHOW = {"token": "class-reveal-token-74108", "label": "类切换显示块"}
EVAL_VIS_HIDE = {"token": "class-hide-token-95216", "label": "类切换隐藏块"}

# Children's health list. Page 1 includes 大帅哥; the search response keeps him
# and replaces the rest, which is how a stale request can stick to one row.
CHILD_PAGE = [
    {"city": "杭州市", "district": "西湖区", "childName": "林晓舟", "gender": "女", "idType": "居民身份证", "idNo": "330106201903180028", "birthday": "2019-03-18", "ageText": "6岁8个月", "createdAt": "2019-04-02 09:12", "orgName": "杭州市西湖区妇幼保健院儿童保健科", "firstCount": 3, "reCount": 1, "lastScreen": "2024-08-12"},
    {"city": "杭州市", "district": "滨江区", "childName": "周晚宁", "gender": "男", "idType": "居民身份证", "idNo": "330108202001110116", "birthday": "2020-01-11", "ageText": "5岁10个月", "createdAt": "2020-02-03 14:20", "orgName": "杭州市滨江区妇幼保健院", "firstCount": 2, "reCount": 0, "lastScreen": "2024-06-01"},
    {"city": "宁波市", "district": "海曙区", "childName": "沈知夏", "gender": "女", "idType": "居民身份证", "idNo": "330203201811220045", "birthday": "2018-11-22", "ageText": "7岁0个月", "createdAt": "2018-12-01 10:00", "orgName": "宁波市海曙区妇幼保健院", "firstCount": 4, "reCount": 2, "lastScreen": "2024-09-18"},
    {"city": "宁波市", "district": "鄞州区", "childName": "北岛", "gender": "男", "idType": "户口本", "idNo": "330212201705060219", "birthday": "2017-05-06", "ageText": "8岁6个月", "createdAt": "2017-06-11 11:40", "orgName": "宁波市鄞州区妇幼保健院儿童保健科", "firstCount": 1, "reCount": 0, "lastScreen": "2023-12-20"},
    {"city": "温州市", "district": "鹿城区", "childName": "陈一楠", "gender": "女", "idType": "居民身份证", "idNo": "330302202106150088", "birthday": "2021-06-15", "ageText": "4岁5个月", "createdAt": "2021-07-01 08:30", "orgName": "温州市鹿城区妇幼保健院", "firstCount": 3, "reCount": 1, "lastScreen": "2024-05-09"},
    {"city": "温州市", "district": "瓯海区", "childName": "苏晚", "gender": "男", "idType": "居民身份证", "idNo": "330304202208080173", "birthday": "2022-08-08", "ageText": "3岁3个月", "createdAt": "2022-09-12 16:05", "orgName": "温州市瓯海区妇幼保健院", "firstCount": 0, "reCount": 0, "lastScreen": "2024-03-03"},
    {"city": "嘉兴市", "district": "南湖区", "childName": "钱小满", "gender": "女", "idType": "居民身份证", "idNo": "330402202103030066", "birthday": "2021-03-03", "ageText": "4岁8个月", "createdAt": "2021-04-18 09:48", "orgName": "嘉兴市南湖区妇幼保健院", "firstCount": 2, "reCount": 1, "lastScreen": "2024-07-22"},
    {"city": "嘉兴市", "district": "桐乡市", "childName": "吴桐", "gender": "男", "idType": "居民身份证", "idNo": "330483201912120094", "birthday": "2019-12-12", "ageText": "5岁11个月", "createdAt": "2020-01-06 13:15", "orgName": "桐乡市妇幼保健院儿童保健科", "firstCount": 1, "reCount": 1, "lastScreen": "2024-02-14"},
    {"city": "嘉兴市", "district": "嘉善县", "childName": "大帅哥", "gender": "男", "idType": "居民身份证", "idNo": "330421202204140021", "birthday": "2022-04-14", "ageText": "4岁7个月", "createdAt": "2022-05-20 10:28", "orgName": "嘉善县妇幼保健院儿童保健科", "firstCount": 3, "reCount": 1, "lastScreen": "2024-10-01"},
    {"city": "金华市", "district": "婺城区", "childName": "郑清和", "gender": "女", "idType": "护照", "idNo": "330702202001010158", "birthday": "2020-01-01", "ageText": "5岁10个月", "createdAt": "2020-02-02 09:09", "orgName": "金华市婺城区妇幼保健院", "firstCount": 2, "reCount": 0, "lastScreen": "2024-04-16"},
]
CHILD_SEARCH = [
    CHILD_PAGE[6],
    CHILD_PAGE[8],
    {"city": "嘉兴市", "district": "海宁市", "childName": "小马宝", "gender": "男", "idType": "居民身份证", "idNo": "330481202311110217", "birthday": "2023-11-11", "ageText": "13月龄", "createdAt": "2023-12-01 15:42", "orgName": "海宁市妇幼保健院", "firstCount": 1, "reCount": 0, "lastScreen": "2024-11-02"},
    {"city": "湖州市", "district": "吴兴区", "childName": "顾清欢", "gender": "女", "idType": "居民身份证", "idNo": "330502202002020084", "birthday": "2020-02-02", "ageText": "5岁9个月", "createdAt": "2020-03-08 11:11", "orgName": "湖州市吴兴区妇幼保健院儿童保健科", "firstCount": 0, "reCount": 1, "lastScreen": "2024-01-19"},
    {"city": "绍兴市", "district": "越城区", "childName": "娄阿鼠", "gender": "男", "idType": "居民身份证", "idNo": "330602201806060133", "birthday": "2018-06-06", "ageText": "7岁5个月", "createdAt": "2018-07-07 08:08", "orgName": "绍兴市越城区妇幼保健院", "firstCount": 3, "reCount": 2, "lastScreen": "2024-09-09"},
    {"city": "杭州市", "district": "余杭区", "childName": "何清照", "gender": "女", "idType": "居民身份证", "idNo": "330110202109090049", "birthday": "2021-09-09", "ageText": "4岁2个月", "createdAt": "2021-10-10 10:10", "orgName": "杭州市余杭区妇幼保健院", "firstCount": 1, "reCount": 0, "lastScreen": "2024-08-08"},
]
DISTRICTS = [
    {"code": "3301", "name": "杭州市"},
    {"code": "3302", "name": "宁波市"},
    {"code": "3304", "name": "嘉兴市"},
    {"code": "3305", "name": "湖州市"},
    {"code": "3306", "name": "绍兴市"},
    {"code": "3307", "name": "金华市"},
]
for _rec in CHILD_PAGE:
    _rec["idCard"] = _rec.pop("idNo")
for _rec in CHILD_SEARCH:
    if "idNo" in _rec:
        _rec["idCard"] = _rec.pop("idNo")

USER_INFO = {"nickname": "管理员", "city": "杭州市", "loginDate": "2022-04-14", "orgName": "杭州市妇幼保健院"}
CHILD_STATS = {"firstScreen": 3, "reScreen": 1, "archived": 10}
ACTIVITY_LIST = {
    "code": 0,
    "msg": "success",
    "data": {
        "total": 10,
        "size": 10,
        "current": 1,
        "records": [
            {
                "id": 10,
                "childName": "儿童1",
                "gender": "女",
                "idType": "护照",
                "idNo": "16363366",
                "phone": "18367196799",
                "serviceType": "养育照护活动",
                "enterTime": "2024-10-12 19:03:17",
                "activityName": "测试活动1012",
            },
            {
                "id": 11,
                "childName": "儿童2",
                "gender": "男",
                "idType": "居民身份证",
                "idNo": "330106202005060012",
                "phone": "13912345678",
                "serviceType": "亲子阅读活动",
                "enterTime": "2024-10-13 10:00:00",
                "activityName": "秋季绘本共读",
            },
        ],
    },
}
ACTIVITY_DETAIL = {
    "code": 0,
    "msg": "success",
    "data": {
        "id": 10,
        "status": 5,
        "childName": "儿童1",
        "gender": "女",
        "idType": "护照",
        "idNo": "16363366",
        "phone": "18367196799",
        "serviceType": "养育照护活动",
        "enterTime": "2024-10-12 19:03:17",
        "activityName": "测试活动1012",
        "evaluate": {
            "id": 5,
            "childName": "儿童1",
            "totalScore": 10,
            "evaluateTime": "2024-10-12 20:15:00",
            "comment": "愿意继续参加相关活动",
            "contentScore": 4.5,
            "siteScore": 5,
            "gainScore": 5,
        },
    },
}
ACTIVITY_EXTRA = {
    "code": 0,
    "msg": "success",
    "data": {
        "guardianName": "林女士",
        "relation": "母亲",
        "contactPhone": "13857198821",
        "orgName": "杭州市西湖区托育服务中心",
        "city": "杭州市",
        "district": "西湖区",
        "address": "文三路198号托育综合楼",
        "remark": "对牛奶轻度过敏",
    },
}
REGION_PROBE_HTML = """<!doctype html><html><head><meta charset="utf-8"><style>
body { margin:40px; min-height:800px; }
section { width:400px; min-height:80px; padding:16px; border:1px solid; }
.is-hidden { display:none; }
.is-collapsed .body { display:none; }
.is-invisible { visibility:hidden; }
.is-zero { opacity:0; }
.pulse-a { color:#222; }
.pulse-b { color:#555; }
</style></head><body><section id="target">等待加载</section>
<script src="/score.js"></script></body></html>"""


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        self._has_cache_control = False
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_header(self, keyword, value):
        if keyword.lower() == "cache-control":
            self._has_cache_control = True
        super().send_header(keyword, value)

    def end_headers(self):
        if not self._has_cache_control:
            super().send_header("Cache-Control", "no-store")
        self._has_cache_control = False
        super().end_headers()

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
        if path == "/api/eval/visibility-show":
            return self._json(EVAL_VIS_SHOW, delay=0.05)
        if path == "/api/eval/visibility-hide":
            return self._json(EVAL_VIS_HIDE, delay=0.05)
        if path == "/api/children/page":
            return self._json({"code": 0, "data": {"records": CHILD_PAGE, "total": 46, "current": 1, "size": 10}}, delay=0.08)
        if path == "/api/children/search":
            return self._json({"code": 0, "data": {"records": CHILD_SEARCH, "total": len(CHILD_SEARCH), "current": 1, "size": 10}}, delay=0.08)
        if path == "/api/dict/districts":
            return self._json({"code": 0, "data": DISTRICTS}, delay=0.05)
        if path == "/api/user/info":
            return self._json({"code": 0, "data": USER_INFO}, delay=0.05)
        if path == "/api/children/stats":
            return self._json({"code": 0, "data": CHILD_STATS}, delay=0.05)
        if path == "/api/children/detail":
            return self._json({"code": 0, "data": CHILD_PAGE[8]}, delay=0.05)
        if path == "/api/activity/list":
            return self._json(ACTIVITY_LIST, delay=0.04)
        if path == "/api/activity/detail":
            return self._json(ACTIVITY_DETAIL, delay=0.06)
        if path == "/api/activity/extra":
            return self._json(ACTIVITY_EXTRA, delay=0.05)
        if path == "/region-probe.html":
            body = REGION_PROBE_HTML.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        if path in ("/", "/index.html"):
            self.path = "/index.html"
        return super().do_GET()

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        if path.startswith("/api/region-"):
            body = raw or b"{}"
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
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

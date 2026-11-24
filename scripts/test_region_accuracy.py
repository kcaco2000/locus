#!/usr/bin/env python3
"""Regression checks for request ownership, invalidation and formatted values."""
import json
from pathlib import Path

from playwright.sync_api import sync_playwright
from test_e2e import BASE, launch_context, start_server


HTML = """<!doctype html><html><head><style>
body { margin:40px; min-height:800px; }
section { width:400px; min-height:80px; padding:16px; border:1px solid; }
</style></head><body><section id="target">等待加载</section>
<script src="/score.js"></script></body></html>"""


def exercise_region_accuracy(context, check):
    checks = []
    report_check = check
    def check(name, passed, detail):
        checks.append({"name": name, "ok": bool(passed), **({"detail": detail} if not passed else {})})
        report_check(name, passed, detail)

    page = context.new_page()
    page.route("**/region-probe.html", lambda route: route.fulfill(content_type="text/html", body=HTML))
    page.route("**/api/region-*", lambda route: route.fulfill(
        content_type="application/json", body=route.request.post_data or "{}"))

    def fresh():
        page.goto(BASE + "/region-probe.html")
        page.wait_for_selector("locus-root")

    def records():
        return page.evaluate("() => JSON.parse(document.querySelector('locus-root').dataset.locusDebug)")

    def request(payload, markup=None, url="/api/region-primary", target="#target"):
        count = len(records())
        page.evaluate("""async ({payload, markup, url, target}) => {
          await fetch(url, {method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify(payload)}).then(r => r.json());
          if (markup !== null) document.querySelector(target).innerHTML = markup;
        }""", {"payload": payload, "markup": markup, "url": url, "target": target})
        page.wait_for_function("count => Number(document.querySelector('locus-root').dataset.locusCount) > count", arg=count)
        page.wait_for_timeout(500)
        return records()[-1]["id"]

    def score(name, expected):
        result = page.evaluate("""expected => {
          window.__locusExpect = expected;
          return window.__locusScore();
        }""", expected)
        error = page.locator("locus-root").get_attribute("data-locus-match-error")
        check(name, result["fp"] == 0 and result["fn"] == 0 and not error,
              json.dumps(result, ensure_ascii=False) + (error or ""))

    def expect(request_id, selector="#target", path="/api/region-primary"):
        return {"path": path, "selector": selector, "requestId": request_id, "relation": "exact"}

    try:
        for name, payload, markup, matched in [
            ("rounding_valid", {"amount": 1938472}, "<b>193.8万</b>", True),
            ("rounding_invalid", {"amount": 1938472}, "<b>192万</b>", False),
            ("rounding_integer", {"amount": 1938472}, "<b>194万</b>", True),
            ("percent_precision", {"ratio": 0.125}, "<b>12.7%</b>", False),
            ("numeric_string", {"amount": "48291"}, "<b>48,291</b>", True),
            ("leading_zero_identifier", {"amount": "048291"}, "<b>48,291</b>", False),
            ("identifier_field", {"cardNo": "48291"}, "<b>48,291</b>", False),
            ("long_identifier", {"value": "330106201903180028"}, "<b>33010620190318万</b>", False),
            ("split_unit", {"amount": 1938472}, "<b><span>193.8</span><span>万</span></b>", True),
            ("split_hidden_unit", {"amount": 1938472}, "<b><span>193.8</span><span hidden>万</span></b>", False),
            ("split_unrelated_blocks", {"amount": 1938472}, "<div>193.8</div><div>万</div>", False),
        ]:
            fresh()
            rid = request(payload, markup)
            score(name, [expect(rid)] if matched else [])

        fresh()
        rid = request({"label": "独特业务展示名称甲"}, "<b>独特业务展示名称甲</b>")
        score("before_clear", [expect(rid)])
        page.evaluate("() => document.querySelector('#target').textContent = '暂无数据'")
        page.wait_for_timeout(500)
        score("clear_invalidates", [])

        fresh()
        rid = request({"label": "独特业务展示名称乙"}, "<b>独特业务展示名称乙</b>")
        page.wait_for_timeout(3200)
        rid = request({"label": "独特业务展示名称乙"}, "<b>独特业务展示名称乙</b>")
        page.wait_for_timeout(3200)
        score("poll_latest_request", [expect(rid)])
        check("poll_latest_fields", bool(records()[-1]["fields"]) and not records()[0]["fields"], "latest request owns fields")

        # Query variants on the same path can still own different visible cards.
        fresh()
        page.evaluate("() => document.body.insertAdjacentHTML('beforeend', '<section id=second>等待加载</section>')")
        first = request({"label": "第一张独立业务卡片"}, "<b>第一张独立业务卡片</b>", url="/api/region-primary?page=1")
        second = request({"label": "第二张独立业务卡片"}, "<b>第二张独立业务卡片</b>", url="/api/region-primary?page=2", target="#second")
        score("independent_query_regions", [expect(first), expect(second, "#second")])

        fresh()
        request({"label": "多个接口共享的普通文案"}, "<b>多个接口共享的普通文案</b>")
        request({"label": "多个接口共享的普通文案"}, url="/api/region-other")
        score("shared_invalidates_without_dom_change", [])
        page.wait_for_timeout(3200)
        page.evaluate("() => document.querySelector('#target').textContent = '多个接口共享的普通文案'")
        page.wait_for_timeout(500)
        score("shared_across_endpoints", [])

        fresh()
        rid = request({"label": "等待用户展开的业务名称"})
        page.wait_for_timeout(3600)
        page.evaluate("() => document.querySelector('#target').innerHTML = '<b>等待用户展开的业务名称</b>'")
        page.wait_for_timeout(500)
        score("late_render", [expect(rid)])
        page.evaluate("() => document.querySelector('#target b').firstChild.nodeValue = '暂无数据'")
        page.wait_for_timeout(500)
        score("late_text_change_invalidates", [])

        # Visibility and movement change the candidate set without a new fetch.
        fresh()
        rid = request({"amount": 1938472}, '<b hidden><span>193.8</span><span>万</span></b>')
        score("hidden_composite", [])
        page.wait_for_timeout(3200)
        page.evaluate("() => document.querySelector('#target b').hidden = false")
        page.wait_for_timeout(500)
        score("revealed_composite", [expect(rid)])
        page.evaluate("() => document.querySelector('#target b').hidden = true")
        page.wait_for_timeout(500)
        score("hidden_invalidates", [])

        fresh()
        rid = request({"label": "等待移动的独特业务名称"}, "<b>等待移动的独特业务名称</b>")
        page.evaluate("""() => {
          document.body.insertAdjacentHTML('beforeend', '<section id=second></section>');
          document.querySelector('#second').append(document.querySelector('#target b'));
        }""")
        page.wait_for_timeout(500)
        score("moved_text_region", [expect(rid, "#second")])

        # Test the evaluator itself: request identity, bounds and duplicates.
        result = page.evaluate("""rid => {
          const host = document.querySelector('locus-root');
          const previous = host.dataset.locusDebug;
          window.__locusExpect = [{path:'/api/region-primary', selector:'#second', requestId:rid, relation:'exact'}];
          function score(id, selectors) {
            host.dataset.locusDebug = JSON.stringify([{id, path:'/api/region-primary', regions:selectors.map(selector => ({selector}))}]);
            return window.__locusScore();
          }
          const result = {wrongRequest:score('older-request', ['#second']), oversized:score(rid, ['body']),
            duplicates:score(rid, ['#second', '#second'])};
          host.dataset.locusDebug = previous;
          return result;
        }""", rid)
        check("scorer_request_identity", result["wrongRequest"]["fp"] == 1 and result["wrongRequest"]["fn"] == 1, str(result["wrongRequest"]))
        check("scorer_region_bounds", result["oversized"]["fp"] == 1, str(result["oversized"]))
        check("scorer_duplicate_regions", result["duplicates"]["tp"] == 1 and result["duplicates"]["fp"] == 1, str(result["duplicates"]))

        fresh()
        rid = request({"records": [
            {"name": "第一行独特名称", "email": "first@region.test", "amount": "48291"},
            {"name": "第二行独特名称", "email": "second@region.test", "amount": "1938472"},
        ]}, """<table><tbody>
          <tr><td>第一行独特名称</td><td>first@region.test</td><td>48,291</td></tr>
          <tr><td>第二行独特名称</td><td>second@region.test</td><td>194万</td></tr>
        </tbody></table>""")
        score("numeric_string_table_region", [expect(rid, "#target table")])
        fields = {field["path"] for field in records()[-1]["fields"]}
        check("numeric_string_table_fields", {"records[0].amount", "records[1].amount"}.issubset(fields), str(sorted(fields)))
        page.evaluate("() => document.querySelector('#target table').hidden = true")
        page.wait_for_timeout(500)
        score("hidden_table_invalidates", [])
        page.evaluate("() => document.querySelector('#target table').hidden = false")
        page.wait_for_timeout(500)
        score("revealed_table", [expect(rid, "#target table")])
    finally:
        page.close(run_before_unload=True)
    report = {"passed": sum(item["ok"] for item in checks), "failed": sum(not item["ok"] for item in checks), "checks": checks}
    report_path = Path(__file__).resolve().parents[1] / "screenshots" / "region-accuracy-report.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main():
    failures = []
    def check(name, passed, detail):
        print(("PASS " if passed else "FAIL ") + name + " " + detail, flush=True)
        if not passed:
            failures.append(name)
    server = start_server()
    try:
        with sync_playwright() as p:
            context = launch_context(p)
            try:
                exercise_region_accuracy(context, check)
            finally:
                context.close()
    finally:
        server.terminate()
        server.wait(timeout=3)
    print(f"{len(failures)} failed: {', '.join(failures)}")
    return bool(failures)


if __name__ == "__main__":
    raise SystemExit(main())

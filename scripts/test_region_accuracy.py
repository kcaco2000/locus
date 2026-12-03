#!/usr/bin/env python3
"""Regression checks for request ownership, invalidation and formatted values.

- Standalone execution (`python3 scripts/test_region_accuracy.py`) runs in ego-lite
  via `ego-browser nodejs` against `test/server.py` without touching user storage.
- `exercise_region_accuracy(context, check)` remains importable by `scripts/test_e2e.py`
  for isolated Playwright end-to-end regression.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

from eval_regions import find_ego_browser, start_server

ROOT = Path(__file__).resolve().parents[1]
PORT = int(os.environ.get("RA_TEST_PORT", "8765"))
BASE = f"http://127.0.0.1:{PORT}"
RESULT_PREFIX = "__LOCUS_ACCURACY_RESULT__:"


def exercise_region_accuracy(context, check):
    from test_e2e import BASE as E2E_BASE, send_cmd

    checks = []
    report_check = check

    def check(name, passed, detail):
        checks.append({"name": name, "ok": bool(passed), **({"detail": detail} if not passed else {})})
        report_check(name, passed, detail)

    page = context.new_page()

    def fresh():
        page.goto(E2E_BASE + "/region-probe.html", wait_until="domcontentloaded")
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

        fresh()
        rid = request({"label": "类切换可见性专属业务文案"}, '<div class="body"><b>类切换可见性专属业务文案</b></div>')
        score("class_vis_initial", [expect(rid)])
        page.evaluate("() => document.querySelector('#target').classList.add('is-hidden')")
        page.wait_for_timeout(400)
        score("class_display_hide", [])
        page.evaluate("() => document.querySelector('#target').classList.remove('is-hidden')")
        page.wait_for_timeout(400)
        score("class_display_show", [expect(rid)])
        page.evaluate("() => document.querySelector('#target').classList.add('is-collapsed')")
        page.wait_for_timeout(400)
        score("class_descendant_hide", [])
        page.evaluate("() => document.querySelector('#target').classList.remove('is-collapsed')")
        page.wait_for_timeout(400)
        score("class_descendant_show", [expect(rid)])
        page.evaluate("() => document.querySelector('#target b').classList.add('is-invisible')")
        page.wait_for_timeout(400)
        score("class_visibility_hide", [])
        page.evaluate("() => document.querySelector('#target b').classList.remove('is-invisible')")
        page.wait_for_timeout(400)
        score("class_visibility_show", [expect(rid)])
        page.evaluate("() => document.querySelector('#target b').classList.add('is-zero')")
        page.wait_for_timeout(400)
        score("class_opacity_hide", [])
        page.evaluate("() => document.querySelector('#target b').classList.remove('is-zero')")
        page.wait_for_timeout(400)
        score("class_opacity_show", [expect(rid)])
        page.evaluate("() => { document.querySelector('#target b').style.display = 'none'; }")
        page.wait_for_timeout(400)
        score("style_display_hide", [])
        page.evaluate("() => { document.querySelector('#target b').style.display = ''; }")
        page.wait_for_timeout(400)
        score("style_display_show", [expect(rid)])
        page.evaluate("() => { document.querySelector('#target b').style.opacity = '0'; }")
        page.wait_for_timeout(400)
        score("style_opacity_hide", [])
        page.evaluate("() => { document.querySelector('#target b').style.opacity = '1'; }")
        page.wait_for_timeout(400)
        score("style_opacity_show", [expect(rid)])

        anim_delta = page.evaluate(
            """async () => {
              const host = document.querySelector('locus-root');
              const start = Number(host.getAttribute('data-locus-rematch-count') || 0);
              const node = document.querySelector('#target b');
              for (let i = 0; i < 18; i++) {
                node.style.transform = 'translateX(' + (i % 6) + 'px)';
                node.style.color = i % 2 ? '#222' : '#555';
                node.className = i % 2 ? 'pulse-a' : 'pulse-b';
                await new Promise(r => setTimeout(r, 30));
              }
              await new Promise(r => setTimeout(r, 260));
              return Number(host.getAttribute('data-locus-rematch-count') || 0) - start;
            }"""
        )
        check("style_class_animation_skips_rematch", anim_delta == 0, f"delta={anim_delta}")
        score("style_class_animation_keeps_region", [expect(rid)])

        def check_equiv(name, require_incremental=True):
            res = send_cmd(page, "verify-full-rematch")
            ok = bool(res and res.get("ok") and res.get("equal"))
            if require_incremental:
                ok = ok and int((res.get("stats") or {}).get("incrementalCount") or 0) > 0
            check(name, ok, json.dumps(res, ensure_ascii=False))
            return res

        fresh()
        rid = request({"label": "增量文本对照专属名称"}, '<div id="box"><b>等待更新</b></div><div id="extra"><span>旁白</span></div>')
        page.evaluate("() => { document.querySelector('#box b').firstChild.nodeValue = '增量文本对照专属名称'; }")
        page.wait_for_timeout(400)
        score("incremental_text_update_region", [expect(rid)])
        check_equiv("incremental_vs_full_text_update")

        fresh()
        rid = request({"amount": 1938472}, '<div id="box"><b><span>193.8</span><span id="unit">万</span></b></div>')
        score("incremental_composite_initial", [expect(rid)])
        page.evaluate("() => { document.querySelector('#unit').hidden = true; }")
        page.wait_for_timeout(400)
        score("incremental_composite_hide", [])
        check_equiv("incremental_vs_full_composite_hide")
        page.evaluate("() => { document.querySelector('#unit').hidden = false; }")
        page.wait_for_timeout(400)
        score("incremental_composite_show", [expect(rid)])
        check_equiv("incremental_vs_full_composite_show")

        fresh()
        rid = request({"label": "增量类切换对照文案"}, '<div class="body"><b>增量类切换对照文案</b></div>')
        page.evaluate("() => document.querySelector('#target').classList.add('is-collapsed')")
        page.wait_for_timeout(400)
        check_equiv("incremental_vs_full_class_hide")
        page.evaluate("() => document.querySelector('#target').classList.remove('is-collapsed')")
        page.wait_for_timeout(400)
        score("incremental_class_show", [expect(rid)])
        check_equiv("incremental_vs_full_class_show")

        fresh()
        rid = request({"label": "异常回退全量恢复文案"}, '<div id="box"><b>初始占位</b></div>')
        before_fb = int((send_cmd(page, "trigger-incremental-fallback") or {}).get("fallbackCount") or 0)
        page.evaluate("() => { document.querySelector('#box b').firstChild.nodeValue = '异常回退全量恢复文案'; }")
        page.wait_for_timeout(400)
        score("incremental_exception_fallback_region", [expect(rid)])
        fb_res = check_equiv("incremental_exception_fallback_equiv", require_incremental=False)
        after_fb = int(((fb_res or {}).get("stats") or {}).get("fallbackCount") or 0)
        check("incremental_exception_fallback_counted", after_fb > before_fb, f"before={before_fb} after={after_fb}")

        page.evaluate("""() => {
          const el = document.querySelector('#box b');
          el.firstChild.nodeValue = '即将脱离文档';
          el.remove();
        }""")
        page.wait_for_timeout(400)
        score("incremental_detached_root_invalidates", [])
        check_equiv("incremental_detached_root_equiv", require_incremental=False)
    finally:
        page.close(run_before_unload=True)
    report = {"passed": sum(item["ok"] for item in checks), "failed": sum(not item["ok"] for item in checks), "checks": checks}
    report_path = ROOT / "screenshots" / "region-accuracy-report.json"
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def build_ego_accuracy_script(base_url: str) -> str:
    base_json = json.dumps(base_url)
    prefix_json = json.dumps(RESULT_PREFIX)
    return f"""
const BASE = {base_json};
const RESULT_PREFIX = {prefix_json};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const task = await taskSpace("locus region accuracy");
const checks = [];
function recordCheck(name, ok, detail) {{
  const passed = Boolean(ok);
  checks.push(passed ? {{ name, ok: true }} : {{ name, ok: false, detail: String(detail || "") }});
  console.log((passed ? "PASS " : "FAIL ") + name + " " + String(detail || ""));
}}

try {{
  const page = task.page("p1");

  // Reload the unpacked Locus extension and discover its ID for read-only command relay.
  await page.goto("chrome://extensions/", {{ waitUntil: "domcontentloaded", timeout: 15000 }});
  await sleep(500);
  const extInfo = await page.evaluate(() => {{
    const mgr = document.querySelector("extensions-manager");
    const list = mgr?.shadowRoot?.querySelector("extensions-item-list");
    const items = list?.shadowRoot?.querySelectorAll("extensions-item") || [];
    for (const item of items) {{
      const name = item.shadowRoot?.querySelector("#name")?.textContent?.trim() || "";
      if (name === "Locus") {{
        const btn = item.shadowRoot?.querySelector("#dev-reload-button");
        if (btn) btn.click();
        return {{ found: true, id: item.id || item.getAttribute("id") || "", clicked: !!btn }};
      }}
    }}
    return {{ found: false, id: "", clicked: false }};
  }});
  if (!extInfo.found || !extInfo.id) {{
    throw new Error("未在 ego-lite 的 chrome://extensions 检测到已加载的 Locus 扩展。");
  }}
  if (extInfo.clicked) await sleep(800);

  const cmdPage = await task.newPage();
  await cmdPage.goto(`chrome-extension://${{extInfo.id}}/options/options.html`, {{ waitUntil: "domcontentloaded", timeout: 15000 }});

  let probeUrl = "";
  async function fresh() {{
    probeUrl = BASE + "/region-probe.html?_=" + Date.now() + "-" + Math.random().toString(36).slice(2, 6);
    await page.goto(probeUrl, {{ waitUntil: "domcontentloaded", timeout: 15000 }});
    await page.waitForSelector("locus-root", {{ state: "attached", timeout: 15000 }});
  }}

  async function records() {{
    return await page.evaluate(() => JSON.parse(document.querySelector("locus-root")?.dataset.locusDebug || "[]"));
  }}

  async function request(payload, markup = null, url = "/api/region-primary", target = "#target") {{
    const count = (await records()).length;
    await page.evaluate(
      async ({{ payload, markup, url, target }}) => {{
        await fetch(url, {{
          method: "POST",
          headers: {{ "Content-Type": "application/json" }},
          body: JSON.stringify(payload),
        }}).then((r) => r.json());
        if (markup !== null) document.querySelector(target).innerHTML = markup;
      }},
      {{ payload, markup, url, target }},
    );
    await page.waitForFunction(
      (prev) => Number(document.querySelector("locus-root")?.dataset.locusCount || 0) > prev,
      count,
      {{ timeout: 10000 }},
    );
    await sleep(500);
    const list = await records();
    return list[list.length - 1].id;
  }}

  async function score(name, expected) {{
    const {{ result, error }} = await page.evaluate((exp) => {{
      window.__locusExpect = exp;
      return {{
        result: window.__locusScore(),
        error: document.querySelector("locus-root")?.getAttribute("data-locus-match-error") || "",
      }};
    }}, expected);
    recordCheck(name, result.fp === 0 && result.fn === 0 && !error, JSON.stringify(result) + (error || ""));
  }}

  function expect(requestId, selector = "#target", path = "/api/region-primary") {{
    return {{ path, selector, requestId, relation: "exact" }};
  }}

  async function sendCmd(cmd, payload = null) {{
    return await cmdPage.evaluate(
      async ({{ targetUrl, cmd, payload }}) => {{
        const tabs = await chrome.tabs.query({{}});
        const tab = tabs.find((item) => item.url === targetUrl) ||
          tabs.find((item) => item.url && item.url.indexOf("/region-probe.html") !== -1);
        if (!tab) return {{ ok: false, reason: "no-tab" }};
        return await chrome.tabs.sendMessage(tab.id, {{ type: "command", cmd, payload }}, {{ frameId: 0 }});
      }},
      {{ targetUrl: probeUrl, cmd, payload }},
    );
  }}

  async function checkEquiv(name, requireIncremental = true) {{
    const res = await sendCmd("verify-full-rematch");
    let ok = Boolean(res && res.ok && res.equal);
    if (requireIncremental) ok = ok && Number(res?.stats?.incrementalCount || 0) > 0;
    recordCheck(name, ok, JSON.stringify(res));
    return res;
  }}

  const basicCases = [
    ["rounding_valid", {{ amount: 1938472 }}, "<b>193.8万</b>", true],
    ["rounding_invalid", {{ amount: 1938472 }}, "<b>192万</b>", false],
    ["rounding_integer", {{ amount: 1938472 }}, "<b>194万</b>", true],
    ["percent_precision", {{ ratio: 0.125 }}, "<b>12.7%</b>", false],
    ["numeric_string", {{ amount: "48291" }}, "<b>48,291</b>", true],
    ["leading_zero_identifier", {{ amount: "048291" }}, "<b>48,291</b>", false],
    ["identifier_field", {{ cardNo: "48291" }}, "<b>48,291</b>", false],
    ["long_identifier", {{ value: "330106201903180028" }}, "<b>33010620190318万</b>", false],
    ["split_unit", {{ amount: 1938472 }}, "<b><span>193.8</span><span>万</span></b>", true],
    ["split_hidden_unit", {{ amount: 1938472 }}, "<b><span>193.8</span><span hidden>万</span></b>", false],
    ["split_unrelated_blocks", {{ amount: 1938472 }}, "<div>193.8</div><div>万</div>", false],
  ];
  for (const [name, payload, markup, matched] of basicCases) {{
    await fresh();
    const rid = await request(payload, markup);
    await score(name, matched ? [expect(rid)] : []);
  }}

  await fresh();
  let rid = await request({{ label: "独特业务展示名称甲" }}, "<b>独特业务展示名称甲</b>");
  await score("before_clear", [expect(rid)]);
  await page.evaluate(() => {{ document.querySelector("#target").textContent = "暂无数据"; }});
  await sleep(500);
  await score("clear_invalidates", []);

  await fresh();
  rid = await request({{ label: "独特业务展示名称乙" }}, "<b>独特业务展示名称乙</b>");
  await sleep(3200);
  rid = await request({{ label: "独特业务展示名称乙" }}, "<b>独特业务展示名称乙</b>");
  await sleep(3200);
  await score("poll_latest_request", [expect(rid)]);
  const pollRecs = await records();
  recordCheck(
    "poll_latest_fields",
    Boolean(pollRecs[pollRecs.length - 1]?.fields?.length) && !(pollRecs[0]?.fields?.length),
    "latest request owns fields",
  );

  await fresh();
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", "<section id=second>等待加载</section>"));
  const first = await request({{ label: "第一张独立业务卡片" }}, "<b>第一张独立业务卡片</b>", "/api/region-primary?page=1");
  const second = await request({{ label: "第二张独立业务卡片" }}, "<b>第二张独立业务卡片</b>", "/api/region-primary?page=2", "#second");
  await score("independent_query_regions", [expect(first), expect(second, "#second")]);

  await fresh();
  await request({{ label: "多个接口共享的普通文案" }}, "<b>多个接口共享的普通文案</b>");
  await request({{ label: "多个接口共享的普通文案" }}, null, "/api/region-other");
  await score("shared_invalidates_without_dom_change", []);
  await sleep(3200);
  await page.evaluate(() => {{ document.querySelector("#target").textContent = "多个接口共享的普通文案"; }});
  await sleep(500);
  await score("shared_across_endpoints", []);

  await fresh();
  rid = await request({{ label: "等待用户展开的业务名称" }});
  await sleep(3600);
  await page.evaluate(() => {{ document.querySelector("#target").innerHTML = "<b>等待用户展开的业务名称</b>"; }});
  await sleep(500);
  await score("late_render", [expect(rid)]);
  await page.evaluate(() => {{ document.querySelector("#target b").firstChild.nodeValue = "暂无数据"; }});
  await sleep(500);
  await score("late_text_change_invalidates", []);

  await fresh();
  rid = await request({{ amount: 1938472 }}, '<b hidden><span>193.8</span><span>万</span></b>');
  await score("hidden_composite", []);
  await sleep(3200);
  await page.evaluate(() => {{ document.querySelector("#target b").hidden = false; }});
  await sleep(500);
  await score("revealed_composite", [expect(rid)]);
  await page.evaluate(() => {{ document.querySelector("#target b").hidden = true; }});
  await sleep(500);
  await score("hidden_invalidates", []);

  await fresh();
  rid = await request({{ label: "等待移动的独特业务名称" }}, "<b>等待移动的独特业务名称</b>");
  await page.evaluate(() => {{
    document.body.insertAdjacentHTML("beforeend", "<section id=second></section>");
    document.querySelector("#second").append(document.querySelector("#target b"));
  }});
  await sleep(500);
  await score("moved_text_region", [expect(rid, "#second")]);

  const scorerRes = await page.evaluate((id) => {{
    const host = document.querySelector("locus-root");
    const previous = host.dataset.locusDebug;
    window.__locusExpect = [{{ path: "/api/region-primary", selector: "#second", requestId: id, relation: "exact" }}];
    function run(reqId, selectors) {{
      host.dataset.locusDebug = JSON.stringify([{{ id: reqId, path: "/api/region-primary", regions: selectors.map((selector) => ({{ selector }})) }}]);
      return window.__locusScore();
    }}
    const out = {{
      wrongRequest: run("older-request", ["#second"]),
      oversized: run(id, ["body"]),
      duplicates: run(id, ["#second", "#second"]),
    }};
    host.dataset.locusDebug = previous;
    return out;
  }}, rid);
  recordCheck("scorer_request_identity", scorerRes.wrongRequest.fp === 1 && scorerRes.wrongRequest.fn === 1, JSON.stringify(scorerRes.wrongRequest));
  recordCheck("scorer_region_bounds", scorerRes.oversized.fp === 1, JSON.stringify(scorerRes.oversized));
  recordCheck("scorer_duplicate_regions", scorerRes.duplicates.tp === 1 && scorerRes.duplicates.fp === 1, JSON.stringify(scorerRes.duplicates));

  await fresh();
  rid = await request({{
    records: [
      {{ name: "第一行独特名称", email: "first@region.test", amount: "48291" }},
      {{ name: "第二行独特名称", email: "second@region.test", amount: "1938472" }},
    ],
  }}, `<table><tbody>
    <tr><td>第一行独特名称</td><td>first@region.test</td><td>48,291</td></tr>
    <tr><td>第二行独特名称</td><td>second@region.test</td><td>194万</td></tr>
  </tbody></table>`);
  await score("numeric_string_table_region", [expect(rid, "#target table")]);
  const tableRecs = await records();
  const fieldPaths = new Set((tableRecs[tableRecs.length - 1]?.fields || []).map((f) => f.path));
  recordCheck(
    "numeric_string_table_fields",
    fieldPaths.has("records[0].amount") && fieldPaths.has("records[1].amount"),
    JSON.stringify([...fieldPaths].sort()),
  );
  await page.evaluate(() => {{ document.querySelector("#target table").hidden = true; }});
  await sleep(500);
  await score("hidden_table_invalidates", []);
  await page.evaluate(() => {{ document.querySelector("#target table").hidden = false; }});
  await sleep(500);
  await score("revealed_table", [expect(rid, "#target table")]);

  await fresh();
  rid = await request({{ label: "类切换可见性专属业务文案" }}, '<div class="body"><b>类切换可见性专属业务文案</b></div>');
  await score("class_vis_initial", [expect(rid)]);
  const visSteps = [
    ["class_display_hide", () => document.querySelector("#target").classList.add("is-hidden"), false],
    ["class_display_show", () => document.querySelector("#target").classList.remove("is-hidden"), true],
    ["class_descendant_hide", () => document.querySelector("#target").classList.add("is-collapsed"), false],
    ["class_descendant_show", () => document.querySelector("#target").classList.remove("is-collapsed"), true],
    ["class_visibility_hide", () => document.querySelector("#target b").classList.add("is-invisible"), false],
    ["class_visibility_show", () => document.querySelector("#target b").classList.remove("is-invisible"), true],
    ["class_opacity_hide", () => document.querySelector("#target b").classList.add("is-zero"), false],
    ["class_opacity_show", () => document.querySelector("#target b").classList.remove("is-zero"), true],
    ["style_display_hide", () => {{ document.querySelector("#target b").style.display = "none"; }}, false],
    ["style_display_show", () => {{ document.querySelector("#target b").style.display = ""; }}, true],
    ["style_opacity_hide", () => {{ document.querySelector("#target b").style.opacity = "0"; }}, false],
    ["style_opacity_show", () => {{ document.querySelector("#target b").style.opacity = "1"; }}, true],
  ];
  for (const [stepName, fn, visible] of visSteps) {{
    await page.evaluate(fn);
    await sleep(400);
    await score(stepName, visible ? [expect(rid)] : []);
  }}

  const animDelta = await page.evaluate(async () => {{
    const host = document.querySelector("locus-root");
    const start = Number(host.getAttribute("data-locus-rematch-count") || 0);
    const node = document.querySelector("#target b");
    for (let i = 0; i < 18; i++) {{
      node.style.transform = "translateX(" + (i % 6) + "px)";
      node.style.color = i % 2 ? "#222" : "#555";
      node.className = i % 2 ? "pulse-a" : "pulse-b";
      await new Promise((r) => setTimeout(r, 30));
    }}
    await new Promise((r) => setTimeout(r, 260));
    return Number(host.getAttribute("data-locus-rematch-count") || 0) - start;
  }});
  recordCheck("style_class_animation_skips_rematch", animDelta === 0, "delta=" + animDelta);
  await score("style_class_animation_keeps_region", [expect(rid)]);

  await fresh();
  rid = await request({{ label: "增量文本对照专属名称" }}, '<div id="box"><b>等待更新</b></div><div id="extra"><span>旁白</span></div>');
  await page.evaluate(() => {{ document.querySelector("#box b").firstChild.nodeValue = "增量文本对照专属名称"; }});
  await sleep(400);
  await score("incremental_text_update_region", [expect(rid)]);
  await checkEquiv("incremental_vs_full_text_update");

  await fresh();
  rid = await request({{ amount: 1938472 }}, '<div id="box"><b><span>193.8</span><span id="unit">万</span></b></div>');
  await score("incremental_composite_initial", [expect(rid)]);
  await page.evaluate(() => {{ document.querySelector("#unit").hidden = true; }});
  await sleep(400);
  await score("incremental_composite_hide", []);
  await checkEquiv("incremental_vs_full_composite_hide");
  await page.evaluate(() => {{ document.querySelector("#unit").hidden = false; }});
  await sleep(400);
  await score("incremental_composite_show", [expect(rid)]);
  await checkEquiv("incremental_vs_full_composite_show");

  await fresh();
  rid = await request({{ label: "增量类切换对照文案" }}, '<div class="body"><b>增量类切换对照文案</b></div>');
  await page.evaluate(() => document.querySelector("#target").classList.add("is-collapsed"));
  await sleep(400);
  await checkEquiv("incremental_vs_full_class_hide");
  await page.evaluate(() => document.querySelector("#target").classList.remove("is-collapsed"));
  await sleep(400);
  await score("incremental_class_show", [expect(rid)]);
  await checkEquiv("incremental_vs_full_class_show");

  await fresh();
  rid = await request({{ label: "异常回退全量恢复文案" }}, '<div id="box"><b>初始占位</b></div>');
  const beforeFb = Number((await sendCmd("trigger-incremental-fallback"))?.fallbackCount || 0);
  await page.evaluate(() => {{ document.querySelector("#box b").firstChild.nodeValue = "异常回退全量恢复文案"; }});
  await sleep(400);
  await score("incremental_exception_fallback_region", [expect(rid)]);
  const fbRes = await checkEquiv("incremental_exception_fallback_equiv", false);
  const afterFb = Number(fbRes?.stats?.fallbackCount || 0);
  recordCheck("incremental_exception_fallback_counted", afterFb > beforeFb, `before=${{beforeFb}} after=${{afterFb}}`);

  await page.evaluate(() => {{
    const el = document.querySelector("#box b");
    el.firstChild.nodeValue = "即将脱离文档";
    el.remove();
  }});
  await sleep(400);
  await score("incremental_detached_root_invalidates", []);
  await checkEquiv("incremental_detached_root_equiv", false);

  const report = {{
    passed: checks.filter((c) => c.ok).length,
    failed: checks.filter((c) => !c.ok).length,
    checks,
  }};
  console.log(RESULT_PREFIX + JSON.stringify(report));
}} finally {{
  await task.finish({{ keep: [] }});
}}
""".strip()


def run_in_ego(ego_bin: str) -> dict:
    script = build_ego_accuracy_script(BASE)
    proc = subprocess.run(
        [ego_bin, "nodejs"],
        input=script,
        text=True,
        capture_output=True,
    )
    report = None
    remaining_stderr = []
    for line in proc.stdout.splitlines():
        if line.startswith(RESULT_PREFIX):
            report = json.loads(line[len(RESULT_PREFIX):])
        else:
            print(line, flush=True)
    for line in proc.stderr.splitlines():
        if report is None and line.startswith(RESULT_PREFIX):
            report = json.loads(line[len(RESULT_PREFIX):])
        elif line.startswith(("PASS ", "FAIL ")):
            print(line, flush=True)
        elif line.strip():
            remaining_stderr.append(line)
    if remaining_stderr:
        sys.stderr.write("\n".join(remaining_stderr) + "\n")
    if proc.returncode != 0:
        raise RuntimeError(f"ego-browser 执行失败（退出码 {proc.returncode}）")
    if report is None:
        raise RuntimeError("未从 ego-browser 输出中解析到准确度测试报告")
    return report


def main() -> int:
    ego_bin = find_ego_browser()
    server = start_server()
    try:
        report = run_in_ego(ego_bin)
    finally:
        server.terminate()
        try:
            server.wait(timeout=3)
        except Exception:
            server.kill()
    report_path = ROOT / "screenshots" / "region-accuracy-report.json"
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    failures = [item["name"] for item in report["checks"] if not item["ok"]]
    print(f"{len(failures)} failed: {', '.join(failures)}")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())

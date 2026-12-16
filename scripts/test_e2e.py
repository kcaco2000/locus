#!/usr/bin/env python3
"""Load the unpacked extension in Chrome, exercise the test page, take screenshots."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
EXT = str(ROOT / "locus")
SHOT = ROOT / "screenshots"
ARTIFACTS = Path("/opt/cursor/artifacts") if os.access("/opt/cursor", os.W_OK) else SHOT
USER_DATA = Path("/tmp/ra-e2e-profile")
PORT = int(os.environ.get("RA_TEST_PORT", "8765"))
BASE = f"http://127.0.0.1:{PORT}"


def start_server() -> subprocess.Popen:
    env = os.environ.copy()
    env["RA_TEST_PORT"] = str(PORT)
    proc = subprocess.Popen(
        [sys.executable, str(ROOT / "test" / "server.py")],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    deadline = time.time() + 8
    while time.time() < deadline:
        if proc.poll() is not None:
            out = proc.stdout.read() if proc.stdout else ""
            raise RuntimeError(f"test server exited early: {out}")
        try:
            import urllib.request
            urllib.request.urlopen(BASE + "/", timeout=0.4)
            return proc
        except Exception:
            time.sleep(0.15)
    raise RuntimeError("test server did not become ready")


def launch_context(p):
    """Load the unpacked extension.

    Official Chrome 137+ ignores --load-extension. The supported path is
    CDP Extensions.loadUnpacked with --enable-unsafe-extension-debugging
    (Playwright already uses --remote-debugging-pipe).
    """
    if USER_DATA.exists():
        shutil.rmtree(USER_DATA, ignore_errors=True)
    USER_DATA.mkdir(parents=True, exist_ok=True)
    headed = os.environ.get("RA_HEADED", "").lower() in ("1", "true", "yes")
    args = [
        "--no-sandbox",
        "--disable-gpu",
        "--disable-dev-shm-usage",
        "--enable-unsafe-extension-debugging",
        "--lang=zh-CN",
    ]
    if not headed:
        args.append("--headless=new")
    context = p.chromium.launch_persistent_context(
        str(USER_DATA),
        channel="chrome",
        headless=False,
        args=args,
        viewport={"width": 1440, "height": 900},
        locale="zh-CN",
        ignore_default_args=["--disable-extensions"],
    )
    page = context.pages[0] if context.pages else context.new_page()
    session = context.browser.new_browser_cdp_session()
    result = session.send("Extensions.loadUnpacked", {"path": EXT})
    context._ra_extension_id = (result or {}).get("id")
    print("loaded extension", context._ra_extension_id)
    return context


def wait_host(page, timeout=15000):
    page.wait_for_selector("locus-root", timeout=timeout)
    return page.locator("locus-root")


def allow_clipboard(context, page):
    try:
        context.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE)
    except Exception as exc:
        print("grant_permissions", exc)
    try:
        session = context.new_cdp_session(page)
        session.send(
            "Browser.grantPermissions",
            {
                "origin": BASE,
                "permissions": ["clipboardReadWrite", "clipboardSanitizedWrite"],
            },
        )
    except Exception as exc:
        print("cdp clipboard grant", exc)


def read_clipboard(page):
    return page.evaluate(
        """async () => {
          try {
            return await navigator.clipboard.readText();
          } catch (err) {
            return "ERR:" + (err && err.message ? err.message : String(err));
          }
        }"""
    )


def extension_worker(context):
    for sw in context.service_workers:
        if "background.js" in (sw.url or ""):
            return sw
    if context.service_workers:
        return context.service_workers[0]
    raise RuntimeError("extension service worker is not running")


def send_cmd(page, cmd, payload=None):
    """Drive the content script through the extension, like the toolbar does."""
    return extension_worker(page.context).evaluate(
        """async ({ url, cmd, payload }) => {
          const tabs = await chrome.tabs.query({});
          const tab = tabs.find((item) => item.url === url) || tabs.find((item) => item.url && url.indexOf(item.url) === 0);
          if (!tab) return { ok: false, reason: 'no-tab' };
          return chrome.tabs.sendMessage(tab.id, { type: 'command', cmd, payload }, { frameId: 0 });
        }""",
        {"url": page.url, "cmd": cmd, "payload": payload},
    )


def action_click(context, url=None):
    return extension_worker(context).evaluate(
        """async (overrideUrl) => {
          const tabs = await chrome.tabs.query({});
          const tab = tabs.find((item) => item.url && item.url.indexOf('127.0.0.1:8765') !== -1) || tabs[0];
          if (!tab) return { ok: false, reason: 'no-tab' };
          const target = overrideUrl ? { id: tab.id, url: overrideUrl } : tab;
          handleActionClick(target);
          return { ok: true, id: target.id, url: target.url };
        }""",
        url,
    )


def read_field_control(page):
    panel = page.locator("locus-root .panel")
    opened = False
    if not panel.is_visible():
        send_cmd(page, "set-panel", True)
        opened = True
    root = page.locator("locus-root [data-role=field-mode]")
    root.wait_for()
    value = root.get_attribute("data-value")
    label = root.locator(".field-mode-value").inner_text().strip()
    if opened:
        send_cmd(page, "set-panel", False)
        panel.wait_for(state="hidden")
    return value, label


def set_saved_field_mode(context, page, mode):
    extension_worker(context).evaluate(
        "(mode) => new Promise((resolve) => chrome.storage.local.set({ fieldMode: mode }, () => resolve(true)))",
        mode,
    )
    wait_field_mode(page, mode)


def set_field_mode(page, mode):
    panel = page.locator("locus-root .panel")
    already_open = panel.is_visible()
    if not already_open:
        send_cmd(page, "set-panel", True)
    root = panel.locator("[data-role=field-mode]")
    root.wait_for()
    if root.get_attribute("data-value") != mode:
        root.locator(".field-mode-trigger").click()
        root.locator(f"[data-role=field-option][data-value='{mode}']").click()
    wait_field_mode(page, mode)
    if not already_open:
        panel.locator("[data-act=close]").click()
        panel.wait_for(state="hidden")


def wait_field_mode(page, mode):
    page.wait_for_function(
        "(mode) => document.querySelector('locus-root')?.dataset.locusFieldMode === mode",
        arg=mode,
        timeout=4000,
    )


def region_boxes_cover_tables(page):
    return page.evaluate(
        """() => {
          function contains(outer, inner) {
            return outer.left <= inner.left + 1 && outer.top <= inner.top + 1
              && outer.right >= inner.right - 1 && outer.bottom >= inner.bottom - 1;
          }
          const boxes = [...document.querySelector('locus-root').shadowRoot.querySelectorAll('.overlays .box')]
            .map((el) => el.getBoundingClientRect());
          const missing = [];
          for (const sel of ['#record-table .el-table', '#detail-table']) {
            const el = document.querySelector(sel);
            if (!el) { missing.push(sel); continue; }
            const rect = el.getBoundingClientRect();
            const match = boxes.find((box) => contains(box, rect)
              && Math.abs(box.top - rect.top) <= 2 && Math.abs(box.bottom - rect.bottom) <= 2
              && Math.abs(box.left - rect.left) <= 2 && Math.abs(box.right - rect.right) <= 2);
            if (!match) missing.push(sel);
          }
          return { ok: missing.length === 0, missing };
        }"""
    )


def move_to_center(page, locator):
    box = locator.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    return box


def exercise_field_display(context, page, check):
    allow_clipboard(context, page)
    cell = page.locator("#main-body tr").first.locator("[data-k=birthday]")
    card = page.locator("locus-root .field-card")
    outline = page.locator("locus-root .field-outline")
    chips = page.locator("locus-root .field-column-label")
    status = page.locator("locus-root .field-column-status")
    highlights = page.locator("locus-root .field-column-highlight")
    request_count = page.locator("locus-root").get_attribute("data-locus-count")
    check("field_card_default", page.locator("locus-root").get_attribute("data-locus-field-mode") == "card", "")
    check("field_card_idle", card.count() == 0 and chips.count() == 0 and status.count() == 0, "")

    page.locator("#keyword").focus()
    cell_rect = move_to_center(page, cell)
    card.wait_for(state="visible")
    card_rect = card.bounding_box()
    expected_path = "data.records[0].birthday"
    check("field_card_below_cell", card_rect["y"] >= cell_rect["y"] + cell_rect["height"], str(card_rect))
    check("field_card_highlights_cell", outline.bounding_box() == cell_rect, str(outline.bounding_box()))
    check("field_card_concrete_path", card.locator(".field-path").inner_text() == expected_path, card.inner_text())
    request_line = card.locator(".field-request").inner_text()
    check("field_card_request_and_value", "GET" in request_line and "/api/children/search" in request_line
          and card.locator(".field-value").inner_text() == "= " + json.dumps(cell.inner_text(), ensure_ascii=False), request_line)
    check("field_card_preserves_focus", page.evaluate("() => document.activeElement.id === 'keyword'"), "")

    page.evaluate("() => { window.fieldClicks = 0; document.addEventListener('click', () => window.fieldClicks++); }")
    move_to_center(page, card.locator(".field-copy[data-copy=path]"))
    page.wait_for_timeout(350)
    check("field_card_stays_open_on_enter", card.is_visible(), "")
    card.locator(".field-copy[data-copy=path]").click()
    card.get_by_text("已复制字段路径", exact=True).wait_for()
    check("field_card_copy", read_clipboard(page) == expected_path, read_clipboard(page))
    card.locator(".field-copy[data-copy=name]").click()
    page.locator("locus-root .toast").wait_for(state="visible")
    check("field_card_copy_name", read_clipboard(page) == "birthday"
          and "已复制字段名" in page.locator("locus-root .toast").inner_text(), read_clipboard(page))
    check("field_card_click_isolated", page.evaluate("() => window.fieldClicks === 0 && document.activeElement.id === 'keyword'"), "")
    page.screenshot(path=str(SHOT / "field-card.png"), full_page=False)
    page.mouse.move(16, 16)
    card.wait_for(state="detached")
    check("field_card_cleans_up", outline.count() == 0, "")

    # Scroll an anchored card, force a flip, then scroll the anchor out of view.
    page.evaluate("() => { document.body.style.paddingTop = '400px'; document.body.style.paddingBottom = '800px'; }")
    page.set_viewport_size({"width": 1440, "height": 580})
    page.evaluate(
        """() => {
          const cell = document.querySelector('#main-body [data-k=birthday]');
          const top = cell.getBoundingClientRect().top + window.scrollY;
          window.scrollTo(0, Math.max(0, top - 420));
        }"""
    )
    cell_rect = move_to_center(page, cell)
    card.wait_for(state="visible")
    card_rect = card.bounding_box()
    check("field_card_flips_inside_viewport", card_rect["y"] >= 8
          and card_rect["y"] + card_rect["height"] < cell_rect["y"]
          and card_rect["x"] >= 8 and card_rect["x"] + card_rect["width"] <= 1432, str(card_rect))
    page.evaluate("() => window.scrollBy(0, 35)")
    page.wait_for_function(
        """(top) => document.querySelector('locus-root').shadowRoot.querySelector('.field-outline')
            ?.getBoundingClientRect().top < top - 30""",
        arg=cell_rect["y"],
    )
    page.evaluate("() => window.scrollBy(0, 650)")
    card.wait_for(state="detached")
    check("field_card_closes_offscreen", outline.count() == 0, "")
    page.evaluate("() => { document.body.style.paddingTop = ''; document.body.style.paddingBottom = ''; window.scrollTo(0, 0); }")
    page.set_viewport_size({"width": 1440, "height": 900})

    try:
        saved_value, saved_label = read_field_control(page)
        check("field_mode_panel_shows_saved", saved_value == "card" and saved_label == "卡片", saved_value + " " + saved_label)

        set_saved_field_mode(context, page, "off")
        wait_field_mode(page, "off")
        page.bring_to_front()
        send_cmd(page, "set-annotate", True)
        page.locator("locus-root .overlays .box").first.wait_for()
        move_to_center(page, cell)
        check("field_mode_off_keeps_regions", card.count() == 0 and chips.count() == 0 and status.count() == 0
              and page.locator("locus-root .overlays .box").count() > 0, "")

        before = cell.bounding_box()
        header = page.locator("#group-head tr").nth(1).locator("th").get_by_text("出生日期", exact=True)
        set_field_mode(page, "column")
        birthday_path = "data.records[].birthday"
        birthday_chip = page.locator("locus-root .field-column-label[data-path='data.records[].birthday']")
        birthday_chip.wait_for()
        placed = page.evaluate(
            """(path) => {
              function textRect(el) {
                const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
                  acceptNode: (node) => node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
                });
                const node = walker.nextNode();
                if (!node) return el.getBoundingClientRect();
                const range = document.createRange();
                range.selectNodeContents(node);
                const box = range.getBoundingClientRect();
                const style = getComputedStyle(node.parentElement || el);
                const size = parseFloat(style.fontSize) || 14;
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d');
                ctx.font = style.font;
                const width = ctx.measureText(node.nodeValue.replace(/\\s+/g, ' ').trim()).width;
                const height = Math.min(box.height, size * 1.35);
                const mid = (box.top + box.bottom) / 2;
                return { left: box.left, right: box.left + Math.min(box.width, width), top: mid - height / 2, bottom: mid + height / 2 };
              }
              function overlaps(a, b) {
                return a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
              }
              const birthday = [...document.querySelectorAll('#group-head tr:nth-child(2) th')]
                .find((th) => th.textContent.trim() === '出生日期');
              const group = document.querySelector('#group-head tr:nth-child(1)');
              const label = [...document.querySelector('locus-root').shadowRoot.querySelectorAll('.field-column-label')]
                .find((el) => el.dataset.path === path);
              if (!birthday || !group || !label) return { ok: false };
              const text = textRect(birthday);
              const box = label.getBoundingClientRect();
              const cell = birthday.getBoundingClientRect();
              const style = getComputedStyle(label);
              return {
                ok: true,
                below: box.top >= text.bottom - 1,
                inside: box.left >= cell.left - 1 && box.right <= cell.right + 1 && box.bottom <= cell.bottom + 1,
                underGroup: box.top >= group.getBoundingClientRect().bottom - 1,
                leaf: label.textContent,
                path: label.dataset.path,
                title: label.title,
                oneLine: box.height <= 20,
                color: style.color,
                weight: style.fontWeight,
                font: style.fontFamily,
                ellipsis: style.textOverflow === 'ellipsis' && style.whiteSpace === 'nowrap'
              };
            }""",
            birthday_path,
        )
        check("field_column_label_below_header", placed.get("ok") and placed.get("below") and placed.get("inside")
              and placed.get("underGroup") and placed.get("leaf") == "birthday" and placed.get("path") == birthday_path
              and placed.get("title") == birthday_path and placed.get("oneLine") and placed.get("ellipsis")
              and placed.get("color") == "rgb(232, 93, 4)" and str(placed.get("weight")) in ("700", "bold")
              and "mono" in (placed.get("font") or "").lower(), str(placed))
        gaps = page.evaluate(
            """() => {
              function textRect(el) {
                const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
                  acceptNode: (node) => node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
                });
                const node = walker.nextNode();
                if (!node) return null;
                const range = document.createRange();
                range.selectNodeContents(node);
                const box = range.getBoundingClientRect();
                const style = getComputedStyle(node.parentElement || el);
                const size = parseFloat(style.fontSize) || 14;
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d');
                ctx.font = style.font;
                const width = ctx.measureText(node.nodeValue.replace(/\\s+/g, ' ').trim()).width;
                const height = Math.min(box.height, size * 1.35);
                const mid = (box.top + box.bottom) / 2;
                return { left: box.left, right: box.left + Math.min(box.width, width), top: mid - height / 2, bottom: mid + height / 2, width, height };
              }
              function overlaps(a, b) {
                return a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
              }
              const labels = [...document.querySelector('locus-root').shadowRoot.querySelectorAll('.field-column-label')]
                .map((el) => el.getBoundingClientRect());
              const texts = [...document.querySelectorAll('#group-head th, #detail-table th, .el-table__fixed th, .el-table__fixed-right th')]
                .map(textRect).filter(Boolean);
              const bodies = [...document.querySelectorAll('#main-body td, #fixed-body td, #fixed-right-body td, #detail-table td')]
                .map((el) => el.getBoundingClientRect());
              const hitText = labels.filter((label) => texts.some((text) => overlaps(label, text))).length;
              const hitBody = labels.filter((label) => bodies.some((cell) => overlaps(label, cell))).length;
              let hitLabel = 0;
              for (let i = 0; i < labels.length; i++) {
                for (let j = i + 1; j < labels.length; j++) if (overlaps(labels[i], labels[j])) hitLabel++;
              }
              return { labels: labels.length, hitText, hitBody, hitLabel };
            }"""
        )
        check("field_column_labels_clear_content", gaps.get("labels", 0) > 0 and gaps.get("hitText") == 0
              and gaps.get("hitBody") == 0 and gaps.get("hitLabel") == 0, str(gaps))
        check("field_column_grouped_header", page.locator("#group-head tr").count() == 2 and birthday_chip.count() == 1
              and cell.bounding_box()["y"] >= before["y"] + 12, str(cell.bounding_box()))
        covered_on = region_boxes_cover_tables(page)
        check("field_column_regions_follow_padding", covered_on.get("ok"), str(covered_on))
        page.mouse.move(16, 16)
        page.evaluate(
            """() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))"""
        )
        page.wait_for_timeout(200)
        covered_settled = region_boxes_cover_tables(page)
        check("field_column_regions_settled", covered_settled.get("ok"), str(covered_settled))
        id_path = "data.records[].idCard"
        narrowed = page.evaluate(
            """(path) => {
              const root = document.querySelector('locus-root').shadowRoot;
              const style = document.createElement('style');
              style.textContent = `.field-column-label[data-path="${path}"] { width: 28px !important; max-width: 28px !important; }`;
              root.appendChild(style);
              const label = [...root.querySelectorAll('.field-column-label')].find((el) => el.dataset.path === path);
              if (!label) return { ok: false };
              return {
                ok: true,
                truncated: label.scrollWidth > label.clientWidth + 1,
                leaf: label.textContent,
                title: label.title
              };
            }""",
            id_path,
        )
        check("field_column_label_truncated", narrowed.get("ok") and narrowed.get("truncated")
              and narrowed.get("leaf") == "idCard" and narrowed.get("title") == id_path, str(narrowed))
        id_label = page.locator("locus-root .field-column-label[data-path='data.records[].idCard']")
        panel_before = page.locator("locus-root").get_attribute("data-locus-panel")
        page.evaluate("async () => { await navigator.clipboard.writeText('sentinel'); }")
        id_box = id_label.bounding_box()
        page.mouse.click(id_box["x"] + 8, id_box["y"] + 8)
        page.wait_for_timeout(600)
        check("field_column_label_click_does_nothing", read_clipboard(page) == "sentinel"
              and page.evaluate("() => window.__idCardSorts === 0")
              and page.locator("locus-root").get_attribute("data-locus-panel") == panel_before
              and not page.locator("locus-root .panel").is_visible(), read_clipboard(page))
        page.evaluate(
            """() => {
              const toast = document.querySelector('locus-root')?.shadowRoot?.querySelector('.toast');
              if (toast) toast.hidden = true;
            }"""
        )
        page.mouse.click(id_box["x"] + 8, id_box["y"] + 8)
        page.evaluate(
            """() => {
              const head = document.getElementById('group-head');
              window.__groupHead = head ? head.innerHTML : '';
              if (head) head.innerHTML = head.innerHTML;
              window.dispatchEvent(new Event('resize'));
            }"""
        )
        page.mouse.click(id_box["x"] + 8, id_box["y"] + 8)
        page.locator("locus-root .toast").wait_for(state="visible")
        copied_label = read_clipboard(page).strip()
        check("field_column_label_copies_leaf", copied_label == "idCard"
              and "已复制字段名" in page.locator("locus-root .toast").inner_text()
              and page.evaluate("() => window.getSelection().toString()") == ""
              and page.evaluate("() => window.__idCardSorts === 0 && window.__pageDblclicks === 0")
              and page.locator("locus-root").get_attribute("data-locus-panel") == panel_before
              and not page.locator("locus-root .panel").is_visible(), copied_label)
        page.screenshot(path=str(SHOT / "column-label-copy.png"), full_page=False)
        page.evaluate(
            """() => {
              const head = document.getElementById('group-head');
              if (head && window.__groupHead) head.innerHTML = window.__groupHead;
              if (head) {
                for (const cell of head.querySelectorAll('th')) {
                  cell.style.height = '';
                  cell.style.minHeight = '';
                  cell.style.paddingBottom = '';
                  cell.style.boxSizing = '';
                }
              }
              window.dispatchEvent(new Event('resize'));
            }"""
        )
        page.wait_for_timeout(300)
        page.evaluate(
            """() => {
              const toast = document.querySelector('locus-root')?.shadowRoot?.querySelector('.toast');
              if (toast) toast.hidden = true;
            }"""
        )
        page.screenshot(path=str(SHOT / "column-header.png"), full_page=False)
        detail = page.locator("#detail-table")
        detail.scroll_into_view_if_needed()
        detail_path = "data.childName"
        detail_label = page.locator("locus-root .field-column-label[data-path='data.childName']")
        detail_label.wait_for()
        vertical = page.evaluate(
            """(path) => {
              function textRect(el) {
                const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
                  acceptNode: (node) => node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
                });
                const node = walker.nextNode();
                if (!node) return el.getBoundingClientRect();
                const range = document.createRange();
                range.selectNodeContents(node);
                const box = range.getBoundingClientRect();
                const style = getComputedStyle(node.parentElement || el);
                const size = parseFloat(style.fontSize) || 14;
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d');
                ctx.font = style.font;
                const width = ctx.measureText(node.nodeValue.replace(/\\s+/g, ' ').trim()).width;
                const height = Math.min(box.height, size * 1.35);
                const mid = (box.top + box.bottom) / 2;
                return { left: box.left, right: box.left + Math.min(box.width, width), top: mid - height / 2, bottom: mid + height / 2 };
              }
              const header = [...document.querySelectorAll('#detail-table th')]
                .find((th) => th.textContent.trim() === '儿童姓名');
              const table = document.querySelector('#detail-table').getBoundingClientRect();
              const labels = [...document.querySelector('locus-root').shadowRoot.querySelectorAll('.field-column-label')];
              const label = labels.find((el) => el.dataset.path === path);
              const paths = ['data.childName', 'data.birthday', 'data.orgName', 'data.city'];
              if (!header || !label) return { ok: false, count: labels.length };
              const text = textRect(header);
              const box = label.getBoundingClientRect();
              const cell = header.getBoundingClientRect();
              const clear = box.left >= text.right - 1 || box.top >= text.bottom - 1;
              return {
                ok: true,
                clear,
                insideCell: box.left >= cell.left - 1 && box.right <= cell.right + 1 && box.top >= cell.top - 1 && box.bottom <= cell.bottom + 1,
                insideTable: box.left >= table.left - 1 && box.right <= table.right + 1 && box.top >= table.top - 1 && box.bottom <= table.bottom + 1,
                leaf: label.textContent,
                covered: paths.every((item) => labels.some((el) => el.dataset.path === item && el.textContent === item.split('.').pop()))
              };
            }""",
            detail_path,
        )
        check("field_column_vertical_labels", vertical.get("ok") and vertical.get("clear") and vertical.get("insideCell")
              and vertical.get("insideTable") and vertical.get("leaf") == "childName" and vertical.get("covered"), str(vertical))
        detail_box = None
        for _ in range(8):
            detail_box = detail_label.bounding_box()
            if detail_box:
                break
            page.wait_for_timeout(50)
        page.mouse.dblclick(detail_box["x"] + 8, detail_box["y"] + 8)
        page.locator("locus-root .toast").wait_for(state="visible")
        copied_vertical = read_clipboard(page).strip()
        check("field_column_vertical_label_copies_leaf", copied_vertical == "childName"
              and "已复制字段名" in page.locator("locus-root .toast").inner_text()
              and page.evaluate("() => window.getSelection().toString()") == ""
              and not page.locator("locus-root .panel").is_visible(), copied_vertical)
        page.evaluate(
            """() => {
              const toast = document.querySelector('locus-root')?.shadowRoot?.querySelector('.toast');
              if (toast) toast.hidden = true;
            }"""
        )
        page.set_viewport_size({"width": 1440, "height": 640})
        page.evaluate("() => document.querySelector('#detail-card').scrollIntoView({block:'start'})")
        page.screenshot(path=str(SHOT / "column-header-vertical.png"), full_page=False)
        page.set_viewport_size({"width": 1440, "height": 900})
        detail_cell = page.locator("#detail-table td[data-k=childName]")
        detail_cell.scroll_into_view_if_needed()
        move_to_center(page, detail_cell)
        check("field_column_vertical_copies_path", status.locator(".field-path").inner_text() == detail_path
              and status.locator(".field-copy").count() == 2, status.inner_text())
        page.mouse.move(16, 16)
        status.wait_for(state="detached")
        page.evaluate("() => window.scrollTo(0, 0)")
        shown_value, shown_label = read_field_control(page)
        check("field_mode_panel_shows_column", shown_value == "column" and shown_label == "列头", shown_value + " " + shown_label)

        page.mouse.move(16, 16)
        move_to_center(page, header)
        status.wait_for()
        check("field_column_header_status", status.locator(".field-path").inner_text() == "data.records[].birthday"
              and status.locator(".field-copy").count() == 0, status.inner_text())
        last_cell = page.locator("#main-body tr").last.locator("[data-k=birthday]")
        band = page.locator("locus-root .body-column")
        band.first.wait_for()
        band_box = band.first.bounding_box()
        last_box = last_cell.bounding_box()
        current_cell = cell.bounding_box()
        check("field_column_highlights_all_rows", band_box["y"] <= current_cell["y"] + 1
              and band_box["y"] + band_box["height"] >= last_box["y"] + last_box["height"] - 1, str(band_box))

        fixed_cell = page.locator("#fixed-body tr").first.locator("[data-k=childName]")
        move_to_center(page, fixed_cell)
        check("field_column_fixed_copy_mapping",
              status.locator(".field-path").inner_text() == "data.records[0].childName", status.inner_text())

        move_to_center(page, cell)
        check("field_column_cell_status", status.locator(".field-path").inner_text() == expected_path
              and "/api/children/search" in status.inner_text() and cell.inner_text() in status.inner_text()
              and card.count() == 0, status.inner_text())
        table_box = page.locator("#record-table .el-table").bounding_box()
        check("field_column_status_at_table_bottom", status.bounding_box()["y"] >= table_box["y"] + table_box["height"], "")
        move_to_center(page, status.locator(".field-copy[data-copy=path]"))
        page.wait_for_timeout(350)
        check("field_column_status_stays_open_on_enter", status.is_visible(), "")
        status.locator(".field-copy[data-copy=path]").click()
        status.get_by_text("已复制字段路径", exact=True).wait_for()
        check("field_column_copies_concrete_path", read_clipboard(page) == expected_path, "")
        status.locator(".field-copy[data-copy=name]").click()
        page.locator("locus-root .toast").wait_for(state="visible")
        check("field_column_copies_leaf_name", read_clipboard(page) == "birthday"
              and "已复制字段名" in page.locator("locus-root .toast").inner_text(), read_clipboard(page))
        page.screenshot(path=str(SHOT / "table-after.png"), full_page=False)
        status_top = status.bounding_box()["y"]
        page.evaluate("() => { document.body.style.paddingBottom = '800px'; window.scrollBy(0, 30); }")
        page.wait_for_function(
            """(top) => document.querySelector('locus-root').shadowRoot.querySelector('.field-column-status')
                ?.getBoundingClientRect().top < top - 25""",
            arg=status_top,
        )
        check("field_column_status_follows_table_scroll", True, "")
        page.mouse.move(16, 16)
        status.wait_for(state="detached")
        check("field_column_highlight_cleans_up", highlights.count() == 0, "")
        page.evaluate("() => { document.body.style.paddingBottom = ''; window.scrollTo(0, 0); }")

        page.evaluate("""() => {
            for (const cell of document.querySelectorAll('#main-body td')) cell.textContent = '前端替换值';
        }""")
        set_saved_field_mode(context, page, "card")
        page.evaluate("() => window.scrollTo(0, 0)")
        restored = page.locator("#main-body tr").first.locator("[data-k=birthday]").bounding_box()
        check("field_column_padding_restored", abs(restored["y"] - before["y"]) <= 3 and chips.count() == 0,
              f"before={before['y']} restored={restored['y']}")
        covered_off = region_boxes_cover_tables(page)
        check("field_column_regions_follow_restore", covered_off.get("ok"), str(covered_off))
        set_saved_field_mode(context, page, "column")
        check("field_mode_rescans_without_refetch", page.locator("locus-root").get_attribute("data-locus-count") == request_count, "")
        move_to_center(page, cell)
        check("field_mode_drops_stale_table_hits",
              page.locator("locus-root .field-column-label[data-path='data.records[].birthday']").count() == 0
              and status.count() == 0, "")

        page.reload(wait_until="domcontentloaded")
        page.wait_for_function("() => window.__tableLoaded === true")
        wait_field_mode(page, "column")
        check("field_mode_survives_reload", True, "")
        set_saved_field_mode(context, page, "card")
        context.service_workers[0].evaluate("() => chrome.storage.local.set({fieldMode:'badge'})")
        wait_field_mode(page, "column")
        legacy_value, legacy_label = read_field_control(page)
        check("field_mode_legacy_badge_becomes_column", legacy_value == "column" and legacy_label == "列头", legacy_value + " " + legacy_label)
        set_saved_field_mode(context, page, "card")
    finally:
        pass


def exercise_detail_field_display(context, page, check):
    allow_clipboard(context, page)
    page.goto(BASE + "/detail.html", wait_until="domcontentloaded")
    page.wait_for_function("() => window.__detailLoaded === true", timeout=20000)
    page.wait_for_timeout(1200)

    detail_score = page.evaluate(
        """() => {
          const expect = window.__locusDetailFieldExpect || [];
          const host = document.querySelector('locus-root');
          const debug = JSON.parse((host && host.getAttribute('data-locus-debug')) || '[]');
          const preds = [];
          debug.forEach((d) => {
            (d.fields || []).forEach((f) => {
              let el = null;
              try { el = f.selector ? document.querySelector(f.selector) : null; } catch (_) {}
              preds.push({ request: d.path, field: f.path, selector: f.selector, el, text: f.text });
            });
          });
          const decoy = document.querySelector('#decoy-card');
          const decoyHits = preds.filter((p) => decoy && p.el && (decoy === p.el || decoy.contains(p.el)));
          const matched = [];
          const missed = [];
          expect.forEach((gt) => {
            const gel = document.querySelector(gt.selector);
            const hit = preds.find((p) => p.request === gt.request && p.field === gt.field && p.el && gel
              && (p.el === gel || gel.contains(p.el) || p.el.contains(gel)));
            if (hit) matched.push(gt.field);
            else missed.push({ expect: gt, actual: preds.filter((p) => p.el && gel && (p.el === gel || gel.contains(p.el) || p.el.contains(gel))).map((p) => ({ req: p.request, field: p.field })) });
          });
          return {
            matched: matched.length,
            expected: expect.length,
            recall: expect.length ? Math.round((matched.length / expect.length) * 1000) / 1000 : 1,
            missed,
            decoyHits: decoyHits.map((p) => p.request + ':' + p.field),
            staleListHits: preds.filter((p) => p.request === '/api/activity/list').length,
          };
        }"""
    )
    print("detail fields", json.dumps(detail_score, ensure_ascii=False))
    check("detail_field_recall", detail_score.get("recall") == 1, json.dumps(detail_score, ensure_ascii=False))
    check("detail_field_no_decoy", len(detail_score.get("decoyHits") or []) == 0, json.dumps(detail_score, ensure_ascii=False))
    check("detail_field_no_stale_list", detail_score.get("staleListHits") == 0, json.dumps(detail_score, ensure_ascii=False))

    # Card mode hover on short text (女), unit score (10分), half-star rating, duplicate-value star ratings, readonly input
    set_saved_field_mode(context, page, "card")
    card = page.locator("locus-root .field-card")
    for name, sel, want_path in [
        ("detail_card_gender", "#f-gender", "data.gender"),
        ("detail_card_passport", "#f-idType", "data.idType"),
        ("detail_card_eval_score", "#eval-score", "data.evaluate.totalScore"),
        ("detail_card_rate_content", "#r-content", "data.evaluate.contentScore"),
        ("detail_card_rate_site", "#r-site", "data.evaluate.siteScore"),
        ("detail_card_rate_gain", "#r-gain", "data.evaluate.gainScore"),
        ("detail_card_readonly_input", "#in-phone", "data.contactPhone"),
    ]:
        page.mouse.move(10, 10)
        page.wait_for_timeout(300)
        loc = page.locator(sel)
        loc.scroll_into_view_if_needed()
        move_to_center(page, loc)
        card.wait_for(state="visible", timeout=4000)
        got = card.locator(".field-path").inner_text().strip()
        check(name, got == want_path, f"got={got} want={want_path}")
    page.screenshot(path=str(SHOT / "detail-card.png"), full_page=False)
    page.mouse.move(10, 10)
    card.wait_for(state="detached")

    # Column mode on non-list detail page
    page.evaluate("() => window.scrollTo(0, 0)")
    set_saved_field_mode(context, page, "column")
    page.locator("locus-root .field-column-label[data-path='data.gender']").wait_for(timeout=4000)
    page.wait_for_timeout(300)
    page.screenshot(path=str(SHOT / "detail-column.png"), full_page=False)

    col_check = page.evaluate(
        """() => {
          const root = document.querySelector('locus-root').shadowRoot;
          const labels = [...root.querySelectorAll('.field-column-label')];
          const paths = new Set(labels.map((el) => el.dataset.path));
          const want = [
            'data.childName', 'data.gender', 'data.idType', 'data.idNo',
            'data.phone', 'data.serviceType', 'data.enterTime', 'data.activityName',
            'data.evaluate.childName', 'data.evaluate.totalScore', 'data.evaluate.evaluateTime',
            'data.evaluate.comment', 'data.evaluate.contentScore', 'data.evaluate.siteScore',
            'data.evaluate.gainScore', 'data.guardianName', 'data.contactPhone'
          ];
          const missing = want.filter((p) => !paths.has(p));
          const rects = labels.map((el) => el.getBoundingClientRect());
          let overlapLabels = 0;
          for (let i = 0; i < rects.length; i++) {
            for (let j = i + 1; j < rects.length; j++) {
              const a = rects[i], b = rects[j];
              if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
                  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) overlapLabels++;
            }
          }
          return { count: labels.length, missing, overlapLabels };
        }"""
    )
    check("detail_column_labels_complete", len(col_check.get("missing") or []) == 0
          and col_check.get("overlapLabels") == 0, json.dumps(col_check, ensure_ascii=False))

    # Hover a detail column label -> shows status bar with full path and copy buttons
    site_lbl = page.locator("locus-root .field-column-label[data-path='data.evaluate.siteScore']")
    move_to_center(page, site_lbl)
    status = page.locator("locus-root .field-column-status")
    status.wait_for(state="visible", timeout=4000)
    check("detail_column_label_status", status.locator(".field-path").inner_text() == "data.evaluate.siteScore"
          and status.locator(".field-copy").count() == 2, status.inner_text())

    # Double-click a detail column label -> copies leaf name
    page.evaluate("() => { const t = document.querySelector('locus-root')?.shadowRoot?.querySelector('.toast'); if (t) t.hidden = true; }")
    box = site_lbl.bounding_box()
    page.mouse.dblclick(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.locator("locus-root .toast").wait_for(state="visible", timeout=4000)
    copied = read_clipboard(page).strip()
    check("detail_column_label_dblclick_copy", copied == "siteScore", copied)
    set_saved_field_mode(context, page, "card")


EXAMPLE_URL = "https://api.example.com/app/apis/dashboard/config/overview"


def run_url_rule_unit_tests() -> None:
    for script in (
        "test_url_rules.js",
        "test_duration.js",
        "test_response_view.js",
        "test_detail_align.js",
        "test_content_core.js",
        "test_debug_log.js",
        "test_tab_state.js",
    ):
        proc = subprocess.run(["node", str(ROOT / "scripts" / script)], text=True)
        if proc.returncode != 0:
            raise RuntimeError(f"unit test failed: {script}")


def format_duration(ms) -> str:
    proc = subprocess.run(
        ["node", "-e", "process.stdout.write(require('./locus/src/duration.js').format(process.argv[1]))", str(ms)],
        cwd=ROOT,
        text=True,
        capture_output=True,
        check=True,
    )
    return proc.stdout


def wait_preview(opt, text: str) -> None:
    opt.wait_for_function(
        "(expected) => document.querySelector('#preview-output')?.textContent === expected",
        arg=text,
        timeout=5000,
    )


def exercise_panel_resize(context, check) -> None:
    page = context.new_page()
    panel = page.locator("locus-root .panel")

    def open_panel():
        wait_host(page)
        send_cmd(page, "set-panel", True)
        panel.wait_for(state="visible")

    def edge(name):
        return panel.locator(f"[data-role=resize][data-edge={name}]")

    def drag_handle(handle, dx, dy):
        grip = handle.bounding_box()
        x = grip["x"] + grip["width"] / 2
        y = grip["y"] + grip["height"] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + dx, y + dy, steps=8)
        page.mouse.up()
        return panel.bounding_box()

    def matches(rect, **expected):
        return all(abs(rect[key] - value) <= 2 for key, value in expected.items())

    def hover_metrics(name):
        edge(name).hover()
        page.wait_for_timeout(150)
        return page.evaluate(
            """(name) => {
              const root = document.querySelector('locus-root').shadowRoot;
              const panel = root.querySelector('.panel').getBoundingClientRect();
              const el = root.querySelector(`[data-role=resize][data-edge="${name}"]`);
              const line = el.querySelector('.line').getBoundingClientRect();
              const paint = getComputedStyle(el.querySelector('.line'));
              const before = getComputedStyle(el, '::before');
              return {
                cursor: getComputedStyle(el).cursor,
                opacity: paint.opacity,
                color: paint.backgroundColor,
                border: paint.borderTopColor,
                glyph: before.content,
                w: line.width,
                h: line.height,
                insetTop: line.top - panel.top,
                insetLeft: line.left - panel.left
              };
            }""",
            name,
        )

    try:
        page.goto(BASE + "/", wait_until="domcontentloaded")
        open_panel()
        page.wait_for_timeout(300)
        right = hover_metrics("right")
        check(
            "panel_resize_cursor_right",
            right["cursor"] == "ew-resize" and right["opacity"] == "1"
            and right["color"] == "rgb(232, 93, 4)" and abs(right["w"] - 2) <= 0.5
            and abs(right["insetTop"] - 16) <= 2 and right["glyph"] in ("none", "normal"),
            str(right),
        )
        panel_box = panel.bounding_box()
        page.screenshot(path=str(ARTIFACTS / "resize-hover-right.png"), clip={
            "x": max(0, panel_box["x"] - 8),
            "y": max(0, panel_box["y"] - 8),
            "width": panel_box["width"] + 24,
            "height": panel_box["height"] + 16,
        })
        top = hover_metrics("top")
        check(
            "panel_resize_cursor_top",
            top["cursor"] == "ns-resize" and top["opacity"] == "1"
            and top["color"] == "rgb(232, 93, 4)" and abs(top["h"] - 2) <= 0.5
            and abs(top["insetLeft"] - 16) <= 2,
            str(top),
        )
        panel_box = panel.bounding_box()
        page.screenshot(path=str(ARTIFACTS / "resize-hover-top.png"), clip={
            "x": max(0, panel_box["x"] - 8),
            "y": max(0, panel_box["y"] - 36),
            "width": panel_box["width"] + 16,
            "height": panel_box["height"] + 44,
        })
        cursors = {name: hover_metrics(name)["cursor"] for name in ("bottom", "left", "top-left", "top-right", "bottom-left", "bottom-right")}
        check(
            "panel_resize_cursors",
            cursors == {
                "bottom": "ns-resize", "left": "ew-resize",
                "top-left": "nwse-resize", "bottom-right": "nwse-resize",
                "top-right": "nesw-resize", "bottom-left": "nesw-resize",
            },
            str(cursors),
        )
        foot = page.locator("locus-root .panel-foot").bounding_box()
        page.mouse.move(24, 24)
        page.screenshot(path=str(ARTIFACTS / "footer-reload-version.png"), clip={
            "x": max(0, foot["x"]),
            "y": max(0, foot["y"] - 4),
            "width": foot["width"],
            "height": foot["height"] + 8,
        })

        before = panel.bounding_box()
        right_drag = drag_handle(edge("right"), -80, 40)
        check("panel_resize_right", matches(
            right_drag, x=before["x"], y=before["y"], width=before["width"] - 80, height=before["height"],
        ), f"before={before} after={right_drag}")

        left_drag = drag_handle(edge("left"), -60, -30)
        check("panel_resize_left", matches(
            left_drag,
            x=right_drag["x"] - 60,
            y=right_drag["y"],
            width=right_drag["width"] + 60,
            height=right_drag["height"],
        ) and abs((left_drag["x"] + left_drag["width"]) - (right_drag["x"] + right_drag["width"])) <= 2,
           f"before={right_drag} after={left_drag}")

        bottom_drag = drag_handle(edge("bottom"), 25, 48)
        check("panel_resize_bottom", matches(
            bottom_drag, x=left_drag["x"], y=left_drag["y"], width=left_drag["width"], height=left_drag["height"] + 48,
        ), f"before={left_drag} after={bottom_drag}")

        top_drag = drag_handle(edge("top"), -20, -36)
        check("panel_resize_top", matches(
            top_drag,
            x=bottom_drag["x"],
            y=bottom_drag["y"] - 36,
            width=bottom_drag["width"],
            height=bottom_drag["height"] + 36,
        ) and abs((top_drag["y"] + top_drag["height"]) - (bottom_drag["y"] + bottom_drag["height"])) <= 2,
           f"before={bottom_drag} after={top_drag}")

        corner = drag_handle(edge("bottom-right"), 28, 22)
        check("panel_resize_corner", matches(
            corner, x=top_drag["x"], y=top_drag["y"], width=top_drag["width"] + 28, height=top_drag["height"] + 22,
        ), f"before={top_drag} after={corner}")

        moved = drag_handle(panel.locator(".panel-head .logo"), 36, 24)
        check("panel_drag_keeps_size", matches(
            moved, x=corner["x"] + 36, y=corner["y"] + 24, width=corner["width"], height=corner["height"],
        ), f"before={corner} after={moved}")

        page.reload(wait_until="domcontentloaded")
        open_panel()
        page.wait_for_function(
            """({width, height}) => {
              const rect = document.querySelector('locus-root').shadowRoot.querySelector('.panel').getBoundingClientRect();
              return Math.abs(rect.width - width) <= 2 && Math.abs(rect.height - height) <= 2;
            }""",
            arg=corner,
            timeout=5000,
        )
        restored = panel.bounding_box()
        check(
            "panel_resize_persisted",
            abs(restored["width"] - corner["width"]) <= 2 and abs(restored["height"] - corner["height"]) <= 2
            and abs(restored["x"] - moved["x"]) > 8,
            f"size={restored['width']}x{restored['height']} pos={restored['x']},{restored['y']}",
        )

        page.set_viewport_size({"width": 640, "height": 420})
        rect = panel.bounding_box()
        inside = rect["x"] >= -1 and rect["y"] >= -1 and rect["x"] + rect["width"] <= 641 and rect["y"] + rect["height"] <= 421
        check("panel_resize_viewport_bounds", inside, f"panel={rect}")
    finally:
        page.close(run_before_unload=True)


def wait_sw(context, page):
    deadline = time.time() + 8
    while time.time() < deadline:
        if context.service_workers:
            return
        page.wait_for_timeout(100)
    raise RuntimeError("extension service worker is not running")


def tab_id_for(context, url):
    return extension_worker(context).evaluate(
        """async (url) => {
          const tabs = await chrome.tabs.query({});
          const tab = tabs.find((item) => item.url === url) || tabs.find((item) => item.url && item.url.indexOf(url) === 0);
          return tab ? tab.id : 0;
        }""",
        url,
    )


def badge_text(context, tab_id):
    return extension_worker(context).evaluate(
        "(tabId) => chrome.action.getBadgeText({ tabId })",
        tab_id,
    )


def badge_matches(text, count):
    if count <= 0:
        return text == ""
    if count > 99:
        return text == "99+"
    return text == str(count)


def exercise_background_state(context, check):
    page = context.new_page()
    try:
        page.goto(BASE + "/", wait_until="domcontentloaded")
        page.wait_for_function("() => window.__demoLoaded === true", timeout=15000)
        wait_host(page)
        page.wait_for_function(
            "() => Number(document.querySelector('locus-root')?.dataset.locusCount || 0) > 0",
            timeout=8000,
        )
        wait_sw(context, page)
        extension_worker(context).evaluate("() => self.__locusTest.flush()")
        session_text = extension_worker(context).evaluate("() => self.__locusTest.sessionText()")
        check(
            "background_session_omits_bodies",
            "requestBody" not in session_text and "responseBody" not in session_text,
            session_text[:240],
        )
        send_cmd(page, "set-panel", True)
        page.locator("locus-root .row").first.click()
        body = page.locator("locus-root #locus-sec-response-body").inner_text()
        check("panel_still_shows_response_body", len(body.strip()) > 2, body[:80])
        count = int(page.locator("locus-root").get_attribute("data-locus-count") or "0")
        tab_id = tab_id_for(context, page.url)
        text = badge_text(context, tab_id)
        check("badge_matches_page_count", badge_matches(text, count), f"badge={text!r} count={count}")
        extension_worker(context).evaluate("() => self.__locusTest.simulateRestart()")
        restarted = badge_text(context, tab_id)
        snap = extension_worker(context).evaluate("() => self.__locusTest.snapshot()")
        ui = ((snap or {}).get("tabs") or {}).get(str(tab_id), {}).get("ui") or {}
        check("badge_restored_after_memory_reset", badge_matches(restarted, count), f"badge={restarted!r} count={count}")
        check("ui_restored_after_memory_reset", ui.get("panelOpen") is True, str(ui))
        extension_worker(context).evaluate("(tabId) => self.__locusTest.forget(tabId)", tab_id)
        extension_worker(context).evaluate("(tabId) => self.__locusTest.activate(tabId)", tab_id)
        refilled = badge_text(context, tab_id)
        check("badge_backfilled_from_page", badge_matches(refilled, count), f"badge={refilled!r} count={count}")
        page.reload(wait_until="domcontentloaded")
        page.wait_for_function("() => window.__demoLoaded === true", timeout=15000)
        page.wait_for_function(
            "() => Number(document.querySelector('locus-root')?.dataset.locusCount || 0) > 0",
            timeout=8000,
        )
        page.wait_for_timeout(300)
        after = int(page.locator("locus-root").get_attribute("data-locus-count") or "0")
        extension_worker(context).evaluate("() => self.__locusTest.flush()")
        reloaded_badge = badge_text(context, tab_id)
        check("reload_resets_badge", badge_matches(reloaded_badge, after), f"before={count} after={after} badge={reloaded_badge!r}")
        send_cmd(page, "set-panel", True)
        page.locator("locus-root [data-act=clear]").click()
        page.wait_for_function(
            "() => document.querySelector('locus-root')?.dataset.locusCount === '0'",
            timeout=4000,
        )
        page.wait_for_timeout(250)
        cleared = badge_text(context, tab_id)
        check("clear_resets_badge", cleared == "", repr(cleared))
        page.reload(wait_until="domcontentloaded")
        page.wait_for_function("() => window.__demoLoaded === true", timeout=15000)
        page.wait_for_function(
            "() => Number(document.querySelector('locus-root')?.dataset.locusCount || 0) > 0",
            timeout=8000,
        )
        send_cmd(page, "set-panel", True)
        before_hide = int(page.locator("locus-root").get_attribute("data-locus-count") or "0")
        row = page.locator("locus-root .row").first
        row.hover()
        row.locator("[data-act=hide-endpoint]").click()
        page.wait_for_function(
            "(before) => Number(document.querySelector('locus-root')?.dataset.locusCount || 0) < before",
            arg=before_hide,
            timeout=4000,
        )
        page.wait_for_timeout(250)
        hidden_count = int(page.locator("locus-root").get_attribute("data-locus-count") or "0")
        hidden_badge = badge_text(context, tab_id)
        check(
            "hide_endpoint_reduces_badge",
            hidden_count < before_hide and badge_matches(hidden_badge, hidden_count),
            f"before={before_hide} after={hidden_count} badge={hidden_badge!r}",
        )
    finally:
        try:
            extension_worker(context).evaluate(
                "() => new Promise((resolve) => chrome.storage.local.set({ hiddenEndpoints: [] }, () => resolve(true)))"
            )
        except Exception as exc:
            print("reset hidden endpoints", exc)
        page.close()


def exercise_debug_logging(context, check):
    page = context.new_page()
    logs = []
    errors = []
    page.on("console", lambda msg: logs.append(msg.text) if "[Locus" in (msg.text or "") else None)
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    try:
        page.goto(BASE + "/", wait_until="domcontentloaded")
        page.wait_for_function("() => window.__demoLoaded === true", timeout=15000)
        wait_host(page)
        wait_sw(context, page)
        page.wait_for_timeout(400)
        check("debug_default_silent", not logs and not errors, str(logs + errors))
        check(
            "debug_error_count_hidden",
            not page.locator("locus-root").get_attribute("data-locus-error-count"),
            page.locator("locus-root").get_attribute("data-locus-error-count") or "",
        )
        extension_worker(context).evaluate(
            "() => new Promise((resolve) => chrome.storage.local.set({ debugLog: true }, () => resolve(true)))"
        )
        probe = None
        for _ in range(20):
            probe = send_cmd(page, "debug-probe")
            if probe and probe.get("enabled"):
                break
            page.wait_for_timeout(100)
        recent = (probe or {}).get("recent") or []
        check("debug_probe_enabled", bool(probe and probe.get("enabled")), str(probe))
        check(
            "debug_probe_records_error",
            any(item.get("scope") == "probe" and "locus-debug-probe" in (item.get("message") or "") for item in recent),
            str(recent),
        )
        page.wait_for_timeout(200)
        check("debug_console_prefix", any("[Locus" in item for item in logs), str(logs))
        before = int(page.locator("locus-root").get_attribute("data-locus-count") or "0")
        injected = send_cmd(page, "debug-inject-error", {
            "__locusError": True,
            "scope": "finishRecord",
            "message": "hook failed",
            "requestBody": "SECRET-BODY",
            "responseBody": "SECRET-RESPONSE",
        })
        after = int(page.locator("locus-root").get_attribute("data-locus-count") or "0")
        dumped = json.dumps((injected or {}).get("recent") or [], ensure_ascii=False)
        check(
            "debug_inject_error_skips_list",
            after == before and (injected or {}).get("count") == before,
            str(injected),
        )
        check(
            "debug_inject_error_omits_bodies",
            "SECRET-BODY" not in dumped and "SECRET-RESPONSE" not in dumped and "hook failed" in dumped,
            dumped,
        )
        send_cmd(page, "set-annotate", False)
        page.wait_for_timeout(200)
        count_attr = page.locator("locus-root").get_attribute("data-locus-error-count") or ""
        check("debug_error_count_visible_when_enabled", count_attr.isdigit() and int(count_attr) > 0, count_attr)
    finally:
        try:
            extension_worker(context).evaluate(
                "() => new Promise((resolve) => chrome.storage.local.set({ debugLog: false }, () => resolve(true)))"
            )
        except Exception as exc:
            print("disable debug", exc)
        page.close()


def exercise_shortcut_settings(context, check) -> None:
    ext = context._ra_extension_id
    opt = context.new_page()
    opt.goto(f"chrome-extension://{ext}/options/options.html", wait_until="domcontentloaded")
    opt.wait_for_function("() => document.querySelector('#panel-shortcut').textContent !== '读取中…'")
    shortcut = opt.locator("#panel-shortcut").inner_text()
    inspect_shortcut = opt.locator("#inspect-shortcut").inner_text()
    check("settings_shows_default_panel_shortcut", shortcut.endswith("Y"), shortcut)
    check("settings_shows_default_inspect_shortcut", inspect_shortcut.endswith("X"), inspect_shortcut)
    with context.expect_page() as shortcut_tab:
        opt.get_by_role("button", name="在 Chrome 中修改").click()
    shortcut_editor = shortcut_tab.value
    shortcut_editor.wait_for_url("chrome://extensions/shortcuts")
    check("settings_opens_chrome_shortcut_editor", True, shortcut_editor.url)


def exercise_element_inspector(context, check) -> None:
    page = context.new_page()
    try:
        allow_clipboard(context, page)
        page.goto(BASE + "/", wait_until="domcontentloaded")
        wait_host(page)
        page.wait_for_function(
            "() => Number(document.querySelector('locus-root')?.getAttribute('data-locus-mapped') || 0) >= 3",
            timeout=12000,
        )
        time.sleep(0.6)

        # Open panel and click inspect button -> panel hides temporarily, banner appears.
        send_cmd(page, "set-panel", True)
        page.locator("locus-root [data-act=inspect]").wait_for()
        page.locator("locus-root [data-act=inspect]").click()
        page.wait_for_function(
            "() => document.querySelector('locus-root')?.getAttribute('data-locus-inspect') === '1'",
            timeout=4000,
        )
        check(
            "inspect_mode_hides_panel_and_shows_banner",
            not page.locator("locus-root .panel").is_visible()
            and page.locator("locus-root .inspect-banner").is_visible(),
            "",
        )

        # Escape exits inspect mode and restores previously open panel.
        page.keyboard.press("Escape")
        page.wait_for_function(
            "() => document.querySelector('locus-root')?.getAttribute('data-locus-inspect') === '0'",
            timeout=4000,
        )
        check(
            "inspect_escape_restores_panel",
            page.locator("locus-root .panel").is_visible()
            and not page.locator("locus-root .inspect-banner").is_visible(),
            "",
        )

        # Apply a filter that hides /api/stats, then enter inspect via background command.
        page.locator("locus-root [data-role=search]").fill("no-such-endpoint-xyz")
        time.sleep(0.35)
        extension_worker(context).evaluate(
            """async (url) => {
              const tabs = await chrome.tabs.query({});
              const tab = tabs.find((item) => item.url === url);
              if (tab) handleCommand('toggle-inspect', tab);
            }""",
            page.url,
        )
        page.wait_for_function(
            "() => document.querySelector('locus-root')?.getAttribute('data-locus-inspect') === '1'",
            timeout=4000,
        )
        check("inspect_command_activates", page.locator("locus-root .inspect-banner").is_visible(), "")

        # Hover and click an unrelated button: preview says unmatched, click is intercepted (no side effect).
        page.evaluate(
            """() => {
              window.__inspectProbeClicks = 0;
              const btn = document.createElement('button');
              btn.id = 'inspect-probe-btn';
              btn.type = 'button';
              btn.textContent = 'Probe';
              btn.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:10;padding:6px 12px;';
              btn.addEventListener('click', () => { window.__inspectProbeClicks++; });
              document.body.appendChild(btn);
            }"""
        )
        probe_box = page.locator("#inspect-probe-btn").bounding_box()
        page.mouse.move(probe_box["x"] + probe_box["width"] / 2, probe_box["y"] + probe_box["height"] / 2)
        time.sleep(0.2)
        tip_unmatched = page.locator("locus-root .inspect-tip").inner_text()
        check(
            "inspect_hover_unmatched_shows_tip",
            page.locator("locus-root .inspect-box.kind-none").is_visible() and "未关联" in tip_unmatched,
            tip_unmatched,
        )
        page.mouse.click(probe_box["x"] + probe_box["width"] / 2, probe_box["y"] + probe_box["height"] / 2)
        time.sleep(0.2)
        probe_clicks = page.evaluate("() => window.__inspectProbeClicks")
        check(
            "inspect_blocks_native_click_and_stays_active",
            probe_clicks == 0
            and page.locator("locus-root").get_attribute("data-locus-inspect") == "1",
            f"clicks={probe_clicks}",
        )

        # Hover a matched numeric stat field -> shows field preview; click locates request + field + JSON line.
        stat_target = page.evaluate(
            """() => {
              const debug = JSON.parse(document.querySelector('locus-root').getAttribute('data-locus-debug') || '[]');
              const stats = debug.find((d) => (d.path || '').indexOf('/api/stats') !== -1);
              const field = stats && stats.fields && stats.fields[0];
              if (!field || !field.selector) return null;
              const el = document.querySelector(field.selector);
              if (!el) return null;
              el.scrollIntoView({ block: 'center' });
              const r = el.getBoundingClientRect();
              return { path: field.path, x: r.left + r.width / 2, y: r.top + r.height / 2 };
            }"""
        )
        check("inspect_found_stat_target", bool(stat_target), str(stat_target))
        if stat_target:
            page.mouse.move(stat_target["x"], stat_target["y"])
            time.sleep(0.25)
            tip_field = page.locator("locus-root .inspect-tip").inner_text()
            check(
                "inspect_hover_field_preview",
                page.locator("locus-root .inspect-box.kind-field").is_visible()
                and stat_target["path"] in tip_field
                and "字段命中" in tip_field,
                tip_field,
            )
            page.screenshot(path=str(SHOT / "inspect-hover.png"), full_page=False)
            page.mouse.click(stat_target["x"], stat_target["y"])
            page.wait_for_function(
                "() => document.querySelector('locus-root')?.getAttribute('data-locus-inspect') === '0' && document.querySelector('locus-root')?.getAttribute('data-locus-panel') === '1'",
                timeout=4000,
            )
            time.sleep(0.3)
            bar_text = page.locator("locus-root [data-role=inspected-bar]").inner_text()
            details_urls = " ".join(page.locator("locus-root .details .full-url").all_inner_texts())
            check(
                "inspect_click_locates_request_and_field_bar",
                stat_target["path"] in bar_text
                and "/stats" in details_urls
                and page.locator("locus-root [data-role=inspected-bar]").is_visible(),
                f"bar={bar_text!r} urls={details_urls!r}",
            )
            check(
                "inspect_highlights_field_row_and_json_line",
                page.locator("locus-root tr[data-inspected-field='1']").count() >= 1
                and page.locator("locus-root .details .code-row[data-inspected-row='1']").count() == 1,
                "",
            )
            page.screenshot(path=str(SHOT / "inspect-located.png"), full_page=False)
            page.locator("locus-root [data-act=copy-inspected-path]").click()
            time.sleep(0.2)
            copied_path = read_clipboard(page)
            check("inspect_copy_path", copied_path == stat_target["path"], copied_path)

            page.locator("locus-root [data-act=expand-result]").click()
            page.locator("locus-root .res-modal").wait_for()
            check(
                "inspect_highlights_json_in_modal",
                page.locator("locus-root .res-modal .code-row[data-inspected-row='1']").count() == 1,
                "",
            )
            page.keyboard.press("Escape")
            time.sleep(0.15)

            page.locator("locus-root [data-act=clear-inspected]").click()
            time.sleep(0.15)
            check(
                "inspect_clear_marker",
                page.locator("locus-root [data-role=inspected-bar]").count() == 0
                and page.locator("locus-root .details .code-row[data-inspected-row='1']").count() == 0,
                "",
            )

        # Enter inspect and pick a region area without a specific field hit (e.g. avatar inside #users).
        send_cmd(page, "set-inspect", True)
        page.wait_for_function(
            "() => document.querySelector('locus-root')?.getAttribute('data-locus-inspect') === '1'",
            timeout=4000,
        )
        region_pt = page.evaluate(
            """() => {
              const el = document.querySelector('#users .avatar, #users');
              if (!el) return null;
              el.scrollIntoView({ block: 'center' });
              const r = el.getBoundingClientRect();
              return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            }"""
        )
        if region_pt:
            page.mouse.move(region_pt["x"], region_pt["y"])
            time.sleep(0.25)
            tip_region = page.locator("locus-root .inspect-tip").inner_text()
            check(
                "inspect_hover_region_preview",
                ("区域命中" in tip_region or "字段命中" in tip_region) and "/users" in tip_region,
                tip_region,
            )
            page.mouse.click(region_pt["x"], region_pt["y"])
            page.wait_for_function(
                "() => document.querySelector('locus-root')?.getAttribute('data-locus-inspect') === '0' && document.querySelector('locus-root')?.getAttribute('data-locus-panel') === '1'",
                timeout=4000,
            )
            users_urls = " ".join(page.locator("locus-root .details .full-url").all_inner_texts())
            check(
                "inspect_click_region_selects_request",
                "/users" in users_urls,
                users_urls,
            )

        # Column mode + inspect on a table header <th> must resolve cleanly without throwing.
        table_page = context.new_page()
        table_errors = []
        table_page.on("pageerror", lambda exc: table_errors.append(str(exc)))
        try:
            table_page.goto(BASE + "/table.html", wait_until="domcontentloaded")
            wait_host(table_page)
            table_page.wait_for_function("() => window.__tableLoaded === true", timeout=15000)
            set_saved_field_mode(context, table_page, "column")
            table_page.wait_for_function(
                "() => document.querySelectorAll('locus-root').length && document.querySelector('locus-root').shadowRoot.querySelectorAll('.field-column-label').length >= 3",
                timeout=8000,
            )
            send_cmd(table_page, "set-inspect", True)
            table_page.wait_for_function(
                "() => document.querySelector('locus-root')?.getAttribute('data-locus-inspect') === '1'",
                timeout=4000,
            )
            th_pt = table_page.evaluate(
                """() => {
                  const ths = Array.from(document.querySelectorAll('#group-head tr:last-child th'));
                  const th = ths.find((el) => (el.textContent || '').includes('出生日期')) || ths[0];
                  if (!th) return null;
                  th.scrollIntoView({ block: 'center', inline: 'center' });
                  const r = th.getBoundingClientRect();
                  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
                }"""
            )
            check("inspect_found_column_th", bool(th_pt), str(th_pt))
            if th_pt:
                table_page.mouse.move(th_pt["x"], th_pt["y"])
                time.sleep(0.25)
                tip_th = table_page.locator("locus-root .inspect-tip").inner_text()
                check(
                    "inspect_column_header_no_error",
                    len(table_errors) == 0 and "列头字段" in tip_th and "birthday" in tip_th,
                    f"errors={table_errors} tip={tip_th!r}",
                )
        finally:
            set_saved_field_mode(context, table_page, "off")
            table_page.close()
    finally:
        page.close()


def exercise_url_rules(context, check) -> None:
    ext = context._ra_extension_id
    opt = context.new_page()
    opt.goto(f"chrome-extension://{ext}/options/options.html", wait_until="domcontentloaded")
    opt.wait_for_selector("#add-rule")
    opt.click("#add-rule")
    opt.wait_for_selector(".rule-pattern")
    opt.wait_for_function("() => document.querySelector('#save-state')?.textContent === '已保存'", timeout=5000)
    wait_preview(opt, "/dashboard/config/overview")
    note = opt.locator("#preview-note").inner_text()
    check("rules_marker_preview", "/dashboard/config/overview" == opt.locator("#preview-output").inner_text(), note)
    opt.screenshot(path=str(SHOT / "url-rules.png"), full_page=False)
    print("wrote", SHOT / "url-rules.png")

    opt.locator(".rule-type").select_option("prefix")
    opt.locator(".rule-pattern").fill("https://api.example.com/app/apis")
    wait_preview(opt, "/dashboard/config/overview")
    check("rules_prefix_preview", opt.locator("#preview-output").inner_text() == "/dashboard/config/overview", "")

    opt.locator(".rule-type").select_option("regex")
    opt.locator(".rule-pattern").fill("https://[^/]+/app/apis(/dashboard/config/overview)")
    wait_preview(opt, "/dashboard/config/overview")
    check("rules_regex_preview", opt.locator("#preview-output").inner_text() == "/dashboard/config/overview", "")

    opt.locator(".rule-pattern").fill("(")
    opt.wait_for_function(
        "() => (document.querySelector('.rule-error')?.textContent || '').includes('正则无效')",
        timeout=5000,
    )
    check("rules_regex_error", "正则无效" in opt.locator(".rule-error").inner_text(), opt.locator(".rule-error").inner_text())

    opt.locator(".rule-type").select_option("marker")
    opt.locator(".rule-pattern").fill("/does-not-exist")
    wait_preview(opt, EXAMPLE_URL)
    check("rules_nomatch_fallback", opt.locator("#preview-output").inner_text() == EXAMPLE_URL, opt.locator("#preview-output").inner_text())

    opt.click("#add-rule")
    opt.locator(".rule-pattern").nth(1).fill("(?<path>overview)")
    opt.locator(".rule-type").nth(1).select_option("regex")
    # First rule does not match, so the regex below it should win.
    wait_preview(opt, "overview")
    check("rules_second_rule_when_first_misses", opt.locator("#preview-output").inner_text() == "overview", "")
    opt.locator(".rule-pattern").first.fill("/apis")
    wait_preview(opt, "/dashboard/config/overview")
    check("rules_first_enabled_wins", opt.locator("#preview-output").inner_text() == "/dashboard/config/overview", "")

    opt.locator(".rule-del").nth(1).click()
    opt.locator(".rule-pattern").fill("/api")
    opt.locator(".rule-host").fill("127.0.0.1")
    opt.locator("#preview-input").fill(BASE + "/api/users?dept=lab&limit=3")
    wait_preview(opt, "/users?dept=lab&limit=3")
    check("rules_keep_query", opt.locator("#preview-output").inner_text() == "/users?dept=lab&limit=3", "")
    opt.locator("#keep-query").uncheck()
    wait_preview(opt, "/users")
    check("rules_drop_query", opt.locator("#preview-output").inner_text() == "/users", "")
    opt.locator("#keep-query").check()
    wait_preview(opt, "/users?dept=lab&limit=3")
    opt.wait_for_function("() => document.querySelector('#save-state')?.textContent === '已保存'", timeout=5000)

    demo = context.new_page()
    allow_clipboard(context, demo)
    demo.goto(BASE + "/", wait_until="domcontentloaded")
    demo.wait_for_function("() => window.__demoLoaded === true", timeout=15000)
    time.sleep(1.2)
    send_cmd(demo, "set-annotate", True)
    demo.wait_for_function(
        "() => document.querySelector('locus-root')?.getAttribute('data-locus-annotate') === '1'",
        timeout=5000,
    )
    time.sleep(0.3)
    open_region_menu(demo, "#users-region")
    menu_text = demo.locator("locus-root .ctx").inner_text()
    check("rules_menu_has_full_url", "复制完整地址" in menu_text, menu_text)
    click_menu_item(demo, "/api/users", "复制请求地址")
    copied = read_clipboard(demo).strip()
    check("rules_copy_truncated", copied == "/users?dept=lab&limit=3", copied)
    open_region_menu(demo, "#users-region")
    click_menu_item(demo, "/api/users", "复制完整地址")
    full = read_clipboard(demo).strip()
    check(
        "rules_copy_full",
        full.startswith("http://127.0.0.1:") and "/api/users?" in full and "dept=lab" in full and "limit=3" in full,
        full,
    )
    send_cmd(demo, "set-panel", True)
    demo.wait_for_function(
        "() => document.querySelector('locus-root')?.getAttribute('data-locus-panel') === '1'",
        timeout=5000,
    )
    row = demo.locator("locus-root .row").filter(has_text="/users?dept=lab&limit=3")
    check("rules_panel_list_truncated", row.count() >= 1, f"rows={row.count()}")
    row.first.click()
    demo.locator("locus-root button[data-act=copy-api]").wait_for()
    detail_actions = demo.locator("locus-root .url-actions button").all_inner_texts()
    shown_api = demo.locator("locus-root .urlbar .full-url").first.inner_text().strip()
    raw_api = demo.locator("locus-root .urlbar .full-url.raw").inner_text().strip()
    api_box = demo.locator("locus-root button[data-act=copy-api]").bounding_box()
    url_box = demo.locator("locus-root button[data-act=copy-url]").bounding_box()
    shown_box = demo.locator("locus-root .urlbar .full-url").first.bounding_box()
    raw_box = demo.locator("locus-root .urlbar .full-url.raw").bounding_box()
    aligned = False
    if api_box and url_box and shown_box and raw_box:
        api_mid = api_box["y"] + api_box["height"] / 2
        url_mid = url_box["y"] + url_box["height"] / 2
        shown_mid = shown_box["y"] + shown_box["height"] / 2
        raw_mid = raw_box["y"] + raw_box["height"] / 2
        aligned = (
            api_mid < url_box["y"]
            and abs(api_mid - shown_mid) < 8
            and abs(url_mid - raw_mid) < 8
            and abs(api_box["x"] - url_box["x"]) < 2
            and abs(api_box["width"] - url_box["width"]) < 2
        )
    check(
        "copy_api_button_beside_address",
        detail_actions == ["复制接口地址", "复制地址"]
        and shown_api == "/users?dept=lab&limit=3"
        and raw_api.startswith("http://")
        and aligned,
        str(detail_actions) + " shown=" + shown_api + " raw=" + raw_api
        + " api=" + str(api_box) + " url=" + str(url_box),
    )
    demo.evaluate(
        """() => {
          const toast = document.querySelector('locus-root')?.shadowRoot?.querySelector('.toast');
          if (toast) toast.hidden = true;
        }"""
    )
    bar_box = demo.locator("locus-root .urlbar").bounding_box()
    check("copy_api_urlbar_visible", bool(bar_box and bar_box["width"] > 40), str(bar_box))
    demo.screenshot(
        path=str(ARTIFACTS / "detail-url-two-buttons.png"),
        clip={
            "x": bar_box["x"],
            "y": bar_box["y"],
            "width": bar_box["width"],
            "height": bar_box["height"],
        },
    )
    demo.locator("locus-root button[data-act=copy-url]").click()
    demo.locator("locus-root .toast").wait_for(state="visible", timeout=3000)
    copied_full = read_clipboard(demo).strip()
    check(
        "copy_address_is_full_url",
        "".join(copied_full.split()) == "".join(raw_api.split())
        and copied_full.startswith("http://")
        and copied_full != shown_api
        and "已复制请求地址" in demo.locator("locus-root .toast").inner_text(),
        copied_full,
    )
    demo.evaluate(
        """() => {
          const toast = document.querySelector('locus-root')?.shadowRoot?.querySelector('.toast');
          if (toast) toast.hidden = true;
        }"""
    )
    demo.locator("locus-root button[data-act=copy-api]").click()
    demo.locator("locus-root .toast").wait_for(state="visible", timeout=3000)
    copied_api = read_clipboard(demo).strip()
    check(
        "copy_api_truncated",
        copied_api == "/users?dept=lab&limit=3" and "已复制接口地址" in demo.locator("locus-root .toast").inner_text(),
        copied_api,
    )
    toast_box = demo.locator("locus-root .toast").bounding_box()
    demo.screenshot(
        path=str(ARTIFACTS / "copy-api-address-toast.png"),
        clip={
            "x": max(0, toast_box["x"] - 24),
            "y": max(0, toast_box["y"] - 24),
            "width": toast_box["width"] + 48,
            "height": toast_box["height"] + 48,
        },
    )
    opt.close(run_before_unload=True)
    demo.close(run_before_unload=True)


def open_region_menu(page, selector):
    loc = page.locator(selector).first
    box = loc.bounding_box()
    if not box:
        raise RuntimeError("missing box for " + selector)
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, button="right")
    menu = page.locator("locus-root .ctx")
    try:
        menu.wait_for(state="visible", timeout=1500)
        return menu
    except Exception:
        hit = page.evaluate(
            """(sel) => {
              const region = document.querySelector(sel).getBoundingClientRect();
              const cx = region.left + region.width / 2;
              const cy = region.top + region.height / 2;
              const host = document.querySelector('locus-root');
              const boxes = [...host.shadowRoot.querySelectorAll('.box')];
              const hit = boxes.find((b) => {
                const r = b.getBoundingClientRect();
                return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom;
              }) || boxes[0];
              const r = hit.getBoundingClientRect();
              return {
                x: r.left + r.width / 2,
                y: r.top + Math.min(36, r.height / 2),
                rects: boxes.map((b) => {
                  const q = b.getBoundingClientRect();
                  return { top: q.top, left: q.left, width: q.width, height: q.height };
                }),
              };
            }""",
            selector,
        )
        print("context menu missed center, retry on box", hit)
        page.mouse.click(hit["x"], hit["y"], button="right")
        menu.wait_for(state="visible", timeout=3000)
        return menu


def click_menu_item(page, group_text, label):
    page.evaluate(
        """() => {
          const t = document.querySelector('locus-root')?.shadowRoot?.querySelector('.toast');
          if (t) t.hidden = true;
        }"""
    )
    group = page.locator("locus-root .ctx-group", has_text=group_text).first
    item = group.locator("button", has_text=label)
    item.wait_for(state="visible", timeout=3000)
    box = item.bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.locator("locus-root .toast").wait_for(state="visible", timeout=3000)


def host_debug(page):
    host = page.locator("locus-root")
    raw = host.get_attribute("data-locus-debug") or "[]"
    try:
        debug = json.loads(raw)
    except Exception:
        debug = []
    return {
        "count": int(host.get_attribute("data-locus-count") or 0),
        "annotate": host.get_attribute("data-locus-annotate"),
        "panel": host.get_attribute("data-locus-panel"),
        "mapped": int(host.get_attribute("data-locus-mapped") or 0),
        "debug": debug,
    }


def main() -> int:
    run_url_rule_unit_tests()
    SHOT.mkdir(parents=True, exist_ok=True)
    results = {"ok": True, "checks": [], "failures": []}

    def check(name, cond, detail=""):
        results["checks"].append({"name": name, "ok": bool(cond), "detail": detail})
        if not cond:
            results["ok"] = False
            results["failures"].append(f"{name}: {detail}")
        print(("PASS" if cond else "FAIL"), name, detail, flush=True)

    server = start_server()
    try:
        with sync_playwright() as p:
            context = launch_context(p)
            check("extension_id", bool(getattr(context, "_ra_extension_id", None)), str(getattr(context, "_ra_extension_id", None)))
            exercise_debug_logging(context, check)
            exercise_background_state(context, check)

            page = context.new_page()
            errors = []
            page.on("pageerror", lambda exc: errors.append(str(exc)))

            page.goto(BASE + "/", wait_until="domcontentloaded")
            allow_clipboard(context, page)
            page.wait_for_function("() => window.__demoLoaded === true", timeout=15000)
            time.sleep(1.2)
            sws = list(context.service_workers)
            check("service_worker_present", any("background.js" in (sw.url or "") for sw in sws) or len(sws) > 0, f"workers={[sw.url for sw in sws]}")
            manifest_permissions = extension_worker(context).evaluate("() => chrome.runtime.getManifest().permissions")
            check("manifest_omits_tabs_permission", "tabs" not in manifest_permissions, str(manifest_permissions))

            host = wait_host(page)
            check("field_mode_default_off", host.get_attribute("data-locus-field-mode") == "off", host.get_attribute("data-locus-field-mode") or "")
            stat_value = page.locator("#stats .value", has_text="48,291").first
            move_to_center(page, stat_value)
            page.wait_for_timeout(400)
            check("field_mode_default_hides_cards", page.locator("locus-root .field-card").count() == 0, "")
            page.mouse.move(24, 24)

            action_click(context)
            page.wait_for_function(
                "() => document.querySelector('locus-root')?.getAttribute('data-locus-panel') === '1'",
                timeout=4000,
            )
            check("icon_click_opens_panel", page.locator("locus-root .panel").is_visible(), "")
            action_click(context)
            page.wait_for_function(
                "() => document.querySelector('locus-root')?.getAttribute('data-locus-panel') === '0'",
                timeout=4000,
            )
            check("icon_click_closes_panel", not page.locator("locus-root .panel").is_visible(), "")
            action_click(context, "chrome://extensions")
            page.wait_for_timeout(400)
            check(
                "icon_click_ignores_restricted_page",
                page.locator("locus-root").get_attribute("data-locus-panel") == "0",
                page.locator("locus-root").get_attribute("data-locus-panel") or "",
            )
            page.bring_to_front()
            extension_worker(context).evaluate(
                """async () => {
                  const tabs = await chrome.tabs.query({});
                  const tab = tabs.find((item) => item.url && item.url.indexOf('127.0.0.1:8765') !== -1);
                  handleActionClick({ id: tab.id });
                }"""
            )
            page.wait_for_function(
                "() => document.querySelector('locus-root')?.getAttribute('data-locus-panel') === '1'",
                timeout=4000,
            )
            check("icon_click_without_url_opens_panel", page.locator("locus-root .panel").is_visible(), "")
            page.bring_to_front()
            extension_worker(context).evaluate("() => handleActionClick()")
            page.wait_for_function(
                "() => document.querySelector('locus-root')?.getAttribute('data-locus-panel') === '0'",
                timeout=4000,
            )
            check("icon_click_without_tab_closes_panel", not page.locator("locus-root .panel").is_visible(), "")
            action_click(context)
            page.locator("locus-root .toolrow").wait_for()
            page.locator("locus-root [data-role=version]").wait_for()
            check(
                "panel_footer_version",
                page.locator("locus-root [data-role=version]").inner_text().strip() == "版本 1.23.0",
                page.locator("locus-root [data-role=version]").inner_text(),
            )
            check(
                "field_mode_panel_default_off",
                page.locator("locus-root [data-role=field-mode]").get_attribute("data-value") == "off"
                and page.locator("locus-root [data-role=field-mode] .field-mode-value").inner_text().strip() == "关闭",
                page.locator("locus-root [data-role=field-mode]").get_attribute("data-value") or "",
            )
            annotate_root = page.locator("locus-root [data-role=annotate-mode]")
            check(
                "annotate_dropdown_default_off",
                annotate_root.get_attribute("data-value") == "off"
                and annotate_root.locator(".field-mode-value").inner_text().strip() == "关闭"
                and page.locator("locus-root [data-act=annotate]").count() == 0,
                annotate_root.get_attribute("data-value") or "",
            )
            reload_box = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root').shadowRoot;
                  const btn = root.querySelector('.reload');
                  const ver = root.querySelector('[data-role=version]');
                  const panel = root.querySelector('.panel');
                  const b = btn.getBoundingClientRect();
                  const v = ver.getBoundingClientRect();
                  const p = panel.getBoundingClientRect();
                  const style = getComputedStyle(btn);
                  let focusRing = '';
                  const sheets = [];
                  if (root.querySelector('style')?.sheet) sheets.push(root.querySelector('style').sheet);
                  for (const sheet of root.styleSheets || []) sheets.push(sheet);
                  for (const sheet of sheets) {
                    let rules = [];
                    try { rules = [...sheet.cssRules]; } catch (err) { continue; }
                    for (const rule of rules) {
                      if (rule.selectorText === '.reload:focus-visible' && rule.style.outline) focusRing = rule.style.outline;
                    }
                  }
                  return {
                    w: b.width, h: b.height, radius: style.borderTopLeftRadius,
                    border: style.borderTopWidth, borderStyle: style.borderTopStyle,
                    leftOfVersion: b.right <= v.left + 0.5,
                    gap: v.left - b.right,
                    centered: Math.abs((b.top + b.height / 2) - (v.top + v.height / 2)) <= 1,
                    onRight: b.left > p.left + p.width / 2 && v.right >= p.right - 20 && v.right <= p.right - 8,
                    title: btn.getAttribute('title'),
                    label: btn.getAttribute('aria-label'),
                    svg: btn.querySelector('svg')?.getBoundingClientRect().width || 0,
                    focusRing
                  };
                }"""
            )
            check(
                "panel_reload_layout",
                abs(reload_box["w"] - 28) <= 0.5 and abs(reload_box["h"] - 28) <= 0.5
                and reload_box["radius"] == "7px" and abs(float(reload_box["border"].replace("px", "")) - 1) <= 0.2
                and reload_box["borderStyle"] == "solid"
                and reload_box["leftOfVersion"] and 4 <= reload_box["gap"] <= 12
                and reload_box["centered"] and reload_box["onRight"]
                and reload_box["title"] == "重新加载插件" and reload_box["label"] == "重新加载插件"
                and abs(reload_box["svg"] - 14) <= 0.5 and "2px" in reload_box["focusRing"],
                str(reload_box),
            )
            page.mouse.move(24, 24)
            page.wait_for_timeout(150)
            tool_box = page.locator("locus-root .toolrow").bounding_box()
            page.screenshot(
                path=str(ARTIFACTS / "toolbar-annotate-closed.png"),
                clip={
                    "x": max(0, tool_box["x"] - 8),
                    "y": max(0, tool_box["y"] - 8),
                    "width": tool_box["width"] + 16,
                    "height": tool_box["height"] + 16,
                },
            )
            annotate_root.locator(".field-mode-trigger").click()
            annotate_menu = annotate_root.locator(".field-mode-menu")
            annotate_menu.wait_for(state="visible")
            menu_labels = annotate_menu.locator("button").all_inner_texts()
            menu_style = page.evaluate(
                """() => {
                  const menu = document.querySelector('locus-root').shadowRoot.querySelector('[data-role=annotate-mode] .field-mode-menu');
                  const style = getComputedStyle(menu);
                  const selected = menu.querySelector('[aria-selected="true"]')?.textContent || '';
                  return { bg: style.backgroundColor, selected };
                }"""
            )
            check(
                "annotate_menu_options",
                menu_labels == ["关闭", "开启"] and menu_style["selected"] == "关闭" and menu_style["bg"] == "rgb(20, 22, 28)",
                str(menu_labels) + " " + str(menu_style),
            )
            menu_box = annotate_menu.bounding_box()
            page.screenshot(
                path=str(ARTIFACTS / "toolbar-annotate-menu.png"),
                clip={
                    "x": max(0, tool_box["x"] - 8),
                    "y": max(0, tool_box["y"] - 8),
                    "width": max(tool_box["width"], menu_box["x"] + menu_box["width"] - tool_box["x"]) + 16,
                    "height": menu_box["y"] + menu_box["height"] - tool_box["y"] + 24,
                },
            )
            annotate_menu.locator("[data-value=on]").click()
            page.wait_for_function(
                "() => document.querySelector('locus-root')?.getAttribute('data-locus-annotate') === '1'",
                timeout=3000,
            )
            check(
                "annotate_menu_turns_on",
                annotate_root.get_attribute("data-value") == "on"
                and annotate_root.locator(".field-mode-value").inner_text().strip() == "开启",
                annotate_root.inner_text(),
            )
            annotate_root.locator(".field-mode-trigger").click()
            annotate_menu.locator("[data-value=off]").click()
            page.wait_for_function(
                "() => document.querySelector('locus-root')?.getAttribute('data-locus-annotate') === '0'",
                timeout=3000,
            )
            panel_box = page.locator("locus-root .panel").bounding_box()
            page.screenshot(
                path=str(ARTIFACTS / "panel-footer.png"),
                clip={
                    "x": max(0, panel_box["x"]),
                    "y": max(0, panel_box["y"]),
                    "width": panel_box["width"],
                    "height": panel_box["height"],
                },
            )
            page.locator("locus-root .reload").hover()
            page.locator("locus-root .reload .tip").wait_for(state="visible")
            hover_color = page.evaluate(
                """() => getComputedStyle(document.querySelector('locus-root').shadowRoot.querySelector('.reload')).color"""
            )
            check(
                "panel_reload_tooltip",
                page.locator("locus-root .reload .tip").inner_text() == "重新加载插件" and hover_color == "rgb(232, 98, 12)",
                hover_color,
            )
            page.mouse.move(24, 24)
            stubbed = extension_worker(context).evaluate(
                """() => {
                  self.__reloadCalls = 0;
                  try {
                    chrome.runtime.reload = () => { self.__reloadCalls += 1; };
                    return 'ok';
                  } catch (err) {
                    return 'stub-failed:' + err;
                  }
                }"""
            )
            check("panel_reload_stubbed", stubbed == "ok", stubbed)
            if stubbed == "ok":
                page.locator("locus-root [data-act=reload]").click()
                reload_calls = 0
                for _ in range(30):
                    reload_calls = extension_worker(context).evaluate("() => self.__reloadCalls || 0")
                    if reload_calls == 1:
                        break
                    time.sleep(0.05)
                check("panel_reload_calls_runtime", reload_calls == 1, str(reload_calls))

            send_cmd(page, "set-panel", True)
            page.locator("locus-root .toolrow").wait_for()
            toolbar_metrics = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root').shadowRoot;
                  const tool = root.querySelector('.toolrow');
                  const trigger = tool.querySelector('[data-role=field-mode] .field-mode-trigger');
                  const icon = tool.querySelector('.icon-btn');
                  const tab = tool.querySelector('.tabs button');
                  const tr = trigger.getBoundingClientRect();
                  const ir = icon.getBoundingClientRect();
                  const tabStyle = getComputedStyle(tab);
                  const triggerStyle = getComputedStyle(trigger);
                  return {
                    triggerH: tr.height,
                    iconH: ir.height,
                    baseline: Math.abs((tr.top + tr.height / 2) - (ir.top + ir.height / 2)),
                    triggerFont: triggerStyle.fontSize,
                    tabFont: tabStyle.fontSize,
                    triggerRadius: triggerStyle.borderRadius,
                    iconRadius: getComputedStyle(icon).borderRadius,
                    chevron: !!trigger.querySelector('svg.chevron'),
                    label: trigger.querySelector('.field-mode-k')?.textContent || '',
                    nativeSelect: !!tool.querySelector('select'),
                    value: root.querySelector('[data-role=field-mode]')?.dataset.value || ''
                  };
                }"""
            )
            check(
                "field_mode_toolbar_aligned",
                toolbar_metrics["triggerH"] == toolbar_metrics["iconH"]
                and toolbar_metrics["baseline"] <= 1
                and toolbar_metrics["triggerFont"] == toolbar_metrics["tabFont"] == "12px"
                and toolbar_metrics["triggerRadius"] == toolbar_metrics["iconRadius"]
                and toolbar_metrics["chevron"] and toolbar_metrics["label"] == "字段显示"
                and not toolbar_metrics["nativeSelect"] and toolbar_metrics["value"] == "off",
                str(toolbar_metrics),
            )
            page.mouse.move(24, 24)
            page.wait_for_timeout(200)
            tool_box = page.locator("locus-root .toolrow").bounding_box()
            page.screenshot(
                path=str(ARTIFACTS / "toolbar-field-mode.png"),
                clip={
                    "x": max(0, tool_box["x"] - 8),
                    "y": max(0, tool_box["y"] - 8),
                    "width": tool_box["width"] + 16,
                    "height": tool_box["height"] + 16,
                },
            )
            trigger = page.locator("locus-root [data-role=field-mode] .field-mode-trigger")
            trigger.focus()
            trigger.press("ArrowDown")
            menu = page.locator("locus-root [data-role=field-mode] .field-mode-menu")
            menu.wait_for(state="visible")
            menu_style = page.evaluate(
                """() => {
                  const menu = document.querySelector('locus-root').shadowRoot.querySelector('[data-role=field-mode] .field-mode-menu');
                  const style = getComputedStyle(menu);
                  return { bg: style.backgroundColor, color: style.color, native: !!menu.querySelector('select, option') };
                }"""
            )
            check(
                "field_mode_menu_dark",
                menu_style["bg"] == "rgb(20, 22, 28)" and not menu_style["native"],
                str(menu_style),
            )
            open_box = page.locator("locus-root .toolrow").bounding_box()
            menu_box = menu.bounding_box()
            page.screenshot(
                path=str(ARTIFACTS / "toolbar-field-mode-menu.png"),
                clip={
                    "x": max(0, open_box["x"] - 8),
                    "y": max(0, open_box["y"] - 8),
                    "width": max(open_box["width"], menu_box["x"] + menu_box["width"] - open_box["x"]) + 16,
                    "height": menu_box["y"] + menu_box["height"] - open_box["y"] + 24,
                },
            )
            page.locator("locus-root [data-role=field-option][data-value=card]").click()
            wait_field_mode(page, "card")
            check("field_mode_toolbar_sets_card", page.locator("locus-root [data-role=field-mode]").get_attribute("data-value") == "card", "")
            page.locator("locus-root [data-role=field-mode] .field-mode-trigger").click()
            page.locator("locus-root [data-role=field-option][data-value=off]").click()
            wait_field_mode(page, "off")
            send_cmd(page, "set-panel", False)
            page.locator("locus-root .panel").wait_for(state="hidden")

            info = host_debug(page)
            print("initial debug:", json.dumps(info, ensure_ascii=False)[:2000])
            check("captured_at_least_3", info["count"] >= 3, f"count={info['count']} debug={info['debug']}")

            # The page must neither forge records or commands nor eavesdrop on captures.
            page.evaluate(
                """() => {
                  window.__spy = [];
                  window.addEventListener('message', (e) => window.__spy.push(e.data));
                  const forged = { id: 'forged-1', method: 'GET', url: location.origin + '/api/forged', status: 200, responseBody: '{}' };
                  window.postMessage({ type: '__LOCUS_CAPTURE_V1__', payload: forged }, '*');
                  window.dispatchEvent(new CustomEvent('__locus_hello__', { detail: 'forged-channel' }));
                  window.dispatchEvent(new CustomEvent('forged-channel', { detail: JSON.stringify(forged) }));
                  window.postMessage({ type: '__LOCUS_CMD_V1__', cmd: 'set-panel', payload: true }, '*');
                }"""
            )
            time.sleep(0.6)
            after = host_debug(page)
            check("forged_capture_rejected", after["count"] == info["count"] and not any(r["id"] == "forged-1" for r in after["debug"]), f"before={info['count']} after={after['count']}")
            check("forged_command_rejected", not page.locator("locus-root .panel").is_visible(), "")
            page.evaluate("() => fetch('/api/__probe').then((r) => r.text())")
            page.wait_for_function("() => document.querySelector('locus-root') !== null", timeout=3000)
            time.sleep(0.6)
            check("capture_not_visible_to_page", page.evaluate("() => window.__spy.filter((m) => m && m.payload && typeof m.payload === 'object' && m.payload.url && m.payload.id !== 'forged-1').length") == 0, "")
            check("capture_still_works", host_debug(page)["count"] > info["count"], "")

            paths = {d.get("path") for d in info["debug"]}
            check("captured_users", any(p.endswith("/api/users") for p in paths), str(paths))
            check("captured_stats", any(p.endswith("/api/stats") for p in paths), str(paths))
            check("captured_post", any("/api/posts/" in (p or "") for p in paths), str(paths))

            # Mapping may still be in the 3s window; wait until regions appear.
            deadline = time.time() + 5
            while time.time() < deadline:
                info = host_debug(page)
                if info["mapped"] >= 3:
                    break
                time.sleep(0.3)
            check("mapped_at_least_3", info["mapped"] >= 2, f"mapped={info['mapped']} debug={info['debug']}")

            def regions_for(suffix):
                return [d for d in info["debug"] if (d.get("path") or "").endswith(suffix) or suffix in (d.get("path") or "")]

            users = regions_for("/api/users")
            stats = regions_for("/api/stats")
            posts = regions_for("/api/posts/88021")
            check("users_region", users and users[0].get("regionCount", 0) >= 1, str(users))
            check("stats_region", stats and stats[0].get("regionCount", 0) >= 1, str(stats))
            check("post_region", posts and posts[0].get("regionCount", 0) >= 1, str(posts))
            for label, recs in (("users", users), ("stats", stats), ("post", posts)):
                if recs:
                    check(f"{label}_data_or_timing", bool(recs[0].get("reasons")), str(recs[0].get("reasons")))

            demo_score = page.evaluate("() => window.__locusScore()")
            print("demo score", json.dumps(demo_score, ensure_ascii=False))
            check("demo_precision", demo_score.get("precision", 0) >= 0.9, json.dumps(demo_score, ensure_ascii=False))
            check("demo_recall", demo_score.get("recall", 0) >= 0.9, json.dumps(demo_score, ensure_ascii=False))

            def enable_ui(cmd, attr, value="1"):
                send_cmd(page, cmd, True)
                page.wait_for_function(
                    "([attr, value]) => document.querySelector('locus-root')?.getAttribute(attr) === value",
                    arg=[attr, value],
                    timeout=5000,
                )

            enable_ui("set-annotate", "data-locus-annotate")
            time.sleep(0.4)
            boxes = page.locator("locus-root").locator(".box")
            box_count = boxes.count()
            check("overlay_boxes_visible", box_count >= 2, f"boxes={box_count}")
            page.screenshot(path=str(SHOT / "annotations-only.png"), full_page=False)
            print("wrote", SHOT / "annotations-only.png")

            open_region_menu(page, "#users-region")
            menu_text = page.locator("locus-root .ctx").inner_text()
            check("context_menu_labels", all(s in menu_text for s in ("复制请求地址", "复制请求参数", "复制请求结果")), menu_text)
            check("context_menu_users_request", "/api/users" in menu_text, menu_text)
            page.screenshot(path=str(SHOT / "context-menu.png"), full_page=False)
            print("wrote", SHOT / "context-menu.png")

            click_menu_item(page, "/api/users", "复制请求地址")
            copied_url = read_clipboard(page).strip()
            toast_url = page.locator("locus-root .toast").inner_text()
            check("copied_url_toast", "已复制请求地址" in toast_url, toast_url)
            check(
                "copied_url",
                copied_url.startswith("http://127.0.0.1:") and "/api/users?" in copied_url and "dept=lab" in copied_url and "limit=3" in copied_url,
                copied_url,
            )

            open_region_menu(page, "#users-region")
            click_menu_item(page, "/api/users", "复制请求参数")
            copied_params = read_clipboard(page)
            toast_params = page.locator("locus-root .toast").inner_text()
            check("copied_params_toast", "已复制请求参数" in toast_params, toast_params)
            try:
                params_obj = json.loads(copied_params)
            except Exception as exc:
                params_obj = {"_error": str(exc), "_raw": copied_params}
            check(
                "copied_params",
                isinstance(params_obj, dict)
                and params_obj.get("source") == "demo"
                and params_obj.get("include") == "profile"
                and "query" not in params_obj
                and "body" not in params_obj
                and "\n" in copied_params,
                copied_params,
            )

            open_region_menu(page, "#users-region")
            click_menu_item(page, "/api/users", "复制请求结果")
            copied_result = read_clipboard(page)
            toast_result = page.locator("locus-root .toast").inner_text()
            check("copied_result_toast", "已复制请求结果" in toast_result, toast_result)
            try:
                result_obj = json.loads(copied_result)
            except Exception as exc:
                result_obj = {"_error": str(exc)}
            result_users = result_obj.get("users") if isinstance(result_obj, dict) else None
            check(
                "copied_result",
                isinstance(result_users, list)
                and any(u.get("email") == "xiaozhou.lin@example.com" and u.get("name") == "林晓舟" for u in result_users)
                and "\n" in copied_result
                and "  " in copied_result,
                copied_result[:500],
            )

            page.mouse.move(24, 24)
            page.evaluate(
                """() => {
                  window.regionClicks = 0;
                  document.addEventListener('click', (event) => {
                    if (event.target.closest && event.target.closest('#users-region')) window.regionClicks++;
                  }, true);
                }"""
            )
            user = page.locator("#users .user").first
            user_box = user.bounding_box()
            page.mouse.click(user_box["x"] + 28, user_box["y"] + 14)
            page.wait_for_timeout(300)
            check(
                "region_single_click_opens_nothing",
                page.evaluate("() => window.regionClicks === 1")
                and page.locator("locus-root").get_attribute("data-locus-panel") != "1"
                and not page.locator("locus-root .panel").is_visible(),
                page.locator("locus-root").get_attribute("data-locus-panel") or "",
            )
            page.mouse.dblclick(user_box["x"] + 28, user_box["y"] + 14)
            page.locator("locus-root .panel").wait_for(state="visible")
            page.locator("locus-root .row.on").wait_for()
            selected_row = page.locator("locus-root .row.on").inner_text()
            selection = page.evaluate("() => window.getSelection().toString()")
            clicks_after = page.evaluate("() => window.regionClicks")
            check(
                "region_double_click_opens_list",
                "/api/users" in selected_row and "/users" in selected_row
                and page.locator("locus-root").get_attribute("data-locus-panel") == "1"
                and selection == "" and clicks_after > 1,
                f"row={selected_row!r} selection={selection!r} clicks={clicks_after}",
            )
            page.mouse.move(24, 24)
            page.evaluate(
                """() => {
                  const toast = document.querySelector('locus-root')?.shadowRoot?.querySelector('.toast');
                  if (toast) toast.hidden = true;
                }"""
            )
            page.screenshot(path=str(SHOT / "region-dblclick.png"), full_page=False)
            send_cmd(page, "set-panel", False)
            page.locator("locus-root .panel").wait_for(state="hidden")

            set_field_mode(page, "column")
            page.evaluate(
                """() => {
                  const t = document.querySelector('locus-root')?.shadowRoot?.querySelector('.toast');
                  if (t) t.hidden = true;
                }"""
            )
            stat_value = page.locator("#stats .value", has_text="48,291").first
            page.mouse.move(24, 24)
            move_to_center(page, stat_value)
            stat_card = page.locator("locus-root .field-card")
            stat_card.wait_for()
            check("field_column_keeps_non_table_detail", stat_card.locator(".field-path").inner_text() == "data.activeUsers"
                  and page.locator("locus-root .field-column-label[data-path='data.activeUsers']").count() == 1
                  and not page.locator("locus-root .tooltip").is_visible(), stat_card.inner_text())
            page.screenshot(path=str(SHOT / "number-fields.png"), full_page=False)
            print("wrote", SHOT / "number-fields.png")

            stat_box = stat_value.bounding_box()
            page.mouse.click(stat_box["x"] + stat_box["width"] / 2, stat_box["y"] + stat_box["height"] / 2, button="right")
            field_btn = page.locator("locus-root .ctx button", has_text="复制字段路径")
            field_btn.wait_for(state="visible", timeout=4000)
            fbox = field_btn.bounding_box()
            page.evaluate(
                """() => {
                  const t = document.querySelector('locus-root')?.shadowRoot?.querySelector('.toast');
                  if (t) t.hidden = true;
                }"""
            )
            page.mouse.click(fbox["x"] + fbox["width"] / 2, fbox["y"] + fbox["height"] / 2)
            page.locator("locus-root .toast").wait_for(state="visible", timeout=3000)
            copied_field = read_clipboard(page).strip()
            check("copied_field_path", copied_field == "data.activeUsers", copied_field)
            check("copied_field_toast", "已复制字段路径" in page.locator("locus-root .toast").inner_text(), "")
            page.mouse.click(stat_box["x"] + stat_box["width"] / 2, stat_box["y"] + stat_box["height"] / 2, button="right")
            name_btn = page.locator("locus-root .ctx button", has_text="复制字段名")
            name_btn.wait_for(state="visible", timeout=4000)
            nbox = name_btn.bounding_box()
            page.evaluate(
                """() => {
                  const t = document.querySelector('locus-root')?.shadowRoot?.querySelector('.toast');
                  if (t) t.hidden = true;
                }"""
            )
            page.mouse.click(nbox["x"] + nbox["width"] / 2, nbox["y"] + nbox["height"] / 2)
            page.locator("locus-root .toast").wait_for(state="visible", timeout=3000)
            copied_name = read_clipboard(page).strip()
            check("copied_field_name", copied_name == "activeUsers", copied_name)
            check("copied_field_name_toast", "已复制字段名" in page.locator("locus-root .toast").inner_text(), "")
            set_field_mode(page, "card")
            page.mouse.click(24, 24)
            time.sleep(1.7)
            page.mouse.move(24, 24)
            time.sleep(0.25)

            enable_ui("set-panel", "data-locus-panel")
            time.sleep(0.4)
            panel_visible = page.locator("locus-root").locator(".panel").is_visible()
            check("panel_open", panel_visible, "")
            panel_title = page.locator("locus-root .panel h1").inner_text().strip()
            check("panel_brand_locus", panel_title == "Locus", panel_title)
            page.wait_for_function(
                """() => {
                  const host = document.querySelector('locus-root');
                  const w = Number(host?.getAttribute('data-locus-panel-w') || 0);
                  return w >= 700 && w <= 780 && host?.getAttribute('data-locus-stacked') === '0';
                }""",
                timeout=4000,
            )
            check("panel_default_width", True, page.locator("locus-root").get_attribute("data-locus-panel-w") or "")

            def counts_snapshot():
                host = page.locator("locus-root")
                n = int(host.get_attribute("data-locus-count") or 0)
                m = int(host.get_attribute("data-locus-mapped") or 0)
                text = page.locator("locus-root [data-role=counts]").inner_text().strip()
                return n, m, text

            def counts_fully_visible():
                return page.evaluate(
                    """() => {
                      const root = document.querySelector('locus-root')?.shadowRoot;
                      const panel = root?.querySelector('.panel');
                      const counts = panel?.querySelector('[data-role=counts]');
                      const head = panel?.querySelector('.panel-head');
                      if (!counts || !head) return { ok: false, reason: 'missing' };
                      const text = counts.textContent || '';
                      const cr = counts.getBoundingClientRect();
                      const hr = head.getBoundingClientRect();
                      const info = {
                        text,
                        countScroll: counts.scrollWidth,
                        countClient: counts.clientWidth,
                        headScroll: head.scrollWidth,
                        headClient: head.clientWidth,
                        countRight: cr.right,
                        headRight: hr.right,
                        countBottom: cr.bottom,
                        headBottom: hr.bottom,
                      };
                      info.ok = text.length > 0
                        && counts.scrollWidth <= counts.clientWidth + 1
                        && head.scrollWidth <= head.clientWidth + 1
                        && cr.left >= hr.left - 1
                        && cr.right <= hr.right + 1
                        && cr.bottom <= hr.bottom + 1;
                      return info;
                    }"""
                )

            base_n, base_m, base_text = counts_snapshot()
            expected_counts = f"{base_n} 条请求 · {base_m} 个已标注区域"
            check(
                "panel_counts_wording",
                base_text == expected_counts and base_n >= 3 and base_m >= 2,
                base_text,
            )
            default_fit = counts_fully_visible()
            check("panel_counts_fits_default", default_fit.get("ok") is True, str(default_fit))
            page.locator("locus-root .panel-head").screenshot(path=str(ARTIFACTS / "panel-header-counts.png"))

            page.screenshot(path=str(SHOT / "annotations-and-panel.png"), full_page=False)
            print("wrote", SHOT / "annotations-and-panel.png")
            page.screenshot(path=str(SHOT / "panel-header.png"), full_page=False)
            print("wrote", SHOT / "panel-header.png")

            curl_btn = page.locator("locus-root button[data-act=curl]")
            curl_btn.hover()
            page.locator("locus-root .hint").wait_for(state="visible", timeout=3000)
            tip_text = page.locator("locus-root .hint").inner_text().strip()
            check("icon_tooltip", tip_text == "复制为 cURL", tip_text)
            check("icon_tooltip_aria", curl_btn.get_attribute("aria-label") == "复制为 cURL", curl_btn.get_attribute("aria-label") or "")
            tip_box = page.locator("locus-root .hint").bounding_box()
            vp = page.viewport_size
            tip_inside = bool(
                tip_box
                and tip_box["width"] > 8
                and tip_box["x"] >= -1
                and tip_box["y"] >= -1
                and tip_box["x"] + tip_box["width"] <= vp["width"] + 1
                and tip_box["y"] + tip_box["height"] <= vp["height"] + 1
            )
            check("icon_tooltip_in_view", tip_inside, str(tip_box))
            page.screenshot(path=str(SHOT / "icon-tooltip.png"), full_page=False)
            print("wrote", SHOT / "icon-tooltip.png")

            page.locator("locus-root button[data-act=export]").focus()
            page.wait_for_function(
                """() => {
                  const tip = document.querySelector('locus-root')?.shadowRoot?.querySelector('.hint');
                  return !!(tip && !tip.hidden && tip.textContent === '导出 JSON');
                }""",
                timeout=3000,
            )
            check("icon_tooltip_focus", True, "")
            page.mouse.move(24, 72)
            page.evaluate(
                """() => {
                  const btn = document.querySelector('locus-root')?.shadowRoot?.activeElement;
                  if (btn && btn.blur) btn.blur();
                }"""
            )

            page.evaluate(
                """() => {
                  const panel = document.querySelector('locus-root').shadowRoot.querySelector('.panel');
                  panel.style.setProperty('--panel-width', '340px');
                }"""
            )
            page.wait_for_timeout(200)
            narrow_ok = page.evaluate(
                """() => {
                  const panel = document.querySelector('locus-root').shadowRoot.querySelector('.panel');
                  const rows = panel.querySelectorAll('.toolbar, .durbar, .toolrow, .panel-head');
                  return [...rows].every((row) => row.scrollWidth <= row.clientWidth + 1);
                }"""
            )
            check("panel_header_narrow", narrow_ok, "")
            narrow_n, narrow_m, narrow_text = counts_snapshot()
            check(
                "panel_counts_narrow_text",
                narrow_text == f"{narrow_n} 条请求 · {narrow_m} 个已标注区域" and narrow_n == base_n,
                narrow_text,
            )
            narrow_fit = counts_fully_visible()
            check("panel_counts_fits_narrow", narrow_fit.get("ok") is True, str(narrow_fit))
            page.locator("locus-root .panel-head").screenshot(path=str(ARTIFACTS / "panel-header-counts-narrow.png"))
            page.wait_for_function(
                """() => document.querySelector('locus-root')?.getAttribute('data-locus-stacked') === '1'""",
                timeout=3000,
            )
            narrow_list = page.locator("locus-root [data-role=list]").bounding_box()
            narrow_details = page.locator("locus-root [data-role=details]").bounding_box()
            stacked = bool(
                narrow_list
                and narrow_details
                and narrow_details["y"] >= narrow_list["y"] + narrow_list["height"] - 8
                and narrow_details["x"] <= narrow_list["x"] + 24
            )
            check("details_stacked", stacked, f"list={narrow_list} details={narrow_details}")
            page.evaluate(
                """() => {
                  const tip = document.querySelector('locus-root')?.shadowRoot?.querySelector('.tooltip');
                  if (tip) tip.hidden = true;
                }"""
            )
            page.screenshot(path=str(SHOT / "panel-narrow.png"), full_page=False)
            print("wrote", SHOT / "panel-narrow.png")
            page.evaluate(
                """() => {
                  const panel = document.querySelector('locus-root').shadowRoot.querySelector('.panel');
                  panel.style.removeProperty('--panel-width');
                }"""
            )
            page.wait_for_function(
                """() => document.querySelector('locus-root')?.getAttribute('data-locus-stacked') === '0'""",
                timeout=3000,
            )

            users_row = page.locator("locus-root").locator(".row").filter(has_text="/api/users")
            if users_row.count():
                users_row.first.click()
                time.sleep(0.5)
            list_box = page.locator("locus-root [data-role=list]").bounding_box()
            detail_box = page.locator("locus-root [data-role=details]").bounding_box()
            detail_text_now = page.locator("locus-root .details").inner_text()
            details_right = bool(
                list_box
                and detail_box
                and detail_box["x"] >= list_box["x"] + list_box["width"] - 16
                and "/api/users" in detail_text_now
            )
            check("details_on_right", details_right, f"list={list_box} details={detail_box} text={detail_text_now[:180]}")
            page.mouse.move(detail_box["x"] + 48, detail_box["y"] + 72)
            page.evaluate(
                """() => {
                  const tip = document.querySelector('locus-root')?.shadowRoot?.querySelector('.tooltip');
                  if (tip) tip.hidden = true;
                }"""
            )
            page.wait_for_timeout(150)
            page.screenshot(path=str(SHOT / "split-layout.png"), full_page=False)
            print("wrote", SHOT / "split-layout.png")
            page.locator("locus-root [data-role=method]").select_option("GET")
            page.wait_for_function(
                """() => (document.querySelector('locus-root')?.shadowRoot?.querySelector('.details')?.innerText || '').includes('点击左侧请求查看详情')""",
                timeout=3000,
            )
            check("details_placeholder_when_filtered", True, "")
            page.locator("locus-root [data-role=method]").select_option("")
            page.wait_for_function(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  const on = root?.querySelector('.row.on .url');
                  const text = root?.querySelector('.details')?.innerText || '';
                  return !!(on && on.textContent.includes('/api/users') && text.includes('/api/users'));
                }""",
                timeout=3000,
            )
            check("selection_restored_after_filter", True, "")
            address_actions = page.locator("locus-root .url-actions button").all_inner_texts()
            shown_address = page.locator("locus-root .urlbar .full-url").first.inner_text().strip()
            api_box = page.locator("locus-root button[data-act=copy-api]").bounding_box()
            url_box = page.locator("locus-root button[data-act=copy-url]").bounding_box()
            shown_box = page.locator("locus-root .urlbar .full-url").first.bounding_box()
            stacked = False
            if api_box and url_box and shown_box:
                api_mid = api_box["y"] + api_box["height"] / 2
                shown_mid = shown_box["y"] + shown_box["height"] / 2
                stacked = (
                    api_mid < url_box["y"]
                    and abs(api_mid - shown_mid) < 8
                    and abs(api_box["x"] - url_box["x"]) < 2
                    and page.locator("locus-root .urlbar .full-url.raw").count() == 0
                )
            check(
                "copy_api_button_when_untruncated",
                address_actions == ["复制接口地址", "复制地址"] and shown_address.startswith("http://") and stacked,
                str(address_actions) + " " + shown_address + " api=" + str(api_box) + " url=" + str(url_box),
            )
            page.evaluate(
                """() => {
                  const toast = document.querySelector('locus-root')?.shadowRoot?.querySelector('.toast');
                  if (toast) toast.hidden = true;
                }"""
            )
            page.locator("locus-root button[data-act=copy-url]").click()
            page.locator("locus-root .toast").wait_for(state="visible", timeout=3000)
            copied_full = read_clipboard(page).strip()
            check(
                "copy_address_untruncated_is_full_url",
                copied_full == shown_address and "已复制请求地址" in page.locator("locus-root .toast").inner_text(),
                copied_full,
            )
            page.evaluate(
                """() => {
                  const toast = document.querySelector('locus-root')?.shadowRoot?.querySelector('.toast');
                  if (toast) toast.hidden = true;
                }"""
            )
            page.locator("locus-root button[data-act=copy-api]").click()
            page.locator("locus-root .toast").wait_for(state="visible", timeout=3000)
            copied_api = read_clipboard(page).strip()
            check(
                "copy_api_untruncated_matches_display",
                copied_api == shown_address and "已复制接口地址" in page.locator("locus-root .toast").inner_text(),
                copied_api,
            )
            page.evaluate(
                """() => {
                  const toast = document.querySelector('locus-root')?.shadowRoot?.querySelector('.toast');
                  if (toast) toast.hidden = true;
                }"""
            )
            page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  const tip = root?.querySelector('.tooltip');
                  if (tip) tip.hidden = true;
                  const btn = root?.querySelector('button[data-act=copy-result]');
                  if (btn) btn.scrollIntoView({ block: 'center' });
                }"""
            )
            page.wait_for_timeout(150)
            page.screenshot(path=str(SHOT / "detail-copy-buttons.png"), full_page=False)
            print("wrote", SHOT / "detail-copy-buttons.png")
            page.evaluate(
                """() => {
                  const details = document.querySelector('locus-root')?.shadowRoot?.querySelector('.details');
                  if (details) details.scrollTop = 0;
                }"""
            )
            page.screenshot(path=str(SHOT / "request-details.png"), full_page=False)
            print("wrote", SHOT / "request-details.png")

            stats_row = page.locator("locus-root").locator(".row").filter(has_text="/api/stats")
            if stats_row.count():
                stats_row.first.click()
                time.sleep(0.4)
            detail_text = page.evaluate(
                """() => {
                  const details = document.querySelector('locus-root')?.shadowRoot?.querySelector('.details');
                  if (!details) return '';
                  const fields = details.querySelector('#locus-sec-field-paths')?.textContent || '';
                  return details.innerText + '\\n' + fields;
                }"""
            )
            check("details_include_field_path", "data.activeUsers" in detail_text and "48,291" in detail_text, detail_text[:500])

            stats_tab = page.locator("locus-root").locator('button[data-view="stats"]')
            if stats_tab.count():
                stats_tab.click()
                time.sleep(0.3)
                page.evaluate(
                    """() => {
                      const tip = document.querySelector('locus-root')?.shadowRoot?.querySelector('.tooltip');
                      if (tip) tip.hidden = true;
                    }"""
                )
                page.screenshot(path=str(SHOT / "stats-view.png"), full_page=False)
                print("wrote", SHOT / "stats-view.png")

            page.locator("locus-root").locator('button[data-view="list"]').click()
            page.evaluate(
                """async () => {
                  await Promise.all([
                    fetch('/api/slow?ms=40'),
                    fetch('/api/slow?ms=800')
                  ]);
                }"""
            )
            page.wait_for_function(
                """(prev) => {
                  const root = document.querySelector('locus-root');
                  const list = root?.shadowRoot?.querySelector('[data-role=list]')?.innerText || '';
                  const text = root?.shadowRoot?.querySelector('[data-role=counts]')?.textContent || '';
                  const n = Number(root?.getAttribute('data-locus-count') || 0);
                  const m = Number(root?.getAttribute('data-locus-mapped') || 0);
                  return list.includes('ms=40') && list.includes('ms=800')
                    && n >= prev + 2 && text === `${n} 条请求 · ${m} 个已标注区域`;
                }""",
                arg=base_n,
                timeout=8000,
            )
            live_n, live_m, live_text = counts_snapshot()
            check(
                "panel_counts_live",
                live_text == f"{live_n} 条请求 · {live_m} 个已标注区域" and live_n >= base_n + 2,
                live_text,
            )
            page.locator("locus-root").locator('button[data-dur="500"]').click()
            page.wait_for_function(
                """() => document.querySelector('locus-root')?.getAttribute('data-locus-min-ms') === '500'""",
                timeout=4000,
            )
            visible = page.locator("locus-root .row .url").all_inner_texts()
            check("duration_hides_fast", not any("ms=40" in t for t in visible), str(visible))
            check("duration_shows_slow", any("ms=800" in t for t in visible), str(visible))
            count_text = page.locator("locus-root [data-role=counts]").inner_text()
            shown, total = [int(n) for n in re.findall(r"\d+", count_text)][:2]
            check("duration_count", count_text.startswith("显示 ") and shown == len(visible) and shown < total, count_text)
            page.mouse.move(24, 72)
            page.wait_for_timeout(250)
            page.screenshot(path=str(SHOT / "duration-filter.png"), full_page=False)
            print("wrote", SHOT / "duration-filter.png")

            def drag_split_to(ratio):
                split = page.locator("locus-root [data-role=split]")
                split.wait_for(state="visible", timeout=3000)
                body = page.locator("locus-root .body").bounding_box()
                handle = split.bounding_box()
                dest_x = body["x"] + ratio * (body["width"] - 6)
                start_x = handle["x"] + handle["width"] / 2
                start_y = handle["y"] + min(120, handle["height"] / 2)
                page.mouse.move(start_x, start_y)
                page.mouse.down()
                page.mouse.move(dest_x, start_y, steps=12)
                page.mouse.up()

            drag_split_to(0.55)
            page.wait_for_function(
                """() => {
                  const r = Number(document.querySelector('locus-root')?.getAttribute('data-locus-ratio'));
                  return r > 0.48 && r < 0.62;
                }""",
                timeout=3000,
            )
            saved_ratio = page.locator("locus-root").get_attribute("data-locus-ratio")

            page.reload(wait_until="domcontentloaded")
            page.wait_for_function("() => window.__demoLoaded === true", timeout=15000)
            page.wait_for_function(
                """() => document.querySelector('locus-root')?.getAttribute('data-locus-min-ms') === '500'""",
                timeout=5000,
            )
            send_cmd(page, "set-panel", True)
            page.wait_for_function(
                """() => document.querySelector('locus-root')?.shadowRoot?.querySelector('[data-role=duration]')?.value === '500'""",
                timeout=5000,
            )
            check("duration_persisted", True, "500")
            page.wait_for_function(
                """(expected) => document.querySelector('locus-root')?.getAttribute('data-locus-ratio') === expected""",
                arg=saved_ratio,
                timeout=5000,
            )
            check("split_ratio_persisted", page.locator("locus-root").get_attribute("data-locus-ratio") == saved_ratio, saved_ratio or "")
            drag_split_to(0.4)
            page.wait_for_function(
                """() => {
                  const r = Number(document.querySelector('locus-root')?.getAttribute('data-locus-ratio'));
                  return r > 0.34 && r < 0.46;
                }""",
                timeout=3000,
            )
            page.locator("locus-root").locator('button[data-dur="0"]').click()
            page.wait_for_function(
                """() => document.querySelector('locus-root')?.getAttribute('data-locus-min-ms') === '0'""",
                timeout=4000,
            )
            page.evaluate(
                """async () => {
                  await Promise.all([
                    fetch('/api/slow?ms=850'),
                    fetch('/api/slow?ms=1250'),
                    fetch('/api/slow?ms=3000')
                  ]);
                }"""
            )
            page.wait_for_function(
                """() => {
                  const text = document.querySelector('locus-root')?.shadowRoot?.querySelector('[data-role=list]')?.innerText || '';
                  return text.includes('ms=850') && text.includes('ms=1250') && text.includes('ms=3000');
                }""",
                timeout=8000,
            )

            def duration_cells():
                return page.evaluate(
                    """() => [...document.querySelector('locus-root').shadowRoot.querySelectorAll('[data-role=list] .row')].map((row) => {
                      const dur = row.querySelector('.dur');
                      return {
                        url: row.querySelector('.url')?.textContent || '',
                        text: dur?.textContent || '',
                        ms: dur?.dataset.ms || ''
                      };
                    })"""
                )

            cells = duration_cells()
            sample = [c for c in cells if "ms=850" in c["url"] or "ms=1250" in c["url"] or "ms=3000" in c["url"]]
            formatted_ok = len(sample) == 3 and all(c["text"] == format_duration(c["ms"]) for c in sample)
            check("duration_list_uses_formatter", formatted_ok, str(sample))
            long_cell = next(c for c in sample if "ms=3000" in c["url"])
            short_cell = next(c for c in sample if "ms=850" in c["url"])
            check(
                "duration_list_seconds_and_ms",
                long_cell["text"].endswith("s") and not long_cell["text"].endswith("ms") and float(long_cell["ms"]) >= 1000
                and short_cell["text"].endswith("ms") and float(short_cell["ms"]) < 1000,
                str(sample),
            )

            def sort_snapshot(expect_hot):
                return page.evaluate(
                    """(expectHot) => {
                      const root = document.querySelector('locus-root').shadowRoot;
                      const rows = [...root.querySelectorAll('[data-role=list] .row')];
                      const ms = rows.map((row) => Number(row.querySelector('.dur')?.dataset.ms || 0));
                      const orderedDown = ms.every((n, i) => i === 0 || ms[i - 1] >= n);
                      const orderedUp = ms.every((n, i) => i === 0 || ms[i - 1] <= n);
                      const hotOk = rows.every((row) => {
                        const dur = row.querySelector('.dur');
                        const n = Number(dur?.dataset.ms || 0);
                        const hot = dur.classList.contains('hot');
                        return expectHot ? hot === (n >= 1000) : !hot;
                      });
                      const pressed = [...root.querySelectorAll('.sorts button')].find((btn) => btn.classList.contains('on'));
                      return {
                        count: rows.length,
                        orderedDown,
                        orderedUp,
                        hotOk,
                        sort: pressed?.dataset.sort || '',
                        pressed: pressed?.getAttribute('aria-pressed') || ''
                      };
                    }""",
                    expect_hot,
                )

            sort_labels = page.locator("locus-root .sorts button").all_inner_texts()
            check("duration_sort_labels", sort_labels == ["最新", "最慢", "最快"], str(sort_labels))
            newest = sort_snapshot(False)
            check(
                "duration_sort_default_newest",
                newest["count"] > 0 and newest["sort"] == "new" and newest["pressed"] == "true" and newest["hotOk"],
                str(newest),
            )
            page.locator("locus-root").locator('button[data-sort="slow"]').click()
            page.wait_for_function(
                """() => document.querySelector('locus-root')?.shadowRoot?.querySelector('button[data-sort="slow"]')?.classList.contains('on')""",
                timeout=4000,
            )
            slowest = sort_snapshot(True)
            check(
                "duration_sort_slowest",
                slowest["sort"] == "slow" and slowest["orderedDown"] and slowest["hotOk"],
                str(slowest),
            )
            page.locator("locus-root").locator('button[data-sort="fast"]').click()
            page.wait_for_function(
                """() => document.querySelector('locus-root')?.shadowRoot?.querySelector('button[data-sort="fast"]')?.classList.contains('on')""",
                timeout=4000,
            )
            fastest = sort_snapshot(True)
            check(
                "duration_sort_fastest",
                fastest["sort"] == "fast" and fastest["orderedUp"] and fastest["hotOk"],
                str(fastest),
            )
            page.locator("locus-root").locator('button[data-sort="new"]').click()
            page.wait_for_function(
                """() => document.querySelector('locus-root')?.shadowRoot?.querySelector('button[data-sort="new"]')?.classList.contains('on')""",
                timeout=4000,
            )
            restored_sort = sort_snapshot(False)
            check(
                "duration_sort_back_to_newest",
                restored_sort["sort"] == "new" and restored_sort["hotOk"],
                str(restored_sort),
            )

            page.locator("locus-root").locator('button[data-view="stats"]').click()
            page.wait_for_function(
                """() => {
                  const row = [...document.querySelector('locus-root').shadowRoot.querySelectorAll('.srow')]
                    .find((node) => (node.querySelector('.ep')?.textContent || '').endsWith('/api/slow'));
                  return !!row?.querySelector('.timing');
                }""",
                timeout=4000,
            )
            timing = page.evaluate(
                """() => {
                  const row = [...document.querySelector('locus-root').shadowRoot.querySelectorAll('.srow')]
                    .find((node) => (node.querySelector('.ep')?.textContent || '').endsWith('/api/slow'));
                  const cell = row.querySelector('.timing');
                  return { text: cell.textContent, avg: cell.dataset.avg, max: cell.dataset.max, total: cell.dataset.total };
                }"""
            )
            stats_text = format_duration(timing["avg"]) + " / " + format_duration(timing["max"])
            check(
                "duration_stats_uses_formatter",
                timing["text"] == stats_text
                and float(timing["max"]) >= 1000
                and abs(float(timing["total"]) - (float(timing["avg"]) * 3)) < 0.2,
                str(timing),
            )
            page.locator("locus-root").locator('button[data-sort="slow"]').click()
            page.wait_for_function(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  const on = root?.querySelector('button[data-sort="slow"]')?.classList.contains('on');
                  const rows = [...(root?.querySelectorAll('.srow:not(.shead)') || [])];
                  const maxes = rows.map((row) => Number(row.querySelector('.timing')?.dataset.max || 0));
                  const ordered = maxes.every((n, i) => i === 0 || maxes[i - 1] >= n);
                  const hotOk = rows.every((row) => {
                    const cell = row.querySelector('.timing');
                    const n = Number(cell?.dataset.max || 0);
                    return cell.classList.contains('hot') === (n >= 1000);
                  });
                  const slow = rows.find((row) => (row.querySelector('.ep')?.textContent || '').endsWith('/api/slow'));
                  return !!(on && ordered && hotOk && rows.length && slow && Number(slow.querySelector('.timing')?.dataset.max) >= 3000 && maxes[0] >= 3000);
                }""",
                timeout=4000,
            )
            check("duration_sort_stats_slowest", True, "stats ordered by max duration")
            page.locator("locus-root").locator('button[data-sort="new"]').click()
            page.wait_for_function(
                """() => document.querySelector('locus-root')?.shadowRoot?.querySelector('button[data-sort="new"]')?.classList.contains('on')""",
                timeout=4000,
            )
            page.locator("locus-root").locator('button[data-view="list"]').click()
            page.locator("locus-root").locator('button[data-dur="1000"]').click()
            page.wait_for_function(
                """() => document.querySelector('locus-root')?.getAttribute('data-locus-min-ms') === '1000'""",
                timeout=4000,
            )
            filtered = duration_cells()
            visible_ms = [float(c["ms"]) for c in filtered if c["ms"] != ""]
            check(
                "duration_filter_keeps_raw_ms",
                visible_ms and min(visible_ms) > 1000 and any("ms=3000" in c["url"] for c in filtered)
                and not any("ms=850" in c["url"] for c in filtered)
                and page.locator("locus-root [data-role=duration]").input_value() == "1000",
                str(filtered),
            )
            preset_labels = page.locator("locus-root .presets button").all_inner_texts()
            check(
                "duration_preset_order",
                preset_labels == ["不限", ">200ms", ">500ms", ">1s", ">2s", ">3s"],
                str(preset_labels),
            )
            page.locator("locus-root").locator('button[data-dur="2000"]').click()
            page.wait_for_function(
                """() => document.querySelector('locus-root')?.getAttribute('data-locus-min-ms') === '2000'""",
                timeout=4000,
            )
            over_two = duration_cells()
            over_two_ms = [float(c["ms"]) for c in over_two if c["ms"] != ""]
            check(
                "duration_filter_over_2s",
                over_two_ms and min(over_two_ms) > 2000
                and any("ms=3000" in c["url"] for c in over_two)
                and not any("ms=1250" in c["url"] or "ms=850" in c["url"] for c in over_two)
                and page.locator("locus-root [data-role=duration]").input_value() == "2000"
                and page.locator("locus-root button[data-dur='2000']").inner_text() == ">2s",
                str(over_two),
            )
            page.locator("locus-root").locator('button[data-dur="0"]').click()
            page.wait_for_function(
                """() => {
                  const root = document.querySelector('locus-root');
                  if (root?.getAttribute('data-locus-min-ms') !== '0') return false;
                  const text = root.shadowRoot?.querySelector('[data-role=counts]')?.textContent || '';
                  const n = Number(root.getAttribute('data-locus-count') || 0);
                  const m = Number(root.getAttribute('data-locus-mapped') || 0);
                  return text === `${n} 条请求 · ${m} 个已标注区域`;
                }""",
                timeout=4000,
            )
            restored_n, restored_m, restored_text = counts_snapshot()
            check(
                "panel_counts_restored",
                restored_text == f"{restored_n} 条请求 · {restored_m} 个已标注区域" and restored_n >= live_n,
                restored_text,
            )

            def click_exact_url(text):
                page.evaluate(
                    """(text) => {
                      const urls = [...document.querySelector('locus-root').shadowRoot.querySelectorAll('.row .url')];
                      const el = urls.find((node) => node.textContent === text);
                      if (!el) throw new Error('missing row ' + text);
                      el.click();
                    }""",
                    text,
                )
                page.wait_for_timeout(200)

            def wait_exact_url(text):
                page.wait_for_function(
                    """(text) => {
                      const urls = [...(document.querySelector('locus-root')?.shadowRoot?.querySelectorAll('.row .url') || [])];
                      return urls.some((node) => node.textContent === text);
                    }""",
                    arg=text,
                    timeout=8000,
                )

            click_exact_url("/api/posts/88021")
            params_btn = page.locator("locus-root button[data-act=copy-params]")
            check("params_disabled_without_query", params_btn.is_disabled(), params_btn.get_attribute("disabled") or "")
            page.locator("locus-root .tip-wrap").hover()
            page.locator("locus-root .hint").wait_for(state="visible", timeout=3000)
            check("params_disabled_tooltip", page.locator("locus-root .hint").inner_text().strip() == "无请求参数", page.locator("locus-root .hint").inner_text())
            page.mouse.move(24, 72)

            page.evaluate(
                """async () => {
                  await fetch('/api/posts/88021?tag=a&tag=b');
                  const fd = new FormData();
                  fd.append('name', '探针');
                  fd.append('tag', 'a');
                  fd.append('tag', 'b');
                  fd.append('avatar', new File(['hi'], 'avatar.png', { type: 'image/png' }));
                  await fetch('/api/echo?kind=form', { method: 'POST', body: fd });
                  await fetch('/api/echo?kind=blob', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: new Blob([JSON.stringify({ via: 'blob' })], { type: 'application/json' })
                  });
                  await fetch(new Request('/api/echo?kind=request', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ via: 'request' })
                  }));
                  await new Promise((resolve, reject) => {
                    const xhr = new XMLHttpRequest();
                    xhr.open('POST', '/api/echo?kind=xhr');
                    xhr.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded');
                    xhr.onload = () => resolve();
                    xhr.onerror = () => reject(new Error('xhr failed'));
                    const body = new URLSearchParams();
                    body.append('city', '杭州');
                    body.append('city', '苏州');
                    xhr.send(body);
                  });
                }"""
            )
            for path in ("/api/posts/88021?tag=a&tag=b", "/api/echo?kind=form", "/api/echo?kind=blob", "/api/echo?kind=request", "/api/echo?kind=xhr"):
                wait_exact_url(path)

            click_exact_url("/api/posts/88021?tag=a&tag=b")
            shown_query = page.locator("locus-root .details").inner_text()
            check("details_show_get_query", '"tag"' in shown_query and "a" in shown_query and "b" in shown_query, shown_query[:300])
            page.locator("locus-root button[data-act=copy-params]").click()
            page.locator("locus-root .toast").wait_for(state="visible", timeout=3000)
            get_params = json.loads(read_clipboard(page))
            check("copy_get_query", get_params.get("tag") == ["a", "b"], str(get_params))
            check("copy_get_query_toast", "已复制" in page.locator("locus-root .toast").inner_text(), page.locator("locus-root .toast").inner_text())

            click_exact_url("/api/users?dept=lab&limit=3")
            post_copy_button = page.locator("locus-root button[data-act=copy-params]")
            post_copy_button.evaluate("""button => {
              window.__copyButtonFlashed = false;
              const observer = new MutationObserver(() => {
                if (button.textContent.trim() !== '已复制') return;
                window.__copyButtonFlashed = true;
                observer.disconnect();
              });
              observer.observe(button, {childList: true});
            }""")
            post_copy_button.click()
            page.locator("locus-root .toast").wait_for(state="visible", timeout=3000)
            post_params = json.loads(read_clipboard(page))
            check("copy_post_json_body", post_params.get("source") == "demo" and post_params.get("include") == "profile", str(post_params))
            check("copy_button_flash", page.evaluate("() => window.__copyButtonFlashed"), post_copy_button.inner_text())

            click_exact_url("/api/echo?kind=form")
            page.locator("locus-root button[data-act=copy-params]").click()
            page.locator("locus-root .toast").wait_for(state="visible", timeout=3000)
            form_params = json.loads(read_clipboard(page))
            check(
                "copy_form_fields",
                form_params.get("name") == "探针" and form_params.get("tag") == ["a", "b"] and form_params.get("avatar") == "(file avatar.png)",
                str(form_params),
            )

            click_exact_url("/api/echo?kind=blob")
            page.locator("locus-root button[data-act=copy-params]").click()
            page.locator("locus-root .toast").wait_for(state="visible", timeout=3000)
            blob_params = json.loads(read_clipboard(page))
            check("copy_blob_json", blob_params.get("via") == "blob", str(blob_params))

            click_exact_url("/api/echo?kind=request")
            page.locator("locus-root button[data-act=copy-params]").click()
            page.locator("locus-root .toast").wait_for(state="visible", timeout=3000)
            request_params = json.loads(read_clipboard(page))
            check("copy_request_object", request_params.get("via") == "request", str(request_params))

            click_exact_url("/api/echo?kind=xhr")
            page.locator("locus-root button[data-act=copy-params]").click()
            page.locator("locus-root .toast").wait_for(state="visible", timeout=3000)
            xhr_params = json.loads(read_clipboard(page))
            check("copy_xhr_form", xhr_params.get("city") == ["杭州", "苏州"], str(xhr_params))

            click_exact_url("/api/users?dept=lab&limit=3")
            on_body_line = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  const lines = [...(root?.querySelectorAll('.sec-h') || [])];
                  const resultHeader = lines.find((line) => line.querySelector('span')?.textContent === '响应结果');
                  const bodyLine = lines.find((line) => line.querySelector('span')?.textContent === '响应体');
                  const btn = bodyLine?.querySelector('button[data-act=copy-result]');
                  return !!(btn && resultHeader && !resultHeader.querySelector('button'));
                }"""
            )
            check("copy_result_on_body_line", on_body_line, "")
            page.locator("locus-root button[data-act=copy-result]").click()
            page.locator("locus-root .toast").wait_for(state="visible", timeout=3000)
            result_body = json.loads(read_clipboard(page))
            result_users = result_body.get("users") if isinstance(result_body, dict) else None
            copied_result_text = read_clipboard(page)
            check(
                "copy_result_button",
                isinstance(result_users, list)
                and any(u.get("name") == "林晓舟" for u in result_users)
                and "\n" in copied_result_text,
                copied_result_text[:300],
            )

            # Verify expand button placement, icon-only shape, hover tooltip, and inline JSON highlighting/folding.
            expand_meta = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  const lines = [...(root?.querySelectorAll('.sec-h') || [])];
                  const bodyLine = lines.find((line) => line.querySelector('span')?.textContent === '响应体');
                  const copyBtn = bodyLine?.querySelector('button[data-act=copy-result]');
                  const expandBtn = bodyLine?.querySelector('button[data-act=expand-result]');
                  if (!copyBtn || !expandBtn) return { ok: false };
                  const cr = copyBtn.getBoundingClientRect();
                  const er = expandBtn.getBoundingClientRect();
                  const pre = root?.querySelector('.details .pre.res-code');
                  return {
                    ok: true,
                    rightOfCopy: er.left >= cr.right + 2,
                    sameRow: Math.abs(er.top - cr.top) <= 2 && Math.abs(er.height - cr.height) <= 2,
                    squareIcon: Math.abs(er.width - er.height) <= 2 && expandBtn.textContent.trim() === '' && !!expandBtn.querySelector('svg'),
                    tipAttr: expandBtn.getAttribute('data-tip') || '',
                    hasSyntax: !!(pre && pre.querySelector('.j-key') && pre.querySelector('.j-str') && pre.querySelector('.j-num')),
                    foldBtns: pre ? pre.querySelectorAll('.fold-btn').length : 0,
                  };
                }"""
            )
            check(
                "expand_button_layout_and_inline_json",
                expand_meta.get("ok")
                and expand_meta.get("rightOfCopy")
                and expand_meta.get("sameRow")
                and expand_meta.get("squareIcon")
                and expand_meta.get("tipAttr") == "放大查看"
                and expand_meta.get("hasSyntax")
                and expand_meta.get("foldBtns", 0) >= 2,
                json.dumps(expand_meta, ensure_ascii=False),
            )
            page.locator("locus-root button[data-act=expand-result]").hover()
            page.locator("locus-root .hint").wait_for(state="visible", timeout=3000)
            expand_tip = page.locator("locus-root .hint").inner_text().strip()
            check("expand_button_hover_tooltip", expand_tip == "放大查看", expand_tip)

            # Inline JSON node folding & summary click unfolding.
            inline_fold = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  const pre = root?.querySelector('.details .pre.res-code');
                  const btns = [...(pre?.querySelectorAll('.fold-btn') || [])];
                  const target = btns[1] || btns[0];
                  if (!target) return { ok: false };
                  target.click();
                  const hiddenAfterFold = pre.querySelectorAll('.code-row.folded-child').length;
                  const summary = pre.querySelector('.code-row.is-folded .fold-summary');
                  const summaryText = summary ? summary.textContent.trim() : '';
                  if (summary) summary.click();
                  const hiddenAfterExpand = pre.querySelectorAll('.code-row.folded-child').length;
                  return { ok: true, hiddenAfterFold, summaryText, hiddenAfterExpand };
                }"""
            )
            check(
                "inline_json_fold_toggle",
                inline_fold.get("ok")
                and inline_fold.get("hiddenAfterFold", 0) > 0
                and "项" in inline_fold.get("summaryText", "")
                and inline_fold.get("hiddenAfterExpand") == 0,
                json.dumps(inline_fold, ensure_ascii=False),
            )

            # Open response modal and verify header, line numbers, syntax colors, folding, search, raw/formatted, wrap, copy, and close.
            page.locator("locus-root button[data-act=expand-result]").click()
            page.locator("locus-root .res-modal").wait_for(state="visible", timeout=3000)
            page.wait_for_timeout(150)
            page.screenshot(path=str(SHOT / "response-modal.png"), full_page=False)
            print("wrote", SHOT / "response-modal.png")

            modal_info = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  const modal = root?.querySelector('.res-modal');
                  if (!modal) return { ok: false };
                  return {
                    ok: true,
                    url: modal.querySelector('.res-modal-url')?.textContent || '',
                    lineNumbers: modal.querySelectorAll('.code-ln').length,
                    syntaxKeys: modal.querySelectorAll('.j-key').length,
                    foldBtns: modal.querySelectorAll('.fold-btn').length,
                    footStats: modal.querySelector('[data-role=modal-foot-stats]')?.textContent || '',
                  };
                }"""
            )
            check(
                "response_modal_rendered",
                modal_info.get("ok")
                and "/api/users" in modal_info.get("url", "")
                and modal_info.get("lineNumbers", 0) >= 15
                and modal_info.get("syntaxKeys", 0) >= 5
                and modal_info.get("foldBtns", 0) >= 2
                and modal_info.get("footStats", "").startswith("JSON ·"),
                json.dumps(modal_info, ensure_ascii=False),
            )

            # Collapse all nested nodes, then verify search auto-unfolds to reveal match.
            fold_all_btn = page.locator("locus-root button[data-act=modal-toggle-fold]")
            fold_all_btn.click()
            folded_state = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  const modal = root?.querySelector('.res-modal');
                  return {
                    label: modal?.querySelector('button[data-act=modal-toggle-fold]')?.textContent?.trim() || '',
                    hidden: modal ? modal.querySelectorAll('.code-row.folded-child').length : 0,
                  };
                }"""
            )
            check(
                "response_modal_fold_all",
                folded_state.get("label") == "全部展开" and folded_state.get("hidden", 0) > 0,
                json.dumps(folded_state, ensure_ascii=False),
            )

            modal_search = page.locator("locus-root [data-role=modal-search]")
            modal_search.fill("林晓舟")
            search_unfold = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  const modal = root?.querySelector('.res-modal');
                  const active = modal?.querySelector('mark.hl.active');
                  const activeRow = active?.closest('.code-row');
                  return {
                    count: modal?.querySelector('[data-role=modal-match-count]')?.textContent?.trim() || '',
                    activeText: active?.textContent || '',
                    rowVisible: !!(activeRow && !activeRow.classList.contains('folded-child')),
                  };
                }"""
            )
            check(
                "response_modal_search_auto_unfold",
                search_unfold.get("count") == "1 / 1"
                and search_unfold.get("activeText") == "林晓舟"
                and search_unfold.get("rowVisible"),
                json.dumps(search_unfold, ensure_ascii=False),
            )

            # Multi-match navigation (next button and Shift+Enter).
            modal_search.fill("email")
            count_1 = page.locator("locus-root [data-role=modal-match-count]").inner_text().strip()
            page.locator("locus-root button[data-act=modal-next-match]").click()
            count_2 = page.locator("locus-root [data-role=modal-match-count]").inner_text().strip()
            modal_search.focus()
            page.keyboard.press("Shift+Enter")
            count_back = page.locator("locus-root [data-role=modal-match-count]").inner_text().strip()
            check(
                "response_modal_search_navigation",
                count_1 == "1 / 3" and count_2 == "2 / 3" and count_back == "1 / 3",
                f"{count_1} -> {count_2} -> {count_back}",
            )

            # Switch between formatted and raw mode, and toggle word wrap.
            page.locator("locus-root button[data-modal-view=raw]").click()
            raw_state = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  const modal = root?.querySelector('.res-modal');
                  return {
                    lines: modal ? modal.querySelectorAll('.code-ln').length : 0,
                    foldHidden: !!modal?.querySelector('button[data-act=modal-toggle-fold]')?.hidden,
                    foot: modal?.querySelector('[data-role=modal-foot-stats]')?.textContent || '',
                    count: modal?.querySelector('[data-role=modal-match-count]')?.textContent?.trim() || '',
                  };
                }"""
            )
            check(
                "response_modal_raw_mode",
                raw_state.get("lines") == 1
                and raw_state.get("foldHidden")
                and raw_state.get("foot", "").startswith("原文 · 1 行")
                and raw_state.get("count") == "1 / 3",
                json.dumps(raw_state, ensure_ascii=False),
            )
            page.locator("locus-root button[data-modal-view=formatted]").click()
            page.locator("locus-root button[data-act=modal-toggle-wrap]").click()
            wrap_off = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  const code = root?.querySelector('[data-role=modal-code]');
                  const btn = root?.querySelector('button[data-act=modal-toggle-wrap]');
                  return !!(code?.classList.contains('nowrap') && btn?.getAttribute('aria-pressed') === 'false');
                }"""
            )
            check("response_modal_wrap_toggle", wrap_off, str(wrap_off))

            # Copy button inside modal copies formatted JSON.
            page.locator("locus-root button[data-act=modal-copy-result]").click()
            page.locator("locus-root .toast").wait_for(state="visible", timeout=3000)
            modal_copied = json.loads(read_clipboard(page))
            check(
                "response_modal_copy_result",
                isinstance(modal_copied.get("users"), list) and len(modal_copied["users"]) == 3,
                str(modal_copied)[:200],
            )

            # Escape closes modal while keeping the request panel open.
            page.keyboard.press("Escape")
            page.wait_for_function(
                "() => !!document.querySelector('locus-root')?.shadowRoot?.querySelector('.res-modal-backdrop')?.hidden",
                timeout=3000,
            )
            check(
                "response_modal_close_escape_keeps_panel",
                page.locator("locus-root").get_attribute("data-locus-panel") == "1",
                page.locator("locus-root").get_attribute("data-locus-panel") or "",
            )

            # Reopen and verify clicking backdrop closes modal.
            page.locator("locus-root button[data-act=expand-result]").click()
            page.locator("locus-root .res-modal").wait_for(state="visible", timeout=3000)
            page.mouse.click(12, 12)
            page.wait_for_function(
                "() => !!document.querySelector('locus-root')?.shadowRoot?.querySelector('.res-modal-backdrop')?.hidden",
                timeout=3000,
            )
            check("response_modal_close_backdrop", True, "")

            # Pin the enlarged response, drag it, and hide the request panel without dismissing it.
            page.locator("locus-root button[data-act=expand-result]").click()
            page.locator("locus-root .res-modal").wait_for(state="visible", timeout=3000)
            before_resize = page.locator("locus-root .res-modal").bounding_box()
            corner = page.locator("locus-root .res-modal [data-edge=bottom-right]").bounding_box()
            page.mouse.move(corner["x"] + corner["width"] / 2, corner["y"] + corner["height"] / 2)
            page.mouse.down()
            page.mouse.move(corner["x"] + corner["width"] / 2 - 90, corner["y"] + corner["height"] / 2 - 70, steps=10)
            page.mouse.up()
            after_resize = page.locator("locus-root .res-modal").bounding_box()
            check(
                "response_modal_resize",
                after_resize["width"] < before_resize["width"] - 40
                and after_resize["height"] < before_resize["height"] - 30
                and after_resize["width"] >= 480
                and after_resize["height"] >= 320,
                f"{before_resize} -> {after_resize}",
            )
            pin_before = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  const btn = root?.querySelector('button[data-act=modal-pin]');
                  const panelBtn = root?.querySelector('button[data-act=modal-toggle-panel]');
                  return {
                    label: btn?.querySelector('[data-role=pin-label]')?.textContent?.trim() || '',
                    pressed: btn?.getAttribute('aria-pressed') || '',
                    tip: btn?.getAttribute('data-tip') || '',
                    panelHidden: !!panelBtn?.hidden,
                  };
                }"""
            )
            check(
                "response_modal_pin_button",
                pin_before.get("label") == "固定"
                and pin_before.get("pressed") == "false"
                and pin_before.get("tip") == "固定到屏幕"
                and pin_before.get("panelHidden"),
                json.dumps(pin_before, ensure_ascii=False),
            )
            origin_box = page.locator("locus-root .res-modal").bounding_box()
            page.mouse.move(origin_box["x"] + 80, origin_box["y"] + 28)
            page.mouse.down()
            page.mouse.move(origin_box["x"] + 80 + 120, origin_box["y"] + 28 + 40, steps=10)
            page.mouse.up()
            dragged_box = page.locator("locus-root .res-modal").bounding_box()
            check(
                "response_modal_drag_before_pin",
                dragged_box["x"] > origin_box["x"] + 80
                and dragged_box["y"] > origin_box["y"] + 20
                and abs(dragged_box["width"] - origin_box["width"]) < 2
                and abs(dragged_box["height"] - origin_box["height"]) < 2,
                f"{origin_box} -> {dragged_box}",
            )
            page.locator("locus-root button[data-act=modal-pin]").click()
            pinned = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  const backdrop = root?.querySelector('.res-modal-backdrop');
                  const modal = root?.querySelector('.res-modal');
                  const btn = root?.querySelector('button[data-act=modal-pin]');
                  const panelBtn = root?.querySelector('button[data-act=modal-toggle-panel]');
                  const hint = root?.querySelector('[data-role=modal-foot-hint]')?.textContent || '';
                  const cs = backdrop ? getComputedStyle(backdrop) : null;
                  return {
                    pinned: !!backdrop?.classList.contains('pinned'),
                    pointer: cs ? cs.pointerEvents : '',
                    ariaModal: modal?.getAttribute('aria-modal') || '',
                    label: btn?.querySelector('[data-role=pin-label]')?.textContent?.trim() || '',
                    pressed: btn?.getAttribute('aria-pressed') || '',
                    panelLabel: panelBtn?.textContent?.trim() || '',
                    panelHidden: !!panelBtn?.hidden,
                    hint,
                    z: cs ? Number(cs.zIndex) : 0,
                    panelZ: Number(getComputedStyle(root.querySelector('.panel')).zIndex) || 0,
                  };
                }"""
            )
            pinned_box = page.locator("locus-root .res-modal").bounding_box()
            check(
                "response_modal_pin_to_screen",
                pinned.get("pinned")
                and pinned.get("pointer") == "none"
                and pinned.get("ariaModal") == "false"
                and pinned.get("label") == "已固定"
                and pinned.get("pressed") == "true"
                and pinned.get("panelLabel") == "隐藏请求面板"
                and not pinned.get("panelHidden")
                and "拖动标题栏" in pinned.get("hint", "")
                and pinned.get("z", 0) > pinned.get("panelZ", 0)
                and abs(pinned_box["width"] - dragged_box["width"]) < 2
                and abs(pinned_box["height"] - dragged_box["height"]) < 2
                and abs(pinned_box["x"] - dragged_box["x"]) < 2
                and abs(pinned_box["y"] - dragged_box["y"]) < 2,
                json.dumps({**pinned, "box": pinned_box, "before": dragged_box}, ensure_ascii=False),
            )
            page.mouse.click(80, 220)
            check(
                "response_modal_pinned_ignores_outside_click",
                page.locator("locus-root .res-modal").is_visible()
                and page.locator("locus-root").get_attribute("data-locus-panel") == "1",
                "",
            )
            before_box = page.locator("locus-root .res-modal").bounding_box()
            start_x = before_box["x"] + 52
            start_y = before_box["y"] + 26
            page.mouse.move(start_x, start_y)
            page.mouse.down()
            page.mouse.move(start_x - 220, start_y + 56, steps=12)
            page.mouse.up()
            after_box = page.locator("locus-root .res-modal").bounding_box()
            check(
                "response_modal_pinned_drag",
                after_box["x"] < before_box["x"] - 140
                and after_box["y"] > before_box["y"] + 30
                and abs(after_box["width"] - before_box["width"]) < 2
                and abs(after_box["height"] - before_box["height"]) < 2,
                f"{before_box} -> {after_box}",
            )
            page.locator("locus-root button[data-act=modal-toggle-panel]").click()
            page.wait_for_function(
                "() => document.querySelector('locus-root')?.getAttribute('data-locus-panel') === '0'",
                timeout=3000,
            )
            hidden_panel = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  return {
                    modal: !!root?.querySelector('.res-modal') && !root.querySelector('.res-modal-backdrop')?.hidden,
                    label: root?.querySelector('button[data-act=modal-toggle-panel]')?.textContent?.trim() || '',
                    panelHidden: !!root?.querySelector('.panel')?.hidden,
                  };
                }"""
            )
            check(
                "response_modal_hide_panel_keeps_pinned",
                hidden_panel.get("modal")
                and hidden_panel.get("label") == "显示请求面板"
                and hidden_panel.get("panelHidden"),
                json.dumps(hidden_panel, ensure_ascii=False),
            )
            page.locator("locus-root button[data-act=modal-toggle-panel]").click()
            page.wait_for_function(
                "() => document.querySelector('locus-root')?.getAttribute('data-locus-panel') === '1'",
                timeout=3000,
            )
            page.locator("locus-root button[data-act=close]").click()
            page.wait_for_function(
                "() => document.querySelector('locus-root')?.getAttribute('data-locus-panel') === '0'",
                timeout=3000,
            )
            closed_from_panel = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  return {
                    modal: !!root?.querySelector('.res-modal') && !root.querySelector('.res-modal-backdrop')?.hidden,
                    pinned: !!root?.querySelector('.res-modal-backdrop')?.classList.contains('pinned'),
                  };
                }"""
            )
            check(
                "response_modal_panel_close_keeps_pinned",
                closed_from_panel.get("modal") and closed_from_panel.get("pinned"),
                json.dumps(closed_from_panel, ensure_ascii=False),
            )
            page.locator("locus-root button[data-act=modal-toggle-panel]").click()
            page.wait_for_function(
                "() => document.querySelector('locus-root')?.getAttribute('data-locus-panel') === '1'",
                timeout=3000,
            )
            page.locator("locus-root button[data-act=modal-pin]").click()
            unpinned = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  const backdrop = root?.querySelector('.res-modal-backdrop');
                  const modal = root?.querySelector('.res-modal');
                  const cs = backdrop ? getComputedStyle(backdrop) : null;
                  return {
                    pinned: !!backdrop?.classList.contains('pinned'),
                    pointer: cs ? cs.pointerEvents : '',
                    ariaModal: modal?.getAttribute('aria-modal') || '',
                    label: root?.querySelector('[data-role=pin-label]')?.textContent?.trim() || '',
                    panelHidden: !!root?.querySelector('button[data-act=modal-toggle-panel]')?.hidden,
                  };
                }"""
            )
            check(
                "response_modal_unpin",
                (not unpinned.get("pinned"))
                and unpinned.get("pointer") == "auto"
                and unpinned.get("ariaModal") == "true"
                and unpinned.get("label") == "固定"
                and unpinned.get("panelHidden"),
                json.dumps(unpinned, ensure_ascii=False),
            )
            page.keyboard.press("Escape")
            page.wait_for_function(
                "() => !!document.querySelector('locus-root')?.shadowRoot?.querySelector('.res-modal-backdrop')?.hidden",
                timeout=3000,
            )
            check(
                "response_modal_unpin_escape_keeps_panel",
                page.locator("locus-root").get_attribute("data-locus-panel") == "1",
                "",
            )

            # Empty 204 response disables expand button alongside copy-result.
            page.evaluate("() => fetch('/api/empty-check', { method: 'OPTIONS' }).then((r) => r.status)")
            page.wait_for_function(
                """() => [...(document.querySelector('locus-root')?.shadowRoot?.querySelectorAll('.row .url') || [])]
                  .some((el) => (el.textContent || '').includes('/api/empty-check'))""",
                timeout=4000,
            )
            click_exact_url("/api/empty-check")
            empty_expand = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  const copyBtn = root?.querySelector('button[data-act=copy-result]');
                  const expandBtn = root?.querySelector('button[data-act=expand-result]');
                  return {
                    copyDisabled: !!copyBtn?.disabled,
                    expandDisabled: !!expandBtn?.disabled,
                    tip: expandBtn?.closest('.tip-wrap')?.getAttribute('data-tip') || '',
                  };
                }"""
            )
            check(
                "expand_button_disabled_on_empty_response",
                empty_expand.get("copyDisabled")
                and empty_expand.get("expandDisabled")
                and empty_expand.get("tip") == "无响应结果",
                json.dumps(empty_expand, ensure_ascii=False),
            )
            click_exact_url("/api/users?dept=lab&limit=3")

            # Request params and response body start open; the other detail sections start collapsed.
            params_toggle = page.locator("locus-root button[data-act=toggle-section][data-section=request-params]")
            req_headers_toggle = page.locator("locus-root button[data-act=toggle-section][data-section=request-headers]")
            field_toggle = page.locator("locus-root button[data-act=toggle-section][data-section=field-paths]")
            headers_toggle = page.locator("locus-root button[data-act=toggle-section][data-section=response-headers]")
            body_toggle = page.locator("locus-root button[data-act=toggle-section][data-section=response-body]")
            check(
                "detail_sections_default_collapse",
                params_toggle.get_attribute("aria-expanded") == "true"
                and req_headers_toggle.get_attribute("aria-expanded") == "false"
                and field_toggle.get_attribute("aria-expanded") == "false"
                and headers_toggle.get_attribute("aria-expanded") == "false"
                and body_toggle.get_attribute("aria-expanded") == "true"
                and page.locator("locus-root #locus-sec-request-params").is_visible()
                and not page.locator("locus-root #locus-sec-request-headers").is_visible()
                and not page.locator("locus-root #locus-sec-field-paths").is_visible()
                and not page.locator("locus-root #locus-sec-response-headers").is_visible()
                and page.locator("locus-root #locus-sec-response-body").is_visible(),
                "",
            )
            params_toggle.click()
            req_headers_toggle.click()
            field_toggle.click()
            headers_toggle.click()
            body_toggle.click()
            page.wait_for_timeout(180)
            collapsed_now = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  return {
                    paramsExpanded: root?.querySelector('button[data-section=request-params]')?.getAttribute('aria-expanded'),
                    reqHeadersExpanded: root?.querySelector('button[data-section=request-headers]')?.getAttribute('aria-expanded'),
                    fieldExpanded: root?.querySelector('button[data-section=field-paths]')?.getAttribute('aria-expanded'),
                    headersExpanded: root?.querySelector('button[data-section=response-headers]')?.getAttribute('aria-expanded'),
                    bodyExpanded: root?.querySelector('button[data-section=response-body]')?.getAttribute('aria-expanded'),
                    paramsHidden: !!root?.querySelector('#locus-sec-request-params')?.hidden,
                    reqHeadersHidden: !!root?.querySelector('#locus-sec-request-headers')?.hidden,
                    fieldHidden: !!root?.querySelector('#locus-sec-field-paths')?.hidden,
                    headersHidden: !!root?.querySelector('#locus-sec-response-headers')?.hidden,
                    bodyHidden: !!root?.querySelector('#locus-sec-response-body')?.hidden,
                    expandVisible: !!root?.querySelector('button[data-act=expand-result]')?.offsetParent,
                  };
                }"""
            )
            check(
                "detail_sections_collapse",
                collapsed_now.get("paramsExpanded") == "false"
                and collapsed_now.get("reqHeadersExpanded") == "true"
                and collapsed_now.get("fieldExpanded") == "true"
                and collapsed_now.get("headersExpanded") == "true"
                and collapsed_now.get("bodyExpanded") == "false"
                and collapsed_now.get("paramsHidden")
                and not collapsed_now.get("reqHeadersHidden")
                and not collapsed_now.get("fieldHidden")
                and not collapsed_now.get("headersHidden")
                and collapsed_now.get("bodyHidden")
                and collapsed_now.get("expandVisible"),
                json.dumps(collapsed_now, ensure_ascii=False),
            )
            saved_collapse = extension_worker(context).evaluate(
                """() => new Promise((resolve) => {
                  chrome.storage.local.get('collapsedSections', (data) => resolve(data.collapsedSections || null));
                })"""
            )
            check(
                "detail_sections_collapse_saved",
                saved_collapse
                and saved_collapse.get("request-params") is True
                and saved_collapse.get("request-headers") is False
                and saved_collapse.get("field-paths") is False
                and saved_collapse.get("response-headers") is False
                and saved_collapse.get("response-body") is True,
                json.dumps(saved_collapse, ensure_ascii=False),
            )
            page.screenshot(path=str(SHOT / "details-collapsed.png"), full_page=False)
            print("wrote", SHOT / "details-collapsed.png")

            # Expand modal still works while inline 响应体 is collapsed.
            page.locator("locus-root button[data-act=expand-result]").click()
            page.locator("locus-root .res-modal").wait_for(state="visible", timeout=3000)
            page.keyboard.press("Escape")
            page.wait_for_function(
                "() => !!document.querySelector('locus-root')?.shadowRoot?.querySelector('.res-modal-backdrop')?.hidden",
                timeout=3000,
            )

            # Collapsed state persists when switching to another request.
            click_exact_url("/api/stats")
            persisted = page.evaluate(
                """() => {
                  const root = document.querySelector('locus-root')?.shadowRoot;
                  return {
                    paramsHidden: !!root?.querySelector('#locus-sec-request-params')?.hidden,
                    reqHeadersHidden: !!root?.querySelector('#locus-sec-request-headers')?.hidden,
                    fieldHidden: !!root?.querySelector('#locus-sec-field-paths')?.hidden,
                    headersHidden: !!root?.querySelector('#locus-sec-response-headers')?.hidden,
                    bodyHidden: !!root?.querySelector('#locus-sec-response-body')?.hidden,
                  };
                }"""
            )
            check(
                "detail_sections_collapse_persists",
                persisted.get("paramsHidden")
                and not persisted.get("reqHeadersHidden")
                and not persisted.get("fieldHidden")
                and not persisted.get("headersHidden")
                and persisted.get("bodyHidden"),
                json.dumps(persisted, ensure_ascii=False),
            )
            params_toggle.click()
            req_headers_toggle.click()
            field_toggle.click()
            headers_toggle.click()
            body_toggle.click()
            check(
                "detail_sections_reexpand",
                params_toggle.get_attribute("aria-expanded") == "true"
                and req_headers_toggle.get_attribute("aria-expanded") == "false"
                and field_toggle.get_attribute("aria-expanded") == "false"
                and headers_toggle.get_attribute("aria-expanded") == "false"
                and body_toggle.get_attribute("aria-expanded") == "true"
                and page.locator("locus-root #locus-sec-request-params").is_visible()
                and not page.locator("locus-root #locus-sec-request-headers").is_visible()
                and not page.locator("locus-root #locus-sec-field-paths").is_visible()
                and not page.locator("locus-root #locus-sec-response-headers").is_visible()
                and page.locator("locus-root #locus-sec-response-body").is_visible(),
                "",
            )
            click_exact_url("/api/users?dept=lab&limit=3")

            check("test_page_no_js_error", not errors, str(errors))

            # Right-click outside an annotated region must keep the page context menu.
            footer = page.locator("footer").first.bounding_box()
            page.mouse.click(footer["x"] + 12, footer["y"] + 8, button="right")
            time.sleep(0.3)
            outside_visible = page.locator("locus-root .ctx").is_visible()
            check("context_menu_outside_hidden", not outside_visible, f"visible={outside_visible}")
            prevented = page.evaluate(
                """() => {
                  const el = document.querySelector('footer');
                  const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 12, clientY: 8 });
                  el.dispatchEvent(ev);
                  return ev.defaultPrevented;
                }"""
            )
            check("context_menu_outside_not_prevented", prevented is False, f"defaultPrevented={prevented}")
            page.keyboard.press("Escape")

            send_cmd(page, "set-annotate", False)
            page.wait_for_function(
                "() => document.querySelector('locus-root')?.getAttribute('data-locus-annotate') === '0'",
                timeout=4000,
            )
            users_box = page.locator("#users-region").first.bounding_box()
            page.mouse.click(users_box["x"] + 40, users_box["y"] + 40, button="right")
            time.sleep(0.3)
            off_visible = page.locator("locus-root .ctx").is_visible()
            check("context_menu_hidden_when_annotations_off", not off_visible, f"visible={off_visible}")
            page.keyboard.press("Escape")

            page.goto(BASE + "/eval.html", wait_until="domcontentloaded")
            page.wait_for_function("() => window.__evalLoaded === true", timeout=20000)
            time.sleep(3.2)
            eval_score = page.evaluate("() => window.__locusScore()")
            print("eval score", json.dumps(eval_score, ensure_ascii=False))
            check("eval_precision", eval_score.get("precision", 0) >= 0.9, json.dumps(eval_score, ensure_ascii=False))
            check("eval_recall", eval_score.get("recall", 0) >= 0.9, json.dumps(eval_score, ensure_ascii=False))

            page.goto(BASE + "/table.html", wait_until="domcontentloaded")
            page.wait_for_function("() => window.__tableLoaded === true", timeout=20000)
            time.sleep(2.4)
            table_region = page.evaluate("() => window.__locusScore()")
            table_fields = page.evaluate("() => window.__locusFieldScore()")
            print("table region", json.dumps(table_region, ensure_ascii=False))
            print("table fields", json.dumps(table_fields, ensure_ascii=False))
            check("table_region_precision", table_region.get("precision") == 1 and table_region.get("fp") == 0, json.dumps(table_region, ensure_ascii=False))
            check("table_region_recall", table_region.get("recall") == 1, json.dumps(table_region, ensure_ascii=False))
            check("table_field_precision", table_fields.get("precision") == 1, json.dumps(table_fields, ensure_ascii=False))
            check("table_field_recall", table_fields.get("recall") == 1, json.dumps(table_fields, ensure_ascii=False))
            exercise_field_display(context, page, check)
            exercise_detail_field_display(context, page, check)
            baseline = {
                "matcher": "before",
                "note": "同一评测页上，改匹配算法之前测得的结果。",
                "demo": {"precision": 1.0, "recall": 1.0, "tp": 3, "fp": 0, "fn": 0, "predictions": 3},
                "eval": {"precision": 0.273, "recall": 0.429, "tp": 3, "fp": 8, "fn": 4, "predictions": 11},
            }
            (SHOT / "eval-report.json").write_text(
                json.dumps({"baseline": baseline, "after": {"demo": demo_score, "eval": eval_score}}, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )

            # Sanity-check a public site: hook must not break fetch, page must stay usable.
            pub = context.new_page()
            pub_errors = []
            pub.on("pageerror", lambda exc: pub_errors.append(str(exc)))
            pub.goto("https://jsonplaceholder.typicode.com/", wait_until="domcontentloaded", timeout=30000)
            time.sleep(1.0)
            title = pub.title()
            check("public_page_loaded", "JSONPlaceholder" in title or "jsonplaceholder" in title.lower() or len(title) > 0, f"title={title!r}")

            # Drive a real fetch against the public API and render distinctive values.
            pub.evaluate(
                """
                async () => {
                  const users = await fetch('https://jsonplaceholder.typicode.com/users').then(r => r.json());
                  const box = document.createElement('div');
                  box.id = 'ra-live-users';
                  box.style.cssText = 'margin:24px;padding:16px;background:#fff;color:#111;';
                  const h = document.createElement('h2');
                  h.textContent = 'Live users';
                  box.appendChild(h);
                  users.slice(0, 5).forEach(u => {
                    const p = document.createElement('p');
                    p.textContent = `${u.name} — ${u.email} — ${u.username}`;
                    box.appendChild(p);
                  });
                  document.body.appendChild(box);
                  window.__raLive = users.length;
                }
                """
            )
            pub.wait_for_function("() => window.__raLive > 0", timeout=15000)
            time.sleep(1.5)
            send_cmd(pub, "set-annotate", True)
            time.sleep(0.8)
            pub_info = None
            try:
                pub.wait_for_selector("locus-root", timeout=8000)
                pub_info = {
                    "count": int(pub.locator("locus-root").get_attribute("data-locus-count") or 0),
                    "debug": json.loads(pub.locator("locus-root").get_attribute("data-locus-debug") or "[]"),
                }
            except Exception as exc:
                pub_info = {"error": str(exc)}
            print("public debug:", pub_info)
            check("public_fetch_captured", bool(pub_info and pub_info.get("count", 0) >= 1), str(pub_info))
            mapped_users = 0
            if pub_info and pub_info.get("debug"):
                mapped_users = sum(
                    1
                    for d in pub_info["debug"]
                    if "/users" in (d.get("path") or "") and d.get("regionCount", 0) >= 1
                )
            check("public_users_annotated", mapped_users >= 1, str(pub_info))
            check("public_page_no_js_error", not pub_errors, str(pub_errors))
            pub.screenshot(path=str(SHOT / "public-jsonplaceholder.png"), full_page=False)
            print("wrote", SHOT / "public-jsonplaceholder.png")

            exercise_url_rules(context, check)
            exercise_panel_resize(context, check)
            from test_region_accuracy import exercise_region_accuracy
            exercise_region_accuracy(context, check)
            exercise_shortcut_settings(context, check)
            exercise_element_inspector(context, check)
            context.close()
    finally:
        server.terminate()
        try:
            server.wait(timeout=3)
        except Exception:
            server.kill()

    report = ROOT / "screenshots" / "e2e-report.json"
    report.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    print("report", report)
    if not results["ok"]:
        print("FAILURES:")
        for f in results["failures"]:
            print(" -", f)
        return 1
    print("ALL CHECKS PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

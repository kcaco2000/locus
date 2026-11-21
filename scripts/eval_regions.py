#!/usr/bin/env python3
"""Score region precision/recall on the demo page and the eval page."""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_e2e import launch_context, start_server  # noqa: E402

from playwright.sync_api import sync_playwright


def score_page(page, path: str, ready: str, settle: float) -> dict:
    page.goto(path, wait_until="domcontentloaded")
    page.wait_for_function(ready, timeout=20000)
    time.sleep(settle)
    page.wait_for_selector("locus-root", timeout=15000)
    err = page.evaluate("() => document.querySelector('locus-root')?.getAttribute('data-locus-match-error') || ''")
    if err:
        print("MATCH ERROR", path, err[:1500])
    return page.evaluate("() => window.__locusScore()")


def main() -> int:
    server = start_server()
    try:
        with sync_playwright() as p:
            context = launch_context(p)
            page = context.new_page()
            demo = score_page(page, "http://127.0.0.1:8765/", "() => window.__demoLoaded === true", 2.2)
            ev = score_page(page, "http://127.0.0.1:8765/eval.html", "() => window.__evalLoaded === true", 3.2)
            context.close()
    finally:
        server.terminate()
        try:
            server.wait(timeout=3)
        except Exception:
            server.kill()
    report = {"demo": demo, "eval": ev}
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

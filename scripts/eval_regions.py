#!/usr/bin/env python3
"""Score region precision/recall on the demo page and the eval page via ego-lite (ego-browser)."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PORT = int(os.environ.get("RA_TEST_PORT", "8765"))
BASE = f"http://127.0.0.1:{PORT}"
RESULT_PREFIX = "__LOCUS_EVAL_RESULT__:"


def find_ego_browser() -> str:
    found = shutil.which("ego-browser")
    if found:
        return found
    fallback = Path.home() / ".local" / "bin" / "ego-browser"
    if fallback.is_file() and os.access(fallback, os.X_OK):
        return str(fallback)
    raise RuntimeError(
        "未找到 ego-browser 命令。请先安装并完成 ego-lite 引导（确保 ~/.local/bin 在 PATH 中）。"
    )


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
            urllib.request.urlopen(BASE + "/", timeout=0.4)
            return proc
        except Exception:
            time.sleep(0.15)
    proc.terminate()
    raise RuntimeError("test server did not become ready")


def build_ego_script(base_url: str) -> str:
    base_json = json.dumps(base_url)
    prefix_json = json.dumps(RESULT_PREFIX)
    return f"""
const BASE = {base_json};
const RESULT_PREFIX = {prefix_json};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const task = await taskSpace("locus eval regions");
try {{
  const page = task.page("p1");

  // Reload the unpacked Locus extension so evaluation always runs against the latest code.
  await page.goto("chrome://extensions/", {{ waitUntil: "domcontentloaded", timeout: 15000 }});
  await sleep(500);
  const reloaded = await page.evaluate(() => {{
    const mgr = document.querySelector("extensions-manager");
    const list = mgr?.shadowRoot?.querySelector("extensions-item-list");
    const items = list?.shadowRoot?.querySelectorAll("extensions-item") || [];
    for (const item of items) {{
      const name = item.shadowRoot?.querySelector("#name")?.textContent?.trim() || "";
      if (name === "Locus") {{
        const btn = item.shadowRoot?.querySelector("#dev-reload-button");
        if (btn) btn.click();
        return {{ found: true, clicked: !!btn }};
      }}
    }}
    return {{ found: false, clicked: false }};
  }});
  if (reloaded.clicked) await sleep(800);

  async function scorePage(url, readyKey, settleMs) {{
    const sep = url.includes("?") ? "&" : "?";
    await page.goto(url + sep + "_=" + Date.now(), {{ waitUntil: "domcontentloaded", timeout: 20000 }});
    await page.waitForFunction((key) => window[key] === true, readyKey, {{ timeout: 20000 }});
    await sleep(settleMs);
    try {{
      await page.waitForSelector("locus-root", {{ state: "attached", timeout: 15000 }});
    }} catch (err) {{
      throw new Error(
        `页面 ${{url}} 未检测到 locus-root，请确认已在 ego-lite 的 chrome://extensions 加载并启用 locus/ 扩展。原始错误: ${{err && err.message ? err.message : String(err)}}`
      );
    }}
    const matchError = await page.evaluate(
      () => document.querySelector("locus-root")?.getAttribute("data-locus-match-error") || ""
    );
    if (matchError) {{
      console.error("MATCH ERROR", url, matchError.slice(0, 1500));
    }}
    return await page.evaluate(() => window.__locusScore());
  }}

  const demo = await scorePage(BASE + "/", "__demoLoaded", 2200);
  const ev = await scorePage(BASE + "/eval.html", "__evalLoaded", 3200);
  console.log(RESULT_PREFIX + JSON.stringify({{ demo, eval: ev }}));
}} finally {{
  await task.finish({{ keep: [] }});
}}
""".strip()


def run_eval_in_ego(ego_bin: str) -> dict:
    script = build_ego_script(BASE)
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
            report = json.loads(line[len(RESULT_PREFIX) :])
    for line in proc.stderr.splitlines():
        if report is None and line.startswith(RESULT_PREFIX):
            report = json.loads(line[len(RESULT_PREFIX) :])
        else:
            remaining_stderr.append(line)

    if any(line.strip() for line in remaining_stderr):
        sys.stderr.write("\n".join(remaining_stderr).strip() + "\n")
    if proc.returncode != 0:
        if proc.stdout:
            sys.stderr.write(proc.stdout)
        raise RuntimeError(f"ego-browser 执行失败（退出码 {proc.returncode}）")
    if report is not None:
        return report
    raise RuntimeError(f"未从 ego-browser 输出中解析到评测结果:\n{proc.stdout}\n{proc.stderr}")


def main() -> int:
    ego_bin = find_ego_browser()
    server = start_server()
    try:
        report = run_eval_in_ego(ego_bin)
    finally:
        server.terminate()
        try:
            server.wait(timeout=3)
        except Exception:
            server.kill()
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

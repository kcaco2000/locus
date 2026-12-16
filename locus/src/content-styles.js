/**
 * Shadow DOM stylesheet for the Locus content script.
 */
(function (root) {
  "use strict";
  var app = root.__LocusApp || (root.__LocusApp = {});
  app.CSS = `
:host {
  all: initial;
  display: block !important;
  position: fixed !important;
  inset: 0 !important;
  width: 100vw !important;
  height: 100vh !important;
  pointer-events: none !important;
  z-index: 2147483646 !important;
  --ink: #f4f1ea;
  --muted: #a39e93;
  --line: rgba(255,255,255,.1);
  --surface: #14161c;
  --raised: #1c1f27;
  --sunken: #101218;
  --accent: #e85d04;
  --teal: #2ec4b6;
  font-family: "IBM Plex Sans", "Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif;
  color: var(--ink);
  line-height: 1.45;
  font-size: 13px;
}
* { box-sizing: border-box; }
.overlays { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.box {
  position: absolute;
  border: 1.5px solid var(--c, var(--accent));
  border-radius: 8px;
  box-shadow: 0 0 0 1px rgba(0,0,0,.55), inset 0 0 0 1px rgba(255,255,255,.22);
  background: color-mix(in srgb, var(--c, var(--accent)) 12%, transparent);
  pointer-events: none;
  transition: background .16s ease, box-shadow .16s ease;
}
.box.hot, .box.selected {
  background: color-mix(in srgb, var(--c, var(--accent)) 20%, transparent);
  box-shadow: 0 0 0 1px rgba(0,0,0,.55), 0 8px 22px color-mix(in srgb, var(--c, var(--accent)) 35%, transparent);
}
.box.selected { border-width: 2px; }
.box.low { border-style: dashed; }
.badges { position: absolute; top: -11px; left: 8px; display: flex; gap: 4px; pointer-events: none; }
.badge {
  min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px;
  background: var(--c, var(--accent)); color: #fff; font-size: 11px; font-weight: 700;
  display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
  border: 1px solid rgba(255,255,255,.45);
  box-shadow: 0 0 0 1px rgba(0,0,0,.5);
  font-variant-numeric: tabular-nums;
}
.tooltip, .ctx, .panel, .toast {
  background: var(--surface);
  color: var(--ink);
  border: 1px solid var(--line);
  box-shadow: 0 16px 40px rgba(0,0,0,.45), 0 0 0 1px rgba(0,0,0,.35);
}
.tooltip {
  position: absolute; pointer-events: none; max-width: 340px; border-radius: 10px;
  padding: 8px 10px; z-index: 3; font-size: 12px;
}
.tooltip .row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.tooltip .path { color: #d9d3c7; word-break: break-all; margin-top: 6px; font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 11px; }
.tooltip .meta { color: var(--muted); margin-top: 4px; }
.chip {
  display: inline-flex; align-items: center; justify-content: center; min-width: 36px;
  padding: 1px 6px; border-radius: 999px; font-size: 10px; font-weight: 700; letter-spacing: .04em;
  background: #2a2e38; color: #e7e2d8;
}
.chip.get, .chip.s2 { background: #0f6e68; color: #fff; }
.chip.post, .chip.s4 { background: #c45212; color: #fff; }
.chip.put, .chip.patch { background: #5a3d8a; color: #fff; }
.chip.delete, .chip.s5, .chip.fail { background: #8d2d32; color: #fff; }
.chip.s3 { background: #1d5f8a; color: #fff; }
.panel {
  --panel-fit-width: clamp(min(340px, 100vw), var(--panel-width, min(740px, calc(100vw - 16px))), 100vw);
  --panel-fit-height: clamp(min(280px, 100vh), var(--panel-height, min(700px, calc(100vh - 88px))), 100vh);
  position: absolute;
  width: var(--panel-fit-width); height: var(--panel-fit-height);
  left: clamp(0px, var(--panel-left, calc(100vw - var(--panel-fit-width) - 16px)), calc(100vw - var(--panel-fit-width)));
  top: clamp(0px, var(--panel-top, 64px), calc(100vh - var(--panel-fit-height)));
  pointer-events: auto; display: flex; flex-direction: column; z-index: 5;
  border-radius: 16px; overflow: hidden;
  --list-ratio: 0.4;
}
.panel[hidden], .tooltip[hidden], .hint[hidden], .ctx[hidden], .res-modal-backdrop[hidden],
.inspect-backdrop[hidden], .inspect-layer[hidden], .inspect-region[hidden], .inspect-box[hidden], .inspect-tip[hidden], .inspect-banner[hidden] { display: none !important; }
.inspect-backdrop {
  position: fixed; inset: 0; z-index: 6; pointer-events: auto; cursor: crosshair;
  background: transparent;
}
.inspect-layer { position: fixed; inset: 0; z-index: 7; pointer-events: none; overflow: hidden; }
.inspect-region {
  position: absolute; border: 1.5px dashed var(--ic, var(--accent)); border-radius: 8px;
  background: color-mix(in srgb, var(--ic, var(--accent)) 8%, transparent);
  box-shadow: 0 0 0 1px rgba(0,0,0,.35);
}
.inspect-region.active {
  border-style: solid; border-width: 2px;
  background: color-mix(in srgb, var(--ic, var(--accent)) 14%, transparent);
  box-shadow: 0 0 0 1px rgba(0,0,0,.45), 0 8px 22px color-mix(in srgb, var(--ic, var(--accent)) 28%, transparent);
}
.inspect-box {
  position: absolute; border-radius: 5px; pointer-events: none;
  transition: top .05s ease, left .05s ease, width .05s ease, height .05s ease;
}
.inspect-box.kind-field {
  border: 2px solid var(--teal);
  background: rgba(46,196,182,.18);
  box-shadow: 0 0 0 1px rgba(0,0,0,.5), 0 0 0 3px rgba(46,196,182,.22);
}
.inspect-box.kind-region {
  border: 1.5px solid var(--ic, var(--accent));
  background: color-mix(in srgb, var(--ic, var(--accent)) 14%, transparent);
  box-shadow: 0 0 0 1px rgba(0,0,0,.45);
}
.inspect-box.kind-none {
  border: 1.5px dashed rgba(217,211,199,.68);
  background: rgba(255,255,255,.06);
  box-shadow: 0 0 0 1px rgba(0,0,0,.45);
}
.inspect-tip {
  position: fixed; z-index: 8; pointer-events: none;
  min-width: 210px; max-width: min(360px, calc(100vw - 20px));
  padding: 9px 11px; border-radius: 11px; font-size: 12px;
  background: var(--surface); color: var(--ink);
  border: 1px solid rgba(255,255,255,.14);
  box-shadow: 0 16px 40px rgba(0,0,0,.55), 0 0 0 1px rgba(0,0,0,.4);
}
.itip-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.itip-dur { font-size: 11px; color: var(--muted); font-variant-numeric: tabular-nums; }
.itip-tag { font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 11.5px; color: #ddd6ca; }
.itip-badge {
  margin-left: auto; padding: 1px 6px; border-radius: 999px; font-size: 10px; font-weight: 650;
}
.itip-badge.field { background: rgba(46,196,182,.2); color: #7ef2e6; border: 1px solid rgba(46,196,182,.45); }
.itip-badge.region { background: rgba(232,93,4,.2); color: #ffc09a; border: 1px solid rgba(232,93,4,.45); }
.itip-badge.muted { background: rgba(255,255,255,.07); color: var(--muted); border: 1px solid var(--line); }
.itip-field {
  margin-top: 7px; padding: 5px 8px; border-radius: 7px;
  background: var(--sunken); border: 1px solid rgba(46,196,182,.35);
  font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 11.5px;
  display: flex; flex-direction: column; gap: 2px; word-break: break-all;
}
.itip-path { color: #7ef2e6; font-weight: 650; }
.itip-val { color: #e6e0d6; font-size: 11px; }
.itip-url {
  margin-top: 6px; font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 11px;
  color: #d9d3c7; word-break: break-all;
}
.itip-meta { margin-top: 4px; font-size: 11px; color: var(--muted); }
.itip-foot {
  margin-top: 6px; padding-top: 5px; border-top: 1px solid var(--line);
  font-size: 10.5px; color: var(--muted);
}
.inspect-banner {
  position: fixed; top: 14px; left: 50%; transform: translateX(-50%); z-index: 9;
  pointer-events: auto; display: inline-flex; align-items: center; gap: 10px;
  padding: 7px 10px 7px 14px; border-radius: 999px;
  background: var(--surface); color: var(--ink); font-size: 12px;
  border: 1px solid rgba(46,196,182,.55);
  box-shadow: 0 14px 36px rgba(0,0,0,.55), 0 0 0 1px rgba(0,0,0,.4);
}
.inspect-dot {
  width: 8px; height: 8px; border-radius: 999px; flex: none;
  background: var(--teal); box-shadow: 0 0 0 3px rgba(46,196,182,.25);
}
.inspect-banner-text { white-space: nowrap; color: #eee8de; }
.inspect-exit {
  appearance: none; height: 24px; padding: 0 10px; border-radius: 999px; cursor: pointer;
  border: 1px solid var(--line); background: var(--raised); color: var(--ink);
  font: inherit; font-size: 11px; white-space: nowrap;
  transition: background .12s ease, border-color .12s ease;
}
.inspect-exit:hover { background: rgba(232,93,4,.22); border-color: rgba(232,93,4,.55); color: #fff; }
.inspect-exit:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.inspected-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 6px 8px; flex-wrap: wrap;
  margin-top: 2px; padding: 6px 9px; border-radius: 9px;
  background: rgba(46,196,182,.11); border: 1px solid rgba(46,196,182,.38);
}
.inspected-bar-main { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; flex: 1 1 200px; }
.inspected-tag {
  flex: none; padding: 1px 6px; border-radius: 999px; font-size: 10px; font-weight: 700;
  background: rgba(46,196,182,.22); color: #7ef2e6;
}
.inspected-path {
  font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 11.5px; font-weight: 650;
  color: #fff; word-break: break-all;
}
.inspected-val {
  font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 11px; color: var(--muted);
  max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.inspected-bar-actions { display: inline-flex; align-items: center; gap: 5px; flex: none; flex-wrap: wrap; }
.inspected-bar-actions .btn {
  width: auto; height: 24px; padding: 0 8px; font-size: 11px;
  border: 1px solid rgba(46,196,182,.35); background: var(--raised); color: var(--ink); white-space: nowrap;
}
.inspected-bar-actions .btn:hover { background: rgba(46,196,182,.18); border-color: rgba(46,196,182,.65); }
.inspected-bar-actions .inspected-clear { width: 24px; height: 24px; }
.kv tr.inspected-field td {
  background: rgba(46,196,182,.12);
}
.kv tr.inspected-field td.k {
  color: #7ef2e6; font-weight: 650; padding-left: 6px; border-left: 2px solid var(--teal);
}
.kv tr.inspected-field td.v { color: #fff; padding-right: 6px; }
.hint {
  position: absolute; z-index: 11; pointer-events: none; white-space: nowrap;
  padding: 4px 8px; border-radius: 8px; font-size: 12px; line-height: 1.3;
  background: var(--raised); color: var(--ink);
  border: 1px solid rgba(232,93,4,.55);
  box-shadow: 0 10px 24px rgba(0,0,0,.45);
}
.panel-head {
  display: flex; align-items: center; gap: 8px; padding: 10px 12px;
  background: var(--raised); cursor: grab; user-select: none; border-bottom: 1px solid var(--line);
}
.panel-head:active { cursor: grabbing; }
.grip {
  width: 10px; height: 16px; flex: none; opacity: .7;
  background:
    radial-gradient(circle, #c8c2b6 1.1px, transparent 1.2px) 0 0 / 5px 5px;
}
.logo {
  width: 22px; height: 22px; border-radius: 6px; flex: none;
  display: grid; place-items: center; overflow: hidden;
}
.logo svg { width: 100%; height: 100%; display: block; pointer-events: none; }
.head-copy { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.panel-head h1 { font-size: 13px; margin: 0; font-weight: 680; letter-spacing: .01em; }
.panel-head .counts {
  min-width: 0; max-width: 100%;
  font-size: 11px; line-height: 1.35; color: var(--muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.icon-btn, .btn {
  appearance: none; border: 1px solid transparent; background: transparent; color: #d9d3c7;
  width: 28px; height: 28px; border-radius: 8px; cursor: pointer; flex: none;
  display: inline-flex; align-items: center; justify-content: center; padding: 0;
  transition: background .12s ease, color .12s ease, border-color .12s ease;
}
.icon-btn:hover, .btn:hover { background: rgba(255,255,255,.08); color: #fff; }
.icon-btn:focus-visible, .btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.icon-btn.on { background: rgba(232,93,4,.22); color: #ffc09a; border-color: rgba(232,93,4,.45); }
.icon-btn.danger:hover { background: rgba(157,45,50,.35); color: #ffb4ae; }
.toolbar, .durbar, .toolrow {
  display: flex; gap: 8px; align-items: center; flex-wrap: wrap;
  padding: 10px 12px; min-width: 0;
  background: var(--surface); border-bottom: 1px solid var(--line);
}
.toolbar input[type="search"], .toolbar select {
  height: 30px; border-radius: 8px; border: 1px solid var(--line);
  background: var(--sunken); color: var(--ink); font: inherit; font-size: 12px;
}
.toolbar input[type="search"] { flex: 1 1 140px; min-width: 0; padding: 0 10px; outline: none; }
.toolbar input[type="search"]:focus, .toolbar select:focus { border-color: var(--accent); }
.toolbar select { flex: none; padding: 0 6px; max-width: 100%; }
.durbar input[type="number"] {
  width: 112px; max-width: 100%; flex: none; height: 28px; border-radius: 8px; border: 1px solid var(--line);
  background: var(--sunken); color: var(--ink); font: inherit; font-size: 12px; padding: 0 8px;
}
.durbar input[type="number"]:focus { outline: none; border-color: var(--accent); }
.durbar input[type="number"]::-webkit-outer-spin-button,
.durbar input[type="number"]::-webkit-inner-spin-button { appearance: none; margin: 0; }
.presets { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; min-width: 0; }
.presets button {
  appearance: none; height: 26px; padding: 0 8px; border-radius: 999px;
  border: 1px solid var(--line); background: transparent; color: var(--muted);
  font: inherit; font-size: 11px; cursor: pointer;
  transition: background .12s ease, color .12s ease, border-color .12s ease;
}
.presets button:hover { color: var(--ink); background: rgba(255,255,255,.06); }
.presets button.on { background: rgba(232,93,4,.22); color: #ffc09a; border-color: rgba(232,93,4,.5); }
.tabs { display: flex; background: var(--sunken); border-radius: 9px; padding: 2px; border: 1px solid var(--line); }
.tabs button {
  appearance: none; border: 0; background: transparent; color: var(--muted);
  height: 26px; padding: 0 12px; border-radius: 7px; cursor: pointer; font: inherit; font-size: 12px;
}
.tabs button.on { background: var(--raised); color: var(--ink); box-shadow: 0 1px 2px rgba(0,0,0,.3); }
.sorts { display: flex; background: var(--sunken); border-radius: 9px; padding: 2px; border: 1px solid var(--line); flex: none; }
.sorts button {
  appearance: none; border: 0; background: transparent; color: var(--muted);
  height: 26px; padding: 0 10px; border-radius: 7px; cursor: pointer; font: inherit; font-size: 12px;
}
.sorts button:hover { color: var(--ink); }
.sorts button.on { background: rgba(232,93,4,.22); color: #ffc09a; }
.sorts button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.actions {
  display: flex; gap: 4px; margin-left: auto; align-items: center;
  flex-wrap: wrap; justify-content: flex-end; min-width: 0;
}
.toolrow { position: relative; z-index: 2; }
.field-mode { position: relative; flex: none; }
.field-mode-trigger {
  appearance: none; display: inline-flex; align-items: center; gap: 6px;
  height: 28px; padding: 0 8px 0 10px; border-radius: 8px; border: 1px solid transparent;
  background: transparent; color: #d9d3c7; font: inherit; font-size: 12px; line-height: 1;
  cursor: pointer; white-space: nowrap;
  transition: background .12s ease, color .12s ease, border-color .12s ease;
}
.field-mode-k { color: var(--muted); }
.field-mode-value { color: var(--ink); }
.field-mode-trigger .chevron { flex: none; }
.field-mode-trigger:hover, .field-mode.open .field-mode-trigger { background: rgba(255,255,255,.08); color: #fff; }
.field-mode-trigger:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.field-mode-menu {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 3;
  min-width: 112px; margin: 0; padding: 4px; border-radius: 9px;
  background: var(--surface); color: var(--ink); border: 1px solid var(--line);
  box-shadow: 0 16px 40px rgba(0,0,0,.45), 0 0 0 1px rgba(0,0,0,.35);
}
.field-mode-menu[hidden] { display: none !important; }
.field-mode-menu button {
  appearance: none; display: flex; align-items: center; width: 100%; height: 28px;
  padding: 0 10px; border: 0; border-radius: 7px; background: transparent; color: var(--muted);
  font: inherit; font-size: 12px; line-height: 1; cursor: pointer; text-align: left;
}
.field-mode-menu button:hover, .field-mode-menu button:focus-visible {
  background: rgba(255,255,255,.08); color: #fff; outline: none;
}
.field-mode-menu button[aria-selected="true"] { background: var(--raised); color: var(--ink); }
.sep { width: 1px; height: 16px; background: var(--line); margin: 0 4px; flex: none; align-self: center; }
.panel-foot {
  flex: none; display: flex; align-items: center; justify-content: flex-end; gap: 8px;
  padding: 6px 12px; border-top: 1px solid var(--line); background: var(--raised);
  color: var(--muted); font-size: 11px;
}
.reload {
  position: relative; flex: none; width: 28px; height: 28px; padding: 0; border-radius: 7px;
  border: 1px solid rgba(255,255,255,.12); background: transparent; color: #a39e93;
  display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
  appearance: none; font: inherit;
}
.reload svg { display: block; }
.reload:hover { color: #e8620c; background: rgba(255,255,255,.08); }
.reload:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.reload .tip {
  display: none; position: absolute; left: 0; bottom: calc(100% + 6px); z-index: 4;
  padding: 3px 6px; border-radius: 6px; background: var(--sunken); color: var(--ink);
  border: 1px solid rgba(255,255,255,.12); font-size: 11px; line-height: 1.3;
  white-space: nowrap; pointer-events: none;
  box-shadow: 0 8px 18px rgba(0,0,0,.45);
}
.reload:hover .tip, .reload:focus-visible .tip { display: block; }
.body { flex: 1; min-height: 0; display: flex; flex-direction: row; align-items: stretch; background: var(--surface); }
.list-col { flex: 0 0 calc((100% - 6px) * var(--list-ratio)); min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.list, .stats { flex: 1; min-height: 0; overflow: auto; }
.list { padding: 4px 0; }
.split {
  flex: none; width: 6px; cursor: col-resize; position: relative; touch-action: none; user-select: none;
}
.split::before {
  content: ""; position: absolute; top: 10px; bottom: 10px; left: 2px; width: 2px; border-radius: 2px;
  background: rgba(255,255,255,.16);
}
.split:hover::before, .split.dragging::before { background: var(--accent); }
.panel.stacked .body { flex-direction: column; }
.panel.stacked .split { display: none; }
.panel.stacked .list-col { flex: 1 1 auto; width: auto; }
.panel.stacked .details { flex: 0 0 44%; width: auto; border-left: 0; border-top: 1px solid var(--line); }
.panel.stats-mode .list-col,
.panel.stats-mode .split,
.panel.stats-mode .details { display: none !important; }
.panel.stats-mode .stats { flex: 1 1 auto; width: 100%; }
.row, .srow {
  display: grid; gap: 8px; align-items: center; cursor: pointer;
  transition: background .12s ease;
}
.row { grid-template-columns: 52px minmax(0, 1fr); align-items: start; padding: 8px 12px; border-left: 3px solid transparent; }
.row .method { margin-top: 1px; }
.row:hover, .srow:hover { background: rgba(255,255,255,.045); }
.row.on { background: rgba(232,93,4,.16); border-left-color: var(--c, var(--accent)); }
.row .url, .srow .ep, .hide-row .ep {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 11.5px; color: #ddd6ca;
}
.url-cell { min-width: 0; }
.row .meta { display: flex; gap: 10px; align-items: baseline; margin-top: 2px; }
.row .sub {
  display: block; margin-top: 2px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 10.5px; color: var(--muted);
}
.row-hide {
  display: none; margin-top: 3px; height: 20px; padding: 0 8px; border-radius: 999px;
  border: 1px solid rgba(232,93,4,.45); background: rgba(232,93,4,.16); color: #ffc09a;
  font: inherit; font-size: 10.5px; line-height: 1; cursor: pointer;
}
.row:hover .row-hide, .row:focus-within .row-hide { display: inline-flex; align-items: center; }
.hidden-wrap { position: relative; flex: none; }
.hidden-wrap[hidden], .hide-pop[hidden] { display: none !important; }
.hidden-chip {
  appearance: none; height: 26px; padding: 0 10px; border-radius: 999px; cursor: pointer;
  border: 1px solid rgba(232,93,4,.5); background: rgba(232,93,4,.22); color: #ffc09a;
  font: inherit; font-size: 12px;
}
.hidden-chip[aria-expanded="true"] { background: rgba(232,93,4,.32); }
.hide-pop {
  position: absolute; top: calc(100% + 6px); left: 0; z-index: 4;
  width: 300px; max-height: 240px; overflow: auto; padding: 8px; border-radius: 12px;
  background: var(--surface); border: 1px solid var(--line);
  box-shadow: 0 16px 40px rgba(0,0,0,.45), 0 0 0 1px rgba(0,0,0,.35);
}
.hide-pop h3 { margin: 2px 6px 8px; font-size: 12px; font-weight: 650; }
.hide-row {
  display: grid; grid-template-columns: 52px minmax(0, 1fr) auto;
  gap: 8px; align-items: center; padding: 4px 6px;
}
.hide-restore {
  appearance: none; height: 24px; padding: 0 8px; border-radius: 7px; cursor: pointer;
  border: 1px solid var(--line); background: var(--raised); color: var(--ink);
  font: inherit; font-size: 11px;
}
.hide-note { margin: 6px 6px 2px; color: var(--muted); font-size: 11px; line-height: 1.45; }
.row .st, .row .dur { font-size: 11px; font-variant-numeric: tabular-nums; text-align: left; color: var(--muted); }
.row .dur.hot, .srow .timing.hot { color: #ffc09a; font-weight: 500; }
.row .st.s2 { color: var(--teal); }
.row .st.s4, .row .st.s5, .row .st.fail { color: #ff8f70; }
.empty { padding: 36px 20px; text-align: center; color: var(--muted); }
.empty strong { display: block; color: var(--ink); font-size: 13px; margin-bottom: 4px; }
.empty p { margin: 0; font-size: 12px; }
.details {
  flex: 1 1 auto; min-width: 0; min-height: 0; overflow: auto;
  scroll-padding-top: 84px;
  border-left: 1px solid var(--line); background: var(--sunken);
}
.details > .empty { margin: 48px 16px; }
.urlbar {
  position: sticky; top: 0; z-index: 1; display: flex; flex-direction: column; gap: 6px;
  padding: 10px 12px; background: var(--raised); border-bottom: 1px solid var(--line);
}
.url-line {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 8px; align-items: center;
}
.detail-body { padding: 4px 14px 18px; }
.details .full-url { font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 12px; word-break: break-all; color: #eee8de; margin: 0; }
.details .full-url.raw { color: var(--muted); font-size: 10px; }
.url-actions { display: flex; margin: 0; flex: none; }
.res-meta { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 0 0 8px; color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.subh { font-size: 11px; color: var(--muted); margin: 8px 0 4px; }
.kv { width: 100%; border-collapse: collapse; font-size: 11px; margin-bottom: 8px; }
.kv td { padding: 3px 0; vertical-align: top; }
.kv td.k { color: var(--muted); padding-right: 12px; white-space: nowrap; }
.kv td.v { word-break: break-all; font-family: "IBM Plex Mono", ui-monospace, monospace; }
.sec { margin-top: 12px; }
.sec-h { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11px; color: #cfc8bb; margin-bottom: 6px; font-weight: 650; letter-spacing: .04em; }
.sec-h.subline { margin-top: 10px; }
.sec-toggle {
  appearance: none; border: 0; background: transparent; color: inherit;
  font: inherit; letter-spacing: inherit; font-weight: inherit;
  display: inline-flex; align-items: center; gap: 5px;
  padding: 2px 6px 2px 2px; margin-left: -2px; border-radius: 6px;
  cursor: pointer; min-width: 0;
  transition: background .12s ease, color .12s ease;
}
.sec-toggle:hover { background: rgba(255,255,255,.07); color: #fff; }
.sec-toggle:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.sec-chevron { flex: none; color: var(--muted); transition: transform .14s ease, color .12s ease; }
.sec-toggle:hover .sec-chevron { color: var(--ink); }
.sec-toggle[aria-expanded="false"] .sec-chevron { transform: rotate(-90deg); }
.sec-count { font-size: 10.5px; font-weight: 500; letter-spacing: 0; color: var(--muted); font-variant-numeric: tabular-nums; }
.sec-content[hidden] { display: none !important; }
.sec-actions { display: inline-flex; align-items: center; gap: 6px; flex: none; }
.sec-h .btn, .url-actions .btn { width: auto; height: 26px; padding: 0 8px; font-size: 11px; letter-spacing: 0; font-weight: 500; border: 1px solid var(--line); background: var(--raised); white-space: nowrap; }
.sec-h .btn.btn-expand { width: 26px; padding: 0; }
.sec-h .btn.btn-expand:hover:not(:disabled) { background: rgba(255,255,255,.09); border-color: rgba(232,93,4,.55); color: #fff; }
.url-actions .btn { width: 92px; }
.sec-h .btn:disabled { opacity: .4; cursor: not-allowed; }
.sec-h .btn.copied, .res-modal-copy.copied { color: var(--teal); border-color: rgba(46,196,182,.7); }
.tip-wrap { display: inline-flex; }
.pre {
  background: #0c0e13; border: 1px solid var(--line); border-radius: 8px;
  padding: 8px; font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 11px;
  white-space: pre-wrap; word-break: break-word; max-height: 220px; overflow: auto; color: #e6e0d6;
}
.pre.res-code { padding: 6px 0; white-space: normal; word-break: normal; line-height: 1.55; }
.pre .meta { color: var(--muted); font-size: 11px; padding: 6px 10px 2px; border-top: 1px dashed var(--line); margin-top: 4px; }
.code-lines { display: flex; flex-direction: column; font-family: "IBM Plex Mono", ui-monospace, monospace; }
.code-lines.wrap { width: 100%; }
.code-lines.nowrap { width: max-content; min-width: 100%; }
.code-row { display: flex; align-items: stretch; }
.code-row.folded-child { display: none; }
.code-row.hit-row { background: rgba(232,93,4,.09); }
.code-row.inspected-row {
  background: rgba(46,196,182,.18);
  box-shadow: inset 3px 0 0 var(--teal);
}
.code-row.inspected-row.inspected-pulse {
  animation: locus-inspect-pulse .9s ease;
}
@keyframes locus-inspect-pulse {
  0% { background: rgba(46,196,182,.42); }
  100% { background: rgba(46,196,182,.18); }
}
.code-ln {
  flex: none; width: 48px; padding: 0 10px 0 8px; text-align: right;
  color: rgba(163,158,147,.38); border-right: 1px solid rgba(255,255,255,.06);
  user-select: none; font-variant-numeric: tabular-nums; font-size: 11.5px;
}
.code-fold {
  flex: none; width: 20px; display: inline-flex; align-items: flex-start; justify-content: center;
  user-select: none;
}
.pre.res-code .code-fold { width: 16px; padding-left: 2px; }
.fold-btn {
  appearance: none; border: 0; background: transparent; color: var(--muted);
  width: 16px; height: 20px; padding: 0; border-radius: 4px; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
  font: inherit; font-size: 11px; line-height: 1;
  transition: background .12s ease, color .12s ease;
}
.pre.res-code .fold-btn { width: 14px; height: 17px; font-size: 10px; }
.fold-btn:hover { background: rgba(255,255,255,.1); color: var(--ink); }
.fold-btn:focus-visible { outline: 1.5px solid var(--accent); outline-offset: 0; }
.code-txt { flex: 1 1 auto; min-width: 0; padding: 0 10px 0 4px; color: #e6e0d6; }
.pre.res-code .code-lines:not(.has-fold) .code-txt { padding: 0 10px; }
.code-lines.wrap .code-txt { white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
.code-lines.nowrap .code-txt { flex: 1 0 auto; white-space: pre; }
.fold-summary {
  display: none; margin-left: 3px; padding: 0 5px; border-radius: 4px;
  background: rgba(255,255,255,.07); color: var(--muted); cursor: pointer;
  font-size: .92em; user-select: none;
}
.fold-summary:hover { background: rgba(232,93,4,.22); color: #ffc09a; }
.code-row.is-folded .fold-summary { display: inline; }
.j-key { color: var(--teal); }
.j-str { color: #f4a261; }
.j-num { color: #e9c46a; }
.j-bool, .j-null { color: #c77dff; }
.j-punct { color: #9a958b; }
mark.hl { background: rgba(232,93,4,.32); color: #fff3e8; border-radius: 3px; padding: 0 1px; }
mark.hl.active { background: var(--accent); color: #fff; box-shadow: 0 0 0 1px rgba(255,192,154,.5); }
.res-modal-backdrop {
  position: fixed; inset: 0; z-index: 10; pointer-events: auto;
  display: flex; align-items: center; justify-content: center;
  background: rgba(8,10,14,.62); backdrop-filter: blur(4px);
}
.res-modal {
  position: relative;
  width: min(880px, calc(100vw - 32px)); height: min(76vh, calc(100vh - 48px)); max-height: 760px;
  display: flex; flex-direction: column; overflow: hidden; outline: none;
  background: var(--surface); color: var(--ink);
  border: 1px solid rgba(255,255,255,.14); border-radius: 16px;
  box-shadow: 0 24px 64px rgba(0,0,0,.65), 0 0 0 1px rgba(0,0,0,.4);
}
.res-modal-head {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 12px 16px; background: var(--raised); border-bottom: 1px solid var(--line);
  cursor: grab; user-select: none; touch-action: none;
}
.res-modal-head .btn, .res-modal-head .icon-btn, .res-modal-head .modal-tool-btn {
  cursor: pointer; touch-action: auto;
}
.res-modal-meta { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 4px; }
.res-modal-title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.res-modal-title-row h2 { margin: 0; font-size: 13.5px; font-weight: 680; letter-spacing: .01em; color: var(--ink); }
.res-modal-stats { font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; }
.res-modal-url {
  font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 11.5px; color: var(--muted);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.res-modal-head-actions { display: flex; align-items: center; gap: 8px; flex: none; }
.res-modal-copy {
  width: auto; height: 28px; padding: 0 10px; font-size: 12px; font-weight: 500;
  border-radius: 8px; border: 1px solid rgba(255,255,255,.14);
  background: rgba(255,255,255,.04); color: var(--ink); white-space: nowrap;
}
.res-modal-bar {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
  padding: 8px 16px; background: var(--surface); border-bottom: 1px solid var(--line);
}
.res-search {
  display: flex; align-items: center; gap: 6px; flex: 1 1 220px; max-width: 360px; min-width: 0;
  height: 30px; padding: 0 8px 0 10px; border-radius: 8px;
  border: 1px solid var(--line); background: var(--sunken);
  transition: border-color .12s ease;
}
.res-search:focus-within { border-color: var(--accent); }
.res-search svg { color: var(--muted); flex: none; }
.res-search input {
  flex: 1; min-width: 0; border: 0; background: transparent; color: var(--ink);
  font: inherit; font-size: 12px; outline: none;
}
.res-search input::placeholder { color: #79756c; }
.res-search-count { font-size: 11px; color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.res-search-count.empty { color: #ff8f70; }
.res-search-nav { display: inline-flex; align-items: center; gap: 2px; flex: none; }
.res-search-nav[hidden], .res-search-count[hidden] { display: none !important; }
.res-search-nav button {
  appearance: none; width: 20px; height: 20px; border: 0; border-radius: 5px; background: transparent;
  color: var(--muted); display: inline-flex; align-items: center; justify-content: center;
  padding: 0; cursor: pointer;
}
.res-search-nav button:hover:not(:disabled) { background: rgba(255,255,255,.08); color: var(--ink); }
.res-search-nav button:disabled { opacity: .35; cursor: not-allowed; }
.res-modal-tools { display: flex; align-items: center; gap: 8px; flex: none; flex-wrap: wrap; }
.res-modal-bar .tabs button { height: 24px; padding: 0 10px; font-size: 11.5px; }
.modal-tool-btn, .wrap-btn {
  appearance: none; height: 28px; padding: 0 10px; border-radius: 8px;
  border: 1px solid var(--line); background: transparent; color: var(--muted);
  font: inherit; font-size: 11.5px; display: inline-flex; align-items: center; gap: 5px;
  cursor: pointer; white-space: nowrap;
  transition: background .12s ease, color .12s ease, border-color .12s ease;
}
.modal-tool-btn:hover, .wrap-btn:hover { background: rgba(255,255,255,.06); color: var(--ink); }
.modal-tool-btn:focus-visible, .wrap-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.modal-tool-btn.on, .wrap-btn.on { background: rgba(232,93,4,.18); color: #ffc09a; border-color: rgba(232,93,4,.48); }
.modal-tool-btn[hidden] { display: none !important; }
.res-modal-body { flex: 1; min-height: 0; overflow: auto; background: #0c0e13; overscroll-behavior: contain; }
.res-modal-body .code-lines { padding: 10px 0; font-size: 12.5px; line-height: 1.65; }
.res-modal-body .code-lines:not(.has-fold) .code-txt { padding: 0 18px 0 16px; }
.res-modal-body .code-lines.has-fold .code-txt { padding: 0 18px 0 4px; }
.res-modal-foot {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 7px 16px; background: var(--raised); border-top: 1px solid var(--line);
  font-size: 11px; color: var(--muted);
}
.res-modal-foot-left { display: flex; align-items: center; gap: 10px; font-variant-numeric: tabular-nums; }
.res-modal-warn { color: #ff8f70; }
.res-modal-foot kbd {
  display: inline-block; padding: 0 5px; margin: 0 2px;
  border: 1px solid rgba(255,255,255,.14); border-radius: 4px;
  background: var(--sunken); color: #d9d3c7;
  font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: 10.5px; line-height: 1.5;
}
.res-modal-foot-right { display: flex; align-items: center; gap: 10px; margin-left: auto; }
.res-modal-grip {
  display: block; width: 10px; height: 16px; flex: none; opacity: .75;
  background: radial-gradient(circle, #c8c2b6 1.1px, transparent 1.2px) 0 0 / 5px 5px;
}
.res-modal-pin { height: 28px; }
.res-modal-backdrop.placed { display: block; }
.res-modal-backdrop.placed .res-modal { position: absolute; max-height: none; }
.res-modal-backdrop.pinned {
  z-index: 20;
  background: transparent;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  pointer-events: none;
}
.res-modal-backdrop.pinned .res-modal {
  pointer-events: auto;
  box-shadow: 0 18px 50px rgba(0,0,0,.55), 0 0 0 1px rgba(232,93,4,.55);
}
.res-modal.dragging, .res-modal.dragging .res-modal-head { cursor: grabbing; user-select: none; }
.reason { font-size: 11px; color: var(--muted); margin: 4px 0 8px; }
.stats { flex: 1; overflow: auto; }
.srow {
  grid-template-columns: 52px minmax(0, 1fr) 36px 132px 40px;
  padding: 8px 12px; border-bottom: 1px solid rgba(255,255,255,.04); font-size: 11px;
}
.shead { color: var(--muted); font-size: 10px; letter-spacing: .06em; cursor: default; }
.srow .timing { font-variant-numeric: tabular-nums; white-space: nowrap; text-align: right; }
.resize {
  position: absolute; z-index: 6; touch-action: none; user-select: none;
}
.resize[data-edge="top"], .resize[data-edge="bottom"] { left: 12px; right: 12px; height: 6px; cursor: ns-resize; }
.resize[data-edge="top"] { top: 0; }
.resize[data-edge="bottom"] { bottom: 0; }
.resize[data-edge="left"], .resize[data-edge="right"] { top: 12px; bottom: 12px; width: 6px; cursor: ew-resize; }
.resize[data-edge="left"] { left: 0; }
.resize[data-edge="right"] { right: 0; }
.resize[data-edge="top-left"], .resize[data-edge="top-right"],
.resize[data-edge="bottom-left"], .resize[data-edge="bottom-right"] {
  width: 12px; height: 12px; z-index: 7;
}
.resize[data-edge="top-left"] { top: 0; left: 0; cursor: nwse-resize; }
.resize[data-edge="top-right"] { top: 0; right: 0; cursor: nesw-resize; }
.resize[data-edge="bottom-left"] { bottom: 0; left: 0; cursor: nesw-resize; }
.resize[data-edge="bottom-right"] { bottom: 0; right: 0; cursor: nwse-resize; }
.resize .line {
  display: none; position: absolute; pointer-events: none; border-radius: 1px;
}
.resize:hover .line, .resize.dragging .line {
  display: block;
}
.resize[data-edge="top"] .line, .resize[data-edge="bottom"] .line {
  left: 4px; right: 4px; height: 2px; background: #e85d04;
}
.resize[data-edge="top"] .line { top: 1px; }
.resize[data-edge="bottom"] .line { bottom: 1px; }
.resize[data-edge="left"] .line, .resize[data-edge="right"] .line {
  top: 4px; bottom: 4px; width: 2px; background: #e85d04;
}
.resize[data-edge="left"] .line { left: 1px; }
.resize[data-edge="right"] .line { right: 1px; }
.resize[data-edge="top-left"] .line { top: 1px; left: 1px; width: 18px; height: 18px; border-top: 2px solid #e85d04; border-left: 2px solid #e85d04; }
.resize[data-edge="top-right"] .line { top: 1px; right: 1px; width: 18px; height: 18px; border-top: 2px solid #e85d04; border-right: 2px solid #e85d04; }
.resize[data-edge="bottom-left"] .line { bottom: 1px; left: 1px; width: 18px; height: 18px; border-bottom: 2px solid #e85d04; border-left: 2px solid #e85d04; }
.resize[data-edge="bottom-right"] .line { bottom: 1px; right: 1px; width: 18px; height: 18px; border-bottom: 2px solid #e85d04; border-right: 2px solid #e85d04; }
.ctx {
  position: absolute; min-width: 210px; max-width: 340px;
  max-height: min(420px, calc(100vh - 16px)); overflow: auto;
  pointer-events: auto; z-index: 7; border-radius: 12px; padding: 6px;
}
.ctx-h {
  font-size: 11px; color: #d9d3c7; font-weight: 650; padding: 6px 8px 4px;
  font-family: "IBM Plex Mono", ui-monospace, monospace;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.ctx-group + .ctx-group { border-top: 1px solid var(--line); margin-top: 4px; padding-top: 4px; }
.ctx button {
  display: block; width: 100%; text-align: left; appearance: none; border: 0; background: transparent;
  color: var(--ink); font: inherit; font-size: 13px; padding: 7px 8px; border-radius: 8px; cursor: pointer;
}
.ctx button:hover, .ctx button:focus { background: rgba(232,93,4,.18); outline: none; }
.field-columns { position: absolute; inset: 0; overflow: hidden; pointer-events: none; z-index: 3; }
.field-column-label {
  position: absolute; z-index: 1; pointer-events: auto; box-sizing: border-box;
  height: 16px; padding: 0 4px; border: 1px solid #f7b887; border-radius: 4px;
  background: #fffaf6; color: #e85d04;
  font: 700 11px/16px ui-monospace, monospace;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  user-select: none;
}
.field-column-label.active { border-color: #e85d04; background: #fff2e6; }
.field-column-highlight {
  position: absolute; border-inline: 1px solid #f97316; background: rgba(249,115,22,.13);
}
.field-column-highlight.header { border-top: 1px solid #f97316; border-radius: 4px 4px 0 0; }
.field-column-highlight.detail-value { border: 1.5px solid #f97316; border-radius: 4px; }
.field-column-status {
  position: absolute; z-index: 4; pointer-events: auto; display: flex; align-items: center; flex-wrap: wrap;
  gap: 3px 10px; padding: 6px 9px; border: 1px solid #f7b887; border-radius: 7px;
  background: #fffaf6; color: #2e211b; box-shadow: 0 5px 16px rgba(51,26,11,.15);
  max-height: calc(100vh - 16px); overflow: auto;
}
.field-column-status .field-path { font-size: 12px; }
.field-column-status .field-request { margin: 0; }
.field-column-status .field-copy { flex: none; }
.field-outline {
  position: absolute; pointer-events: none; z-index: 4;
  border: 1.5px solid #f97316; border-radius: 4px;
}
.field-card {
  position: absolute; z-index: 4; pointer-events: auto; width: min(320px, calc(100vw - 16px));
}
.field-card::before {
  content: ""; position: absolute; width: 10px; height: 10px; left: var(--arrow-x);
  top: 0; transform: translate(-50%, -45%) rotate(45deg);
  background: #fffaf6; border-left: 1px solid #f7b887; border-top: 1px solid #f7b887;
}
.field-card.above::before { top: auto; bottom: 0; transform: translate(-50%, 45%) rotate(225deg); }
.field-card-body {
  position: relative; overflow: auto; overscroll-behavior: contain; padding: 12px; border-radius: 11px;
  background: #fffaf6; color: #2e211b; border: 1px solid #f7b887;
  box-shadow: 0 8px 26px rgba(51,26,11,.2);
}
.field-path, .field-request, .field-value { overflow-wrap: anywhere; font-family: ui-monospace, monospace; }
.field-path { font-size: 14px; font-weight: 700; }
.field-request { display: flex; align-items: start; gap: 6px; margin: 6px 0; color: #644e40; font-size: 11px; }
.field-request .chip { flex: none; }
.field-value { font-size: 12px; }
.field-card-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.field-copy {
  border: 1px solid #f7b887; border-radius: 6px; background: #fff2e6; color: #943b08;
  font: inherit; font-size: 12px; cursor: pointer; padding: 3px 8px;
}
.field-copy:hover { background: #ffe2c9; }
.field-copy:focus-visible { outline: 2px solid #943b08; outline-offset: 1px; }
.field-feedback { color: #674638; font-size: 12px; }
.toast {
  position: absolute; bottom: 20px; left: 50%; transform: translateX(-50%);
  padding: 7px 14px; border-radius: 999px; font-size: 12px; pointer-events: none; z-index: 12;
  border-color: rgba(232,93,4,.7);
}
::-webkit-scrollbar { width: 8px; height: 8px; }
::-webkit-scrollbar-thumb { background: #343844; border-radius: 8px; }
`;
})(typeof globalThis !== "undefined" ? globalThis : this);

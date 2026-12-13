/**
 * Table, key-value, and non-list detail section alignment.
 */
(function (root) {
  "use strict";
  var app = root.__LocusApp || (root.__LocusApp = {});

  const LOW_INFO_STRINGS = new Set([
    "男", "女", "未知", "其他", "其它", "是", "否", "有", "无",
    "居民身份证", "身份证", "户口本", "护照", "港澳通行证", "台湾通行证",
    "已启用", "未启用", "启用", "禁用", "正常", "异常", "待审核", "已通过", "已驳回"
  ]);

  const META_KEYS = new Set([
    "code", "errno", "ret", "msg", "message", "success", "ok",
    "total", "size", "current", "page", "pagenum", "pagesize", "pages",
    "totalcount", "totalpages", "requestid", "traceid"
  ]);

  const UNIT_RE = /^([+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?)\s*(分|星|岁|次|元|人|条|个|天|日|周|月|个月|月龄|年|小时|时|分钟|秒|件|单|笔|家|所|班|名|位|场|项|份|度|级|楼|层|号|kg|g|cm|mm|m|km|ms|s|px)$/i;
  const ISO_DATE_RE = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}:\d{2})(?::(\d{2}))?)?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/;
  const CN_DATE_RE = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/;
  const STAR_TEXT_RE = /^[\u2605\u2606\u2B50\s]{3,15}$/;
  const SKIP_INPUT_TYPES = new Set([
    "hidden", "checkbox", "radio", "button", "submit", "reset", "file", "image", "password"
  ]);

  const LABEL_CONCEPTS = [
    [["儿童姓名", "宝宝姓名", "孩子姓名", "学生姓名"], ["childname", "babyname", "kidname", "studentname", "child", "name"]],
    [["家长姓名", "监护人"], ["parentname", "guardian", "parent", "name"]],
    [["姓名", "名字", "昵称", "联系人", "用户"], ["name", "nickname", "user", "contact", "person"]],
    [["性别"], ["gender", "sex"]],
    [["证件类型", "证照类型"], ["idtype", "certtype", "cardtype", "credentialtype", "type"]],
    [["证件号码", "证件号", "身份证号", "身份证"], ["idno", "idcard", "idnum", "certno", "certnum", "cardno", "identity"]],
    [["联系电话", "手机号", "手机号码", "电话号码", "电话", "联系方式"], ["phone", "mobile", "tel", "telephone", "contact"]],
    [["服务类型"], ["servicetype", "service", "type"]],
    [["类型", "分类", "类别"], ["type", "category", "kind"]],
    [["入园时间", "签到时间", "打卡时间"], ["entertime", "intime", "checkintime", "signtime", "enter", "time"]],
    [["出生日期", "生日"], ["birthday", "birth", "birthdate", "dob"]],
    [["创建时间", "建档时间", "提交时间"], ["createdat", "createtime", "create", "time"]],
    [["更新时间", "修改时间"], ["updatedat", "updatetime", "update", "time"]],
    [["评价时间", "评价日期"], ["evaluatetime", "evaluatedate", "evaltime", "evaldate", "commenttime", "time", "date"]],
    [["时间"], ["time", "at"]],
    [["日期"], ["date", "day", "time"]],
    [["活动名称"], ["activityname", "eventname", "activity", "name", "title"]],
    [["活动内容"], ["contentscore", "contentrate", "content", "score", "rate"]],
    [["活动场地"], ["sitescore", "venuescore", "placescore", "fieldscore", "site", "venue", "place", "field"]],
    [["活动收获"], ["gainscore", "harvestscore", "effectscore", "benefitscore", "gain", "harvest", "effect", "benefit"]],
    [["活动"], ["activity", "event"]],
    [["名称", "标题"], ["name", "title", "headline"]],
    [["评分", "分数", "得分", "总分", "星级"], ["score", "totalscore", "rate", "rating", "star", "point", "grade", "mark"]],
    [["评价", "评语", "意见", "反馈", "内容"], ["comment", "evaluate", "eval", "review", "opinion", "feedback", "content"]],
    [["场地", "地点", "位置"], ["site", "venue", "place", "location", "loc"]],
    [["地址", "住址"], ["address", "addr"]],
    [["单位", "机构", "医院", "学校"], ["org", "orgname", "unit", "hospital", "school", "dept", "company"]],
    [["地市", "城市"], ["city"]],
    [["区县", "区域", "地区"], ["district", "county", "area", "region"]],
    [["省份", "省"], ["province"]],
    [["年龄", "月龄"], ["age", "agetext", "month"]],
    [["状态"], ["status", "state"]],
    [["备注", "说明", "描述"], ["remark", "note", "desc", "description", "memo"]],
    [["次数", "数量", "人数"], ["count", "num", "times", "qty", "quantity", "total"]],
    [["金额", "价格", "费用", "营收"], ["amount", "price", "fee", "cost", "money", "revenue"]],
    [["邮箱", "邮件"], ["email", "mail"]],
    [["编号", "编码", "单号", "序号"], ["no", "code", "num", "number", "sn", "id"]],
    [["错误率", "转化", "比率", "占比", "比例"], ["rate", "ratio", "percent"]],
    [["活跃"], ["active", "dau", "mau"]],
    [["可用性", "在线"], ["uptime", "avail", "online"]]
  ];

  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  function splitKeyTokens(path) {
    const leaf = String(path || "").split(".").pop().replace(/\[\d*\]/g, "");
    const lower = leaf.toLowerCase();
    const parts = leaf
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/[_\-\s]+/g, " ")
      .toLowerCase()
      .split(" ")
      .filter(Boolean);
    return { leaf: lower, tokens: parts };
  }

  function cleanLabelText(text) {
    return String(text || "")
      .replace(/^[\s*＊•·]+/, "")
      .replace(/[\s:：*＊]+$/, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isMetaKey(path, rootHasData) {
    if (!path) return false;
    const parts = String(path).split(".");
    const leaf = parts[parts.length - 1].replace(/\[\d*\]/g, "").toLowerCase();
    if (parts.length === 1) {
      if (META_KEYS.has(leaf)) return true;
      if (rootHasData && (leaf === "status" || leaf === "timestamp" || leaf === "time")) return true;
    }
    if (parts.length === 2 && (parts[0] === "data" || parts[0] === "result" || parts[0] === "page")) {
      if (leaf === "total" || leaf === "size" || leaf === "current" || leaf === "pages" ||
          leaf === "pagenum" || leaf === "pagesize" || leaf === "totalcount") return true;
    }
    return false;
  }

  function parseUnitNumber(text) {
    if (text == null) return null;
    const t = String(text).trim();
    if (!t || t.length > 36) return null;
    const m = t.match(UNIT_RE);
    if (!m) return null;
    const n = parseFloat(m[1].replace(/,/g, ""));
    if (!Number.isFinite(n)) return null;
    return { value: n, unit: m[2].toLowerCase() };
  }

  function normalizeDateText(text) {
    const t = String(text || "").trim();
    if (!t || t.length > 32) return null;
    let m = t.match(ISO_DATE_RE);
    if (m) {
      const ymd = m[1] + "-" + pad2(Number(m[2])) + "-" + pad2(Number(m[3]));
      if (m[4] && m[5]) return { date: ymd, hm: ymd + " " + pad2(Number(m[4].split(":")[0])) + ":" + m[4].split(":")[1], hms: ymd + " " + pad2(Number(m[4].split(":")[0])) + ":" + m[4].split(":")[1] + ":" + m[5] };
      if (m[4]) return { date: ymd, hm: ymd + " " + pad2(Number(m[4].split(":")[0])) + ":" + m[4].split(":")[1], hms: "" };
      return { date: ymd, hm: "", hms: "" };
    }
    m = t.match(CN_DATE_RE);
    if (m) {
      return { date: m[1] + "-" + pad2(Number(m[2])) + "-" + pad2(Number(m[3])), hm: "", hms: "" };
    }
    return null;
  }

  function dateFormsOf(value) {
    const forms = [];
    const seen = new Set();
    function add(s) {
      if (!s || seen.has(s)) return;
      seen.add(s);
      forms.push(s);
    }
    if (typeof value === "string") {
      const parsed = normalizeDateText(value);
      if (!parsed) return forms;
      add(parsed.date);
      if (parsed.hm) add(parsed.hm);
      if (parsed.hms) add(parsed.hms);
      return forms;
    }
    if (typeof value === "number" && Number.isFinite(value) && value >= 1e12 && value < 1e14) {
      try {
        const d = new Date(value);
        add(d.toISOString().slice(0, 10));
        const ymd = d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
        const hm = ymd + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
        add(ymd);
        add(hm);
        add(hm + ":" + pad2(d.getSeconds()));
      } catch (_) {}
    }
    return forms;
  }

  function matchDate(value, blob) {
    const target = normalizeDateText(blob);
    if (!target) return false;
    const forms = dateFormsOf(value);
    if (!forms.length) return false;
    const shown = target.hms || target.hm || target.date;
    for (let i = 0; i < forms.length; i++) {
      if (forms[i] === shown) return true;
    }
    return false;
  }

  function lowInfoValue(value) {
    if (value == null) return true;
    if (typeof value === "boolean") return true;
    if (typeof value === "number") return !isFinite(value) || Math.abs(value) < 10;
    const s = String(value).trim();
    if (!s || s.length <= 1) return true;
    if (/^\d{1,2}$/.test(s)) return true;
    return LOW_INFO_STRINGS.has(s);
  }

  function maskMatch(shown, raw) {
    const s = String(shown || "").replace(/\s/g, "");
    const v = String(raw || "").replace(/\s/g, "");
    if (!s || !v) return false;
    if (s === v) return true;
    const m = s.match(/^([^*]+)\*+([^*]*)$/);
    if (!m) return false;
    const prefix = m[1];
    const suffix = m[2];
    if (!prefix || prefix.length + suffix.length >= v.length) return false;
    if (!suffix) {
      return v.length >= 2 && v.length <= 6 && s.length === v.length && v.indexOf(prefix) === 0;
    }
    if (v.length < 4 && !(v.length === 3 && s.length === 3)) return false;
    return v.indexOf(prefix) === 0 && v.lastIndexOf(suffix) === v.length - suffix.length;
  }

  function labelKeyAffinity(labelText, path, how, shownText) {
    const info = splitKeyTokens(path);
    const leaf = info.leaf;
    const tokens = info.tokens;
    const tokenSet = new Set(tokens);
    let score = 0;

    const clean = cleanLabelText(labelText);
    if (clean) {
      const asciiWords = clean.toLowerCase().match(/[a-z][a-z0-9]*/g) || [];
      for (let i = 0; i < asciiWords.length; i++) {
        if (asciiWords[i].length >= 2 && (tokenSet.has(asciiWords[i]) || leaf.indexOf(asciiWords[i]) !== -1)) {
          score += 1.2;
        }
      }
      for (let i = 0; i < LABEL_CONCEPTS.length; i++) {
        const phrases = LABEL_CONCEPTS[i][0];
        const keys = LABEL_CONCEPTS[i][1];
        let labelHit = false;
        for (let p = 0; p < phrases.length; p++) {
          if (clean.indexOf(phrases[p]) !== -1) { labelHit = true; break; }
        }
        if (!labelHit) continue;
        let bestConcept = 0;
        for (let k = 0; k < keys.length; k++) {
          const kw = keys[k];
          if (leaf === kw) bestConcept = Math.max(bestConcept, 2.2);
          else if (tokenSet.has(kw)) bestConcept = Math.max(bestConcept, 1.5);
          else if (kw.length >= 3 && leaf.indexOf(kw) !== -1) bestConcept = Math.max(bestConcept, 1.0);
        }
        score += bestConcept;
      }
    }

    if (how === "rating") {
      if (/(?:score|rate|rating|star|level|grade|mark|eval)/.test(leaf)) score += 1.6;
      else if (/(?:id|code|type|status|page|size|current|total)$/.test(leaf)) score -= 0.8;
    } else if (how === "unit") {
      const parsed = parseUnitNumber(shownText);
      if (parsed) {
        const u = parsed.unit;
        if (u === "分" || u === "星") {
          if (/(?:score|point|mark|grade|rate|star)/.test(leaf)) score += 1.6;
          else if (/(?:id|code|age|count|size|page|current|num)$/.test(leaf)) score -= 0.6;
        } else if (u === "岁" || u === "月龄") {
          if (/(?:age|month)/.test(leaf)) score += 1.6;
        } else if (u === "次") {
          if (/(?:count|times|num)/.test(leaf)) score += 1.4;
        } else if (u === "元") {
          if (/(?:amount|price|fee|cost|money|revenue|total)/.test(leaf)) score += 1.4;
        }
      }
    } else if (how === "date") {
      if (/(?:date|time|at|day|birth)/.test(leaf)) score += 0.9;
    }

    return score;
  }

  function extractObjectScopes(data) {
    const scopes = [];
    if (!data || typeof data !== "object") return scopes;
    const rootHasData = !Array.isArray(data) && (
      (data.data && typeof data.data === "object") ||
      (data.result && typeof data.result === "object")
    );

    function collectLeaves(node, basePath, out, depth) {
      if (node == null || depth > 5 || out.length >= 120) return;
      if (typeof node !== "object") {
        if (basePath) {
          out.push({ path: basePath, value: node, meta: isMetaKey(basePath, rootHasData) });
        }
        return;
      }
      if (Array.isArray(node)) {
        if (node.length === 1 && node[0] && typeof node[0] === "object" && !Array.isArray(node[0])) {
          collectLeaves(node[0], basePath + "[0]", out, depth + 1);
        }
        return;
      }
      const keys = Object.keys(node);
      for (let i = 0; i < keys.length && out.length < 120; i++) {
        const key = keys[i];
        collectLeaves(node[key], basePath ? basePath + "." + key : key, out, depth + 1);
      }
    }

    function walk(node, path, depth, fromArray) {
      if (node == null || depth > 5 || scopes.length >= 32) return;
      if (Array.isArray(node)) {
        const limit = Math.min(node.length, 15);
        for (let i = 0; i < limit; i++) {
          if (node[i] && typeof node[i] === "object" && !Array.isArray(node[i])) {
            walk(node[i], (path || "") + "[" + i + "]", depth + 1, true);
          }
        }
        return;
      }
      if (typeof node !== "object") return;
      const leaves = [];
      collectLeaves(node, path, leaves, 0);
      if (leaves.length >= 2) {
        scopes.push({ basePath: path, leaves: leaves, fromArray: !!fromArray, depth: depth });
      }
      const keys = Object.keys(node);
      for (let i = 0; i < keys.length; i++) {
        const child = node[keys[i]];
        if (child && typeof child === "object") {
          walk(child, path ? path + "." + keys[i] : keys[i], depth + 1, fromArray);
        }
      }
    }

    walk(data, "", 0, false);
    return scopes;
  }

  function installTableAlign(__locusCtx) {
    const state = __locusCtx.state;
    const MAX_SCAN_NODES = __locusCtx.MAX_SCAN_NODES || 8000;

    function formsOf(value, path) {
      if (typeof value === "number" && isFinite(value)) return __locusCtx.numberForms(value);
      if (value == null || typeof value === "object") return [];
      const s = String(value).trim();
      const numeric = __locusCtx.numericString(s, path);
      if (numeric !== null) return __locusCtx.numberForms(numeric);
      return s ? [s] : [];
    }

    function classNameOf(el) {
      if (!el) return "";
      try {
        if (typeof el.className === "string") return el.className;
        if (el.getAttribute) return el.getAttribute("class") || "";
      } catch (_) {}
      return "";
    }

    function parseDecimalWidth(el) {
      if (!el) return 0;
      const inlineW = el.style && el.style.width;
      if (inlineW && inlineW.indexOf("%") !== -1) {
        const pct = parseFloat(inlineW);
        if (Number.isFinite(pct) && pct > 0 && pct <= 100) return Math.round((pct / 100) * 10) / 10;
      }
      try {
        const rect = el.getBoundingClientRect();
        const parent = el.parentElement && el.parentElement.getBoundingClientRect();
        if (rect && parent && parent.width > 2 && rect.width > 0 && rect.width < parent.width * 0.95) {
          return Math.round((rect.width / parent.width) * 10) / 10;
        }
      } catch (_) {}
      return 0;
    }

    function isVoidColor(color) {
      if (!color) return false;
      const c = color.replace(/\s+/g, "").toLowerCase();
      return c === "rgb(198,209,222)" || c === "rgb(239,242,247)" || c === "rgb(192,196,204)" ||
        c === "rgb(232,232,232)" || c === "rgb(217,217,217)" || c === "rgb(220,223,230)" ||
        c === "rgb(204,204,204)" || c === "rgba(0,0,0,0)" || c === "transparent";
    }

    function readRatingValueOn(el) {
      if (!el || el.nodeType !== 1 || __locusCtx.isOurNode(el)) return null;
      const cls = classNameOf(el).toLowerCase();
      const role = (el.getAttribute && el.getAttribute("role")) || "";
      const rateLike = /(?:^|[\s_-])(el-rate|ant-rate|van-rate|arco-rate|n-rate|ivu-rate|rate|rating|stars?)(?:$|[\s_-])/.test(cls);

      const ariaNow = el.getAttribute && el.getAttribute("aria-valuenow");
      if (ariaNow != null && ariaNow !== "") {
        const n = parseFloat(ariaNow);
        const ariaMax = parseFloat((el.getAttribute && el.getAttribute("aria-valuemax")) || "");
        const hasStarChild = !!(el.querySelector && el.querySelector("[class*='star'], [class*='rate'], svg"));
        if (Number.isFinite(n) && n >= 0 && n <= 10 &&
            (rateLike || hasStarChild || ((role === "slider" || role === "meter") && Number.isFinite(ariaMax) && ariaMax <= 10))) {
          return { value: n, el: el };
        }
      }

      if (rateLike && el.getAttribute) {
        const attrVal = el.getAttribute("data-score") || el.getAttribute("data-rating") ||
          el.getAttribute("data-rate") || el.getAttribute("data-value");
        if (attrVal != null && attrVal !== "") {
          const n = parseFloat(attrVal);
          if (Number.isFinite(n) && n >= 0 && n <= 10) return { value: n, el: el };
        }
      }

      if (cls.indexOf("el-rate") !== -1) {
        const items = el.querySelectorAll(".el-rate__item");
        if (items.length >= 3 && items.length <= 10) {
          let total = 0;
          for (let i = 0; i < items.length; i++) {
            const dec = items[i].querySelector(".el-rate__decimal");
            const frac = dec ? parseDecimalWidth(dec) : 0;
            if (frac > 0 && frac < 1) { total += frac; continue; }
            const icon = items[i].querySelector(".el-rate__icon, i, svg") || items[i];
            const icls = classNameOf(icon).toLowerCase();
            if (icls.indexOf("star-on") !== -1 || icls.indexOf("is-active") !== -1 || icls.indexOf("active") !== -1) {
              total += 1;
            } else if (icls.indexOf("star-off") === -1) {
              try {
                const st = getComputedStyle(icon);
                if (st && st.color && !isVoidColor(st.color)) total += 1;
              } catch (_) {}
            }
          }
          return { value: Math.round(total * 10) / 10, el: el };
        }
      }

      if (cls.indexOf("ant-rate") !== -1) {
        const items = el.querySelectorAll(".ant-rate-star");
        if (items.length >= 3 && items.length <= 10) {
          let total = 0;
          for (let i = 0; i < items.length; i++) {
            const icls = classNameOf(items[i]);
            if (icls.indexOf("ant-rate-star-full") !== -1) total += 1;
            else if (icls.indexOf("ant-rate-star-half") !== -1) total += 0.5;
          }
          return { value: total, el: el };
        }
      }

      if (cls.indexOf("van-rate") !== -1) {
        const items = el.querySelectorAll(".van-rate__item");
        if (items.length >= 3 && items.length <= 10) {
          let total = 0;
          for (let i = 0; i < items.length; i++) {
            if (items[i].querySelector(".van-rate__icon--half")) total += 0.5;
            else if (items[i].querySelector(".van-rate__icon--full")) total += 1;
          }
          return { value: total, el: el };
        }
      }

      if (rateLike && el.children && el.children.length >= 3 && el.children.length <= 10) {
        let total = 0;
        let recognized = 0;
        for (let i = 0; i < el.children.length; i++) {
          const child = el.children[i];
          const ccls = classNameOf(child).toLowerCase();
          if (/(?:half|partial)/.test(ccls)) { total += 0.5; recognized++; }
          else if (/(?:full|active|filled|checked|selected|star-on|\bon\b)/.test(ccls)) { total += 1; recognized++; }
          else if (/(?:empty|zero|void|inactive|star-off|\boff\b)/.test(ccls)) { recognized++; }
          else if (child.getAttribute && child.getAttribute("aria-checked") === "true") { total += 1; recognized++; }
        }
        if (recognized >= 3) return { value: Math.round(total * 10) / 10, el: el };
      }

      let rawText = "";
      try { rawText = (el.textContent || "").trim(); } catch (_) {}
      if (rawText && STAR_TEXT_RE.test(rawText)) {
        let full = 0;
        let totalStars = 0;
        for (let i = 0; i < rawText.length; i++) {
          const ch = rawText.charAt(i);
          if (ch === "\u2605" || ch === "\u2B50") { full++; totalStars++; }
          else if (ch === "\u2606") { totalStars++; }
        }
        if (totalStars >= 3 && totalStars <= 10) return { value: full, el: el };
      }

      return null;
    }

    function readRatingValue(el) {
      if (!el || el.nodeType !== 1 || __locusCtx.isOurNode(el)) return null;
      const direct = readRatingValueOn(el);
      if (direct) return direct;
      if (el.querySelectorAll) {
        const nested = el.querySelectorAll(".el-rate, .ant-rate, .van-rate, [role='slider'][aria-valuenow], [role='meter'][aria-valuenow], [class*='rate'], [class*='rating'], [class*='stars']");
        if (nested.length === 1 && __locusCtx.isVisible(nested[0])) {
          const inner = readRatingValueOn(nested[0]);
          if (inner) return inner;
        }
      }
      return null;
    }

    function readControlValue(el) {
      if (!el || el.nodeType !== 1 || __locusCtx.isOurNode(el)) return null;
      let ctrl = null;
      if (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT") {
        ctrl = el;
      } else if (el.querySelectorAll) {
        const list = el.querySelectorAll("input, textarea, select");
        const visible = [];
        for (let i = 0; i < list.length && visible.length < 2; i++) {
          const item = list[i];
          if (item.tagName === "INPUT" && SKIP_INPUT_TYPES.has((item.type || "text").toLowerCase())) continue;
          if (__locusCtx.isVisible(item)) visible.push(item);
        }
        if (visible.length === 1) {
          let nonControlText = "";
          try { nonControlText = (el.innerText || "").replace(/\s+/g, " ").trim(); } catch (_) {}
          if (!nonControlText || nonControlText.length <= 4) ctrl = visible[0];
        }
      }
      if (!ctrl) return null;
      if (ctrl.tagName === "INPUT") {
        if (SKIP_INPUT_TYPES.has((ctrl.type || "text").toLowerCase())) return null;
        const val = String(ctrl.value || "").replace(/\s+/g, " ").trim();
        return val ? { el: ctrl, text: val, alt: "" } : null;
      }
      if (ctrl.tagName === "TEXTAREA") {
        const val = String(ctrl.value || "").replace(/\s+/g, " ").trim();
        return val ? { el: ctrl, text: val, alt: "" } : null;
      }
      if (ctrl.tagName === "SELECT") {
        const opt = ctrl.options && ctrl.selectedIndex >= 0 ? ctrl.options[ctrl.selectedIndex] : null;
        const label = opt ? String(opt.textContent || "").replace(/\s+/g, " ").trim() : "";
        const val = String(ctrl.value || "").trim();
        if (!label && !val) return null;
        return { el: ctrl, text: label || val, alt: label && val && label !== val ? val : "" };
      }
      return null;
    }

    function cellParts(td) {
      let text = "";
      try { text = (td.innerText || "").replace(/\s+/g, " ").trim(); } catch (_) {}
      let title = "";
      try {
        title = td.getAttribute("title") || "";
        if (!title) {
          const node = td.querySelector("[title]");
          if (node) title = node.getAttribute("title") || "";
        }
      } catch (_) {}
      const ctrl = !text ? readControlValue(td) : null;
      if (ctrl && ctrl.text) {
        return { el: td, text: ctrl.text, title: String(title || "").trim(), alt: ctrl.alt || "", controlEl: ctrl.el, rating: null, ratingEl: null };
      }
      if (!text || STAR_TEXT_RE.test(text)) {
        const rating = readRatingValue(td);
        if (rating) {
          return { el: td, text: String(rating.value), title: String(title || "").trim(), alt: "", controlEl: null, rating: rating.value, ratingEl: rating.el };
        }
      }
      return { el: td, text: text, title: String(title || "").trim(), alt: "", controlEl: null, rating: null, ratingEl: null };
    }

    function matchHow(value, cell, path) {
      if (value == null || typeof value === "object" || typeof value === "boolean") return "";
      const numeric = typeof value === "number" ? (Number.isFinite(value) ? value : null) : __locusCtx.numericString(String(value).trim(), path);

      if (cell.rating != null) {
        if (numeric !== null && Math.abs(numeric - cell.rating) <= 1e-6) return "rating";
        return "";
      }

      const forms = formsOf(value, path);
      const blobs = [];
      if (cell.text) blobs.push(cell.text);
      if (cell.title && cell.title !== cell.text) blobs.push(cell.title);
      if (cell.alt && cell.alt !== cell.text && cell.alt !== cell.title) blobs.push(cell.alt);

      for (let i = 0; i < blobs.length; i++) {
        const blob = blobs[i];
        for (let j = 0; j < forms.length; j++) {
          if (blob === forms[j]) return "exact";
        }
        if (numeric !== null && __locusCtx.numbersClose(numeric, __locusCtx.parseLooseNumber(blob))) return "format";
        if (numeric !== null) {
          const unitNum = parseUnitNumber(blob);
          if (unitNum && Math.abs(numeric - unitNum.value) <= 1e-6) return "unit";
        }
        if (matchDate(value, blob)) return "date";
        if (maskMatch(blob, value)) return "mask";
        const raw = String(value);
        const clipped = blob.replace(/[…\.]+$/g, "");
        if (clipped && clipped.length >= 4 && raw.indexOf(clipped) === 0 && clipped !== raw) return "prefix";
      }
      return "";
    }

    function findRecordArrays(node, path, out, depth) {
      if (node == null || depth > 5) return;
      if (Array.isArray(node)) {
        const objs = [];
        for (let i = 0; i < node.length && objs.length < 40; i++) {
          const item = node[i];
          if (item && typeof item === "object" && !Array.isArray(item)) objs.push(item);
        }
        if (objs.length >= 2 && Object.keys(objs[0]).length >= 2) out.push({ path: path || "records", items: objs });
        return;
      }
      if (typeof node !== "object") return;
      const keys = Object.keys(node);
      for (let i = 0; i < keys.length; i++) {
        findRecordArrays(node[keys[i]], path ? path + "." + keys[i] : keys[i], out, depth + 1);
      }
    }

    function mainTableRows(table) {
      const scope = table.querySelector(".el-table__body-wrapper") || table;
      const rows = scope.querySelectorAll("tbody tr");
      const out = [];
      for (let i = 0; i < rows.length; i++) {
        if (rows[i].querySelector("td") && __locusCtx.isVisible(rows[i])) out.push(rows[i]);
      }
      return out;
    }

    function tablesOnPage() {
      const found = [];
      const els = document.querySelectorAll(".el-table, table");
      for (let i = 0; i < els.length; i++) {
        const el = els[i];
        const vis = __locusCtx.isVisible(el);
        __locusCtx.tableVisibility.set(el, vis);
        if (!vis) continue;
        if (el.closest && el.closest(".el-table__fixed, .el-table__fixed-right")) continue;
        if (el.tagName === "TABLE" && el.closest && el.closest(".el-table")) continue;
        if (!mainTableRows(el).length) continue;
        found.push(el);
      }
      return found;
    }

    function recordArraysFor(record) {
      const cache = __locusCtx.getRecordCache ? __locusCtx.getRecordCache(record) : null;
      if (cache && cache.recordArrays !== null) return cache.recordArrays;
      const data = __locusCtx.parsedRecordJson ? __locusCtx.parsedRecordJson(record) : null;
      const arrays = [];
      if (data && typeof data === "object") findRecordArrays(data, "", arrays, 0);
      if (cache) cache.recordArrays = arrays;
      return arrays;
    }

    function recordScopesFor(record) {
      const cache = __locusCtx.getRecordCache ? __locusCtx.getRecordCache(record) : null;
      if (cache && cache.objectScopes !== null) return cache.objectScopes;
      const data = __locusCtx.parsedRecordJson ? __locusCtx.parsedRecordJson(record) : null;
      const scopes = (data && typeof data === "object") ? extractObjectScopes(data) : [];
      if (cache) cache.objectScopes = scopes;
      return scopes;
    }

    function rowCellInfos(row) {
      const cells = row.querySelectorAll("td");
      const infos = new Array(cells.length);
      for (let i = 0; i < cells.length; i++) infos[i] = cellParts(cells[i]);
      return infos;
    }

    function scoreTableRow(rowOrInfos, item, arrayPath, index) {
      const infos = Array.isArray(rowOrInfos) ? rowOrInfos : rowCellInfos(rowOrInfos);
      const keys = Object.keys(item);
      let strong = 0;
      const used = new Set();
      const hits = [];
      for (let k = 0; k < keys.length; k++) {
        const key = keys[k];
        const value = item[key];
        if (value == null || typeof value === "object") continue;
        let chosen = -1;
        for (let c = 0; c < infos.length; c++) {
          if (used.has(c)) continue;
          const named = infos[c].el.getAttribute && infos[c].el.getAttribute("data-k");
          if (named === key && matchHow(value, infos[c], key)) { chosen = c; break; }
        }
        if (chosen < 0) {
          for (let c = 0; c < infos.length; c++) {
            if (used.has(c)) continue;
            if (!matchHow(value, infos[c], key)) continue;
            chosen = c;
            break;
          }
        }
        if (chosen < 0) continue;
        used.add(chosen);
        if (!lowInfoValue(value)) strong++;
        hits.push({
          el: infos[chosen].el,
          path: arrayPath + "[" + index + "]." + key,
          text: infos[chosen].text || infos[chosen].title,
          matchedText: infos[chosen].text,
          matchedTitle: infos[chosen].title,
          matchedRating: infos[chosen].rating != null ? infos[chosen].rating : null,
          control: !!infos[chosen].controlEl,
          raw: String(value),
          numeric: typeof value === "number",
          score: lowInfoValue(value) ? 0.45 : 0.92
        });
      }
      return { strong: strong, hits: hits };
    }

    function buildTableSnapshots(tables) {
      const snapshots = [];
      for (let t = 0; t < tables.length; t++) {
        const table = tables[t];
        if (__locusCtx.isTooLarge(table) || __locusCtx.isOurNode(table)) continue;
        const rows = mainTableRows(table);
        if (!rows.length) continue;
        const rowInfos = new Array(rows.length);
        for (let r = 0; r < rows.length; r++) rowInfos[r] = rowCellInfos(rows[r]);
        snapshots.push({ table: table, rows: rows, rowInfos: rowInfos });
      }
      return snapshots;
    }

    function alignRecord(record, precomputedTables) {
      const snapshots = Array.isArray(precomputedTables) && precomputedTables.length && precomputedTables[0] && precomputedTables[0].rowInfos
        ? precomputedTables
        : buildTableSnapshots(precomputedTables || tablesOnPage());
      if (!snapshots.length) return null;
      const arrays = recordArraysFor(record);
      if (!arrays.length) return null;
      let best = null;
      for (let a = 0; a < arrays.length; a++) {
        const arr = arrays[a];
        for (let t = 0; t < snapshots.length; t++) {
          const snap = snapshots[t];
          const table = snap.table;
          const rowInfos = snap.rowInfos;
          const ranked = [];
          for (let r = 0; r < rowInfos.length; r++) {
            let top = null;
            for (let i = 0; i < arr.items.length; i++) {
              const scored = scoreTableRow(rowInfos[r], arr.items[i], arr.path, i);
              if (scored.strong >= 2 && (!top || scored.strong > top.strong)) {
                top = { row: r, index: i, strong: scored.strong, hits: scored.hits };
              }
            }
            if (top) ranked.push(top);
          }
          ranked.sort(function (x, y) { return y.strong - x.strong; });
          const usedRow = new Set();
          const usedItem = new Set();
          const chosen = [];
          for (let i = 0; i < ranked.length; i++) {
            if (usedRow.has(ranked[i].row) || usedItem.has(ranked[i].index)) continue;
            usedRow.add(ranked[i].row);
            usedItem.add(ranked[i].index);
            chosen.push(ranked[i]);
          }
          if (chosen.length < 2) continue;
          if (!best || chosen.length > best.rows) {
            const hits = [];
            for (let i = 0; i < chosen.length; i++) {
              for (let j = 0; j < chosen[i].hits.length; j++) hits.push(chosen[i].hits[j]);
            }
            best = { table: table, rows: chosen.length, hits: hits, completedAt: record.completedAt || 0, record: record };
          }
        }
      }
      return best;
    }

    function dropInsideTable(recordId, tableEl, fieldsOnly) {
      const m = fieldsOnly ? null : state.mappings.get(recordId);
      if (m) {
        m.containers = (m.containers || []).filter(function (c) {
          return !(c.el && __locusCtx.overlaps(c.el, tableEl));
        });
        if (!m.containers.some(function (c) { return c.reason === "data"; })) {
          const timing = m.containers.some(function (c) { return c.reason === "timing"; });
          m.reason = timing ? "timing" : "";
          m.confidence = timing ? 0.4 : 0;
        }
      }
      state.fieldHits = state.fieldHits.filter(function (h) {
        if (h.recordId !== recordId) return true;
        return !(h.el && (tableEl === h.el || (tableEl.contains && tableEl.contains(h.el))));
      });
    }

    function applyTableClaim(claim, fieldsOnly) {
      const record = claim.record;
      const tableEl = claim.table;
      if (!fieldsOnly) {
        const m = __locusCtx.getMapping(record.id);
        const kept = (m.containers || []).filter(function (c) {
          return c.el && c.reason === "data" && !__locusCtx.overlaps(c.el, tableEl);
        }).map(function (c) { return { el: c.el, confidence: c.confidence || 0.8 }; });
        kept.push({ el: tableEl, confidence: 0.94 });
        __locusCtx.setDataMapping(record, kept, claim.hits.map(function (h) { return h.raw; }));
      }
      state.fieldHits = state.fieldHits.filter(function (h) {
        if (h.recordId !== record.id) return true;
        return !(h.el && (tableEl === h.el || tableEl.contains(h.el)));
      });
      for (let i = 0; i < claim.hits.length; i++) {
        const h = claim.hits[i];
        state.fieldHits.push({ ...h, recordId: record.id });
      }
    }

    function isTableLabelCell(cell) {
      if (!cell) return false;
      if (cell.tagName === "TH" && cell.scope !== "col") return true;
      const cls = classNameOf(cell).toLowerCase();
      if (/(?:label|key|title|term|caption)/.test(cls)) return true;
      const text = ((cell.innerText || "").replace(/\s+/g, " ").trim());
      if (text && text.length <= 20 && /[:：]$/.test(text)) return true;
      return false;
    }

    function keyValueRows(table) {
      const all = table.rows ? Array.from(table.rows) : [];
      const rows = [];
      let rowsWithPairs = 0;

      // Pass 1: TH + TD pairs (supports multiple pairs per row: th td th td)
      for (let i = 0; i < all.length && rows.length < 80; i++) {
        const cells = Array.from(all[i].cells || []);
        let foundInRow = false;
        for (let c = 0; c < cells.length - 1; c++) {
          if (cells[c].tagName === "TH" && cells[c].scope !== "col" && cells[c + 1].tagName === "TD") {
            rows.push({ header: cells[c], value: cells[c + 1] });
            foundInRow = true;
            c++;
          }
        }
        if (foundInRow) rowsWithPairs++;
      }
      if (rows.length >= 2 && rowsWithPairs >= all.length * 0.5) return rows;

      // Pass 2: Descriptions tables using TD(label) + TD(value) or AntD TD containing label + content
      if (table.tHead) return [];
      const descRows = [];
      let descRowCount = 0;
      for (let i = 0; i < all.length && descRows.length < 80; i++) {
        const cells = Array.from(all[i].cells || []);
        let foundInRow = false;
        for (let c = 0; c < cells.length; c++) {
          const cell = cells[c];
          const innerLabel = cell.querySelector && cell.querySelector(".el-descriptions-item__label, .ant-descriptions-item-label");
          const innerContent = cell.querySelector && cell.querySelector(".el-descriptions-item__content, .ant-descriptions-item-content");
          if (innerLabel && innerContent && innerLabel !== innerContent) {
            descRows.push({ header: innerLabel, value: innerContent });
            foundInRow = true;
            continue;
          }
          if (c + 1 < cells.length && isTableLabelCell(cell) && !isTableLabelCell(cells[c + 1])) {
            descRows.push({ header: cell, value: cells[c + 1] });
            foundInRow = true;
            c++;
          }
        }
        if (foundInRow) descRowCount++;
      }
      if (descRows.length >= 2 && descRowCount >= all.length * 0.5) return descRows;
      return [];
    }

    function matchQualityBonus(how) {
      if (how === "exact") return 1.0;
      if (how === "rating") return 0.96;
      if (how === "format") return 0.94;
      if (how === "unit") return 0.92;
      if (how === "date") return 0.9;
      if (how === "mask") return 0.88;
      if (how === "prefix") return 0.82;
      return 0;
    }

    function isStrongSlotMatch(leaf, slot, how) {
      if (leaf.meta) return false;
      if (how === "rating") return false;
      if (lowInfoValue(leaf.value)) return false;
      if (typeof leaf.value === "number" && Math.abs(leaf.value) < 100 && how === "unit") return false;
      if (slot.kind === "value" && typeof leaf.value === "number" && Math.abs(leaf.value) < 100) return false;
      return true;
    }

    function pickBestLeafForSlot(slot, leaves, used, allowLowInfo) {
      const named = slot.valueEl && slot.valueEl.getAttribute && slot.valueEl.getAttribute("data-k");
      let bestIdx = -1;
      let bestHow = "";
      let bestRank = -Infinity;

      for (let i = 0; i < leaves.length; i++) {
        if (used.has(i)) continue;
        const leaf = leaves[i];
        const low = lowInfoValue(leaf.value);
        if (!allowLowInfo && (low || leaf.meta)) continue;
        if (leaf.meta && low) continue;

        const how = matchHow(leaf.value, slot.parts, leaf.path);
        if (!how) continue;

        // Guard against random unlabeled low-info digits/single-char matches
        if (slot.kind === "value" && low) {
          if (how !== "rating" && how !== "unit" && how !== "date") {
            const rawStr = String(leaf.value).trim();
            if (typeof leaf.value === "number" || rawStr.length < 2) continue;
          }
        }
        if (leaf.meta && (how === "unit" || how === "rating")) continue;

        let rank = matchQualityBonus(how);
        const leafKey = leaf.path.split(".").pop().replace(/\[\d*\]/g, "");
        if (named && leafKey === named) rank += 3.0;
        const affinity = labelKeyAffinity(slot.labelText, leaf.path, how, slot.parts.text);
        rank += affinity;
        if (leaf.meta) rank -= 2.0;
        if (!low) rank += 0.3;

        if (rank > bestRank) {
          bestRank = rank;
          bestIdx = i;
          bestHow = how;
        }
      }
      return bestIdx >= 0 ? { index: bestIdx, how: bestHow, rank: bestRank } : null;
    }

    function scoreSlotsAgainstScope(slots, scope) {
      const leaves = scope.leaves;
      if (!leaves || !leaves.length) return null;
      const used = new Set();
      const matched = new Array(slots.length);
      let strong = 0;
      let totalRank = 0;

      // Phase 1: Match strong / non-low-info fields first so they anchor the container
      for (let s = 0; s < slots.length; s++) {
        const pick = pickBestLeafForSlot(slots[s], leaves, used, false);
        if (!pick) continue;
        const leaf = leaves[pick.index];
        if (!isStrongSlotMatch(leaf, slots[s], pick.how)) continue;
        used.add(pick.index);
        matched[s] = { leaf: leaf, how: pick.how, rank: pick.rank, strong: true };
        strong++;
        totalRank += pick.rank;
      }

      if (strong < 2) return null;

      // Phase 2: Match remaining fields (short strings like 女/护照, 10分, star ratings 4.5/5, etc.)
      for (let s = 0; s < slots.length; s++) {
        if (matched[s]) continue;
        const pick = pickBestLeafForSlot(slots[s], leaves, used, true);
        if (!pick) continue;
        const leaf = leaves[pick.index];
        used.add(pick.index);
        const isStrong = isStrongSlotMatch(leaf, slots[s], pick.how);
        if (isStrong) strong++;
        matched[s] = { leaf: leaf, how: pick.how, rank: pick.rank, strong: isStrong };
        totalRank += pick.rank;
      }

      const hits = [];
      for (let s = 0; s < slots.length; s++) {
        const m = matched[s];
        if (!m) continue;
        const slot = slots[s];
        const leaf = m.leaf;
        const hitEl = (slot.parts.ratingEl && slot.kind === "kv") ? slot.valueEl :
          (slot.parts.controlEl && slot.kind === "value") ? slot.parts.controlEl : slot.valueEl;
        const shownText = slot.inline ? slot.inlineValue : (slot.parts.text || slot.parts.title);
        hits.push({
          el: hitEl,
          labelEl: slot.labelEl || null,
          labelText: slot.labelText || "",
          inline: !!slot.inline,
          sectionEl: slot.sectionEl || null,
          path: leaf.path,
          text: shownText,
          matchedText: slot.inline ? slot.fullText : slot.parts.text,
          matchedTitle: slot.parts.title || "",
          matchedRating: slot.parts.rating != null ? slot.parts.rating : null,
          control: !!slot.parts.controlEl,
          raw: String(leaf.value),
          numeric: typeof leaf.value === "number",
          score: lowInfoValue(leaf.value) ? 0.55 : 0.92
        });
      }

      return {
        strong: strong,
        matchedCount: hits.length,
        totalRank: totalRank,
        scopeSize: leaves.length,
        fromArray: !!scope.fromArray,
        hits: hits
      };
    }

    function scoreKeyValue(rowsOrSlots, record, precomputedScopes) {
      const scopes = precomputedScopes || recordScopesFor(record);
      if (!scopes.length) return null;
      const slots = rowsOrSlots.length && rowsOrSlots[0].kind === "kv"
        ? rowsOrSlots
        : rowsOrSlots.map(function (row) {
            return {
              kind: "kv",
              labelEl: row.header,
              labelText: cleanLabelText(row.header.innerText || row.header.textContent || ""),
              valueEl: row.value,
              parts: cellParts(row.value)
            };
          });
      let best = null;
      for (let i = 0; i < scopes.length; i++) {
        const scored = scoreSlotsAgainstScope(slots, scopes[i]);
        if (!scored) continue;
        if (!best ||
            scored.strong > best.strong ||
            (scored.strong === best.strong && scored.matchedCount > best.matchedCount) ||
            (scored.strong === best.strong && scored.matchedCount === best.matchedCount && scored.totalRank > best.totalRank) ||
            (scored.strong === best.strong && scored.matchedCount === best.matchedCount && Math.abs(scored.totalRank - best.totalRank) < 1e-6 && scored.scopeSize < best.scopeSize)) {
          best = scored;
        }
      }
      return best;
    }

    function alignKeyValueTables(fieldsOnly, claimedTables, recordScopes) {
      const scopesList = recordScopes || collectRecordScopes();
      if (!scopesList.length) return;
      const tables = document.querySelectorAll("table");
      for (let t = 0; t < tables.length; t++) {
        const table = tables[t];
        if (!__locusCtx.isVisible(table) || __locusCtx.isOurNode(table) || __locusCtx.isTooLarge(table)) continue;
        if (table.closest && table.closest(".el-table__fixed, .el-table__fixed-right, .el-table")) continue;
        if (claimedTables && claimedTables.some(function (ct) { return __locusCtx.overlaps(ct, table); })) continue;
        const rows = keyValueRows(table);
        if (!rows.length) continue;
        const slots = rows.map(function (row) {
          return {
            kind: "kv",
            labelEl: row.header,
            labelText: cleanLabelText(row.header.innerText || row.header.textContent || ""),
            valueEl: row.value,
            parts: cellParts(row.value)
          };
        });
        let best = null;
        for (let i = 0; i < scopesList.length; i++) {
          const item = scopesList[i];
          const record = item.record;
          const scored = scoreKeyValue(slots, record, item.scopes);
          if (!scored) continue;
          if (!best ||
              scored.strong > best.strong ||
              (scored.strong === best.strong && scored.matchedCount > best.matchedCount) ||
              (scored.strong === best.strong && scored.matchedCount === best.matchedCount && !scored.fromArray && best.fromArray) ||
              (scored.strong === best.strong && scored.matchedCount === best.matchedCount && scored.fromArray === best.fromArray && (record.completedAt || 0) > (best.record.completedAt || 0))) {
            best = { table: table, hits: scored.hits, strong: scored.strong, matchedCount: scored.matchedCount, fromArray: scored.fromArray, record: record };
          }
        }
        if (best) {
          applyTableClaim(best, fieldsOnly);
          if (claimedTables) claimedTables.push(table);
          for (let r = 0; r < state.records.length; r++) {
            if (state.records[r].id === best.record.id) continue;
            dropInsideTable(state.records[r].id, table, fieldsOnly);
          }
        }
      }
    }

    function insideAny(el, list) {
      if (!el || !list || !list.length) return false;
      for (let i = 0; i < list.length; i++) {
        if (list[i] === el || (list[i].contains && list[i].contains(el))) return true;
      }
      return false;
    }

    function directTextLength(el) {
      let len = 0;
      for (let n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3) len += (n.nodeValue || "").trim().length;
      }
      return len;
    }

    function shortLabelText(el) {
      if (!el || el.nodeType !== 1 || __locusCtx.isOurNode(el)) return "";
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SVG|IMG|INPUT|TEXTAREA|SELECT|BUTTON|TABLE|UL|OL|FORM|HEADER|FOOTER|NAV|H1|H2|H3|H4|H5|H6)$/.test(el.tagName)) return "";
      if (!__locusCtx.isVisible(el)) return "";
      if (el.querySelector && el.querySelector("table, form, input, textarea, select")) return "";
      let text = "";
      try { text = (el.innerText || "").replace(/\s+/g, " ").trim(); } catch (_) {}
      if (!text || text.length > 26 || text.indexOf("\n") !== -1) return "";
      if (/^[*＊]+$/.test(text)) return "";
      return text;
    }

    function isShortLabelElement(el) {
      return !!shortLabelText(el);
    }

    function hasColonSuffix(el, precomputedText) {
      let text = precomputedText != null ? precomputedText : "";
      if (precomputedText == null) {
        try { text = (el.innerText || "").replace(/\s+/g, " ").trim(); } catch (_) {}
      }
      if (/[:：]$/.test(text) && cleanLabelText(text).length >= 1) return true;
      try {
        const after = getComputedStyle(el, "::after").content;
        if (after && after !== "none" && /[:：]/.test(after)) return true;
      } catch (_) {}
      return false;
    }

    function isVisuallyAdjacent(labelEl, valueEl) {
      try {
        const a = labelEl.getBoundingClientRect();
        const b = valueEl.getBoundingClientRect();
        if (!(a.width || a.height) || !(b.width || b.height)) return false;
        // Same horizontal line: value is to the right of label
        const yOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (yOverlap >= Math.min(a.height, b.height) * 0.25 && b.left >= a.left - 2 && b.left - a.right <= 120) return true;
        // Stacked vertically: value directly below label
        const xOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        if (xOverlap >= Math.min(a.width, b.width) * 0.25 && b.top >= a.bottom - 4 && b.top - a.bottom <= 24) return true;
      } catch (_) {}
      return false;
    }

    function hasReadableValue(el) {
      if (!el || el.nodeType !== 1 || __locusCtx.isOurNode(el) || !__locusCtx.isVisible(el)) return false;
      if (__locusCtx.isTooLarge(el)) return false;
      if (el.tagName === "BUTTON" || (el.getAttribute && el.getAttribute("role") === "button")) return false;
      const parts = cellParts(el);
      return !!(parts.text || parts.title || parts.rating != null || parts.controlEl);
    }

    function nextVisibleSibling(el) {
      let cur = el.nextElementSibling;
      while (cur) {
        if (!__locusCtx.isOurNode(cur) && __locusCtx.isVisible(cur)) return cur;
        cur = cur.nextElementSibling;
      }
      return null;
    }

    function collectKeyValuePairs(claimedTables) {
      const pairs = [];
      const usedLabels = new Set();
      const usedValues = new Set();

      function register(labelEl, valueEl, itemEl, opts) {
        if (!labelEl || !valueEl) return false;
        if (insideAny(labelEl, claimedTables) || insideAny(valueEl, claimedTables)) return false;
        if (__locusCtx.isOurNode(labelEl) || __locusCtx.isOurNode(valueEl)) return false;
        if (!__locusCtx.isVisible(labelEl) || !__locusCtx.isVisible(valueEl)) return false;
        if (usedLabels.has(labelEl) || (!opts?.inline && usedValues.has(valueEl))) return false;
        if (!opts?.inline && (labelEl === valueEl || labelEl.contains(valueEl) || valueEl.contains(labelEl))) return false;
        const labelText = opts?.labelText != null ? opts.labelText : cleanLabelText(labelEl.innerText || labelEl.textContent || "");
        if (!labelText || labelText.length > 24) return false;
        const parts = opts?.inline
          ? { el: valueEl, text: opts.inlineValue, title: "", alt: "", controlEl: null, rating: null, ratingEl: null }
          : cellParts(valueEl);
        if (!parts.text && !parts.title && parts.rating == null && !parts.controlEl) return false;
        usedLabels.add(labelEl);
        usedValues.add(valueEl);
        pairs.push({
          kind: "kv",
          labelEl: labelEl,
          labelText: labelText,
          valueEl: valueEl,
          itemEl: itemEl || labelEl.parentElement || labelEl,
          parts: parts,
          inline: !!(opts && opts.inline),
          inlineValue: (opts && opts.inlineValue) || "",
          fullText: (opts && opts.fullText) || ""
        });
        return true;
      }

      // P1a: Semantic <dl> -> <dt> + <dd>
      const dts = document.querySelectorAll("dl > dt");
      for (let i = 0; i < dts.length && pairs.length < 200; i++) {
        const dd = nextVisibleSibling(dts[i]);
        if (dd && dd.tagName === "DD") register(dts[i], dd, dts[i].parentElement);
      }

      // P1b: Known UI framework form / descriptions / metric items
      const itemSelectors = [
        [".el-form-item", ".el-form-item__label", ".el-form-item__content"],
        [".ant-form-item", ".ant-form-item-label", ".ant-form-item-control-input-content, .ant-form-item-control"],
        [".arco-form-item", ".arco-form-item-label-col", ".arco-form-item-wrapper-col"],
        [".n-form-item", ".n-form-item-label", ".n-form-item-blank"],
        [".ivu-form-item", ".ivu-form-item-label", ".ivu-form-item-content"],
        [".el-descriptions-item__container", ".el-descriptions-item__label", ".el-descriptions-item__content"],
        [".ant-descriptions-item-container", ".ant-descriptions-item-label", ".ant-descriptions-item-content"],
        [".van-field", ".van-field__label", ".van-field__value"],
        [".van-cell", ".van-cell__title", ".van-cell__value"],
        [".stat", ".label, .muted, span:first-child", ".value, b, strong"]
      ];
      for (let s = 0; s < itemSelectors.length && pairs.length < 300; s++) {
        const [itemSel, labelSel, valSel] = itemSelectors[s];
        const items = document.querySelectorAll(itemSel);
        for (let i = 0; i < items.length && pairs.length < 300; i++) {
          const item = items[i];
          if (insideAny(item, claimedTables) || __locusCtx.isOurNode(item) || !__locusCtx.isVisible(item)) continue;
          const labelEl = item.querySelector(labelSel);
          const valueEl = item.querySelector(valSel);
          if (labelEl && valueEl && labelEl !== valueEl && !labelEl.contains(valueEl) && !valueEl.contains(labelEl)) {
            if (isShortLabelElement(labelEl)) register(labelEl, valueEl, item);
          }
        }
      }

      // P2: Generic <label> + sibling value
      const labels = document.querySelectorAll("label");
      for (let i = 0; i < labels.length && pairs.length < 350; i++) {
        const lbl = labels[i];
        if (usedLabels.has(lbl) || insideAny(lbl, claimedTables) || !isShortLabelElement(lbl)) continue;
        const sib = nextVisibleSibling(lbl);
        if (sib && sib.tagName !== "LABEL" && !hasColonSuffix(sib) && isVisuallyAdjacent(lbl, sib) && hasReadableValue(sib)) {
          register(lbl, sib, lbl.parentElement);
        }
      }

      // P3 & P4: Bounded DOM walk for colon-terminated labels + adjacent values & inline "Label：Value"
      const root = document.body || document.documentElement;
      if (!root) return pairs;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
        acceptNode: function (el) {
          if (__locusCtx.isOurNode(el) || __locusCtx.SKIP_TAGS.has(el.tagName)) return NodeFilter.FILTER_REJECT;
          if (insideAny(el, claimedTables)) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });

      const inlineCandidates = [];
      let scanned = 0;
      let el;
      while ((el = walker.nextNode()) && scanned < MAX_SCAN_NODES && pairs.length < 400) {
        scanned++;
        if (usedLabels.has(el) || usedValues.has(el)) continue;
        if (el.tagName === "TABLE" || el.tagName === "THEAD" || el.tagName === "TBODY" || el.tagName === "TR" || el.tagName === "TH" || el.tagName === "TD") continue;

        const labelRaw = shortLabelText(el);
        if (labelRaw && hasColonSuffix(el, labelRaw)) {
          const sib = nextVisibleSibling(el);
          if (sib && !usedValues.has(sib) && !hasColonSuffix(sib) && isVisuallyAdjacent(el, sib) && hasReadableValue(sib)) {
            register(el, sib, el.parentElement);
            continue;
          }
        }

        // Check for leaf inline "Label：Value" (e.g. <div>活动名称：测试活动1012</div>)
        if (!el.children.length || (el.children.length <= 2 && directTextLength(el) >= 3)) {
          if (!/^(DIV|P|SPAN|LI|DD)$/.test(el.tagName)) continue;
          if (!__locusCtx.isVisible(el)) continue;
          let fullText = "";
          try { fullText = (el.innerText || "").replace(/\s+/g, " ").trim(); } catch (_) {}
          if (!fullText || fullText.length < 4 || fullText.length > 140 || fullText.indexOf("·") !== -1) continue;
          const m = fullText.match(/^[*＊]?\s*([^:：\n]{1,16})[:：]\s*([^\n]{1,120})$/);
          if (!m) continue;
          const lbl = cleanLabelText(m[1]);
          const val = m[2].trim();
          if (!lbl || !val || /^https?$/i.test(lbl) || /^\d+$/.test(lbl)) continue;
          inlineCandidates.push({ el: el, labelText: lbl, inlineValue: val, fullText: fullText, parent: el.parentElement });
        }
      }

      // Only accept inline "Label：Value" elements when at least 2 share a close container
      const inlineByParent = new Map();
      for (let i = 0; i < inlineCandidates.length; i++) {
        const c = inlineCandidates[i];
        const key = c.parent || c.el;
        if (!inlineByParent.has(key)) inlineByParent.set(key, []);
        inlineByParent.get(key).push(c);
      }
      inlineByParent.forEach(function (list) {
        if (list.length < 2) return;
        for (let i = 0; i < list.length; i++) {
          const c = list[i];
          if (usedLabels.has(c.el) || usedValues.has(c.el)) continue;
          register(c.el, c.el, c.parent || c.el, {
            inline: true,
            labelText: c.labelText,
            inlineValue: c.inlineValue,
            fullText: c.fullText
          });
        }
      });

      return pairs;
    }

    function hasCardBoundary(el) {
      if (!el || el.nodeType !== 1) return false;
      if (/^(FORM|FIELDSET|DL|SECTION|ARTICLE)$/.test(el.tagName)) return true;
      const cls = classNameOf(el).toLowerCase();
      if (/(?:^|[\s_-])(el-form|ant-form|el-descriptions|ant-descriptions|el-card|ant-card|card|panel|detail|info-box|eval-box|form-box|section|block)(?:$|[\s_-])/.test(cls)) {
        return true;
      }
      try {
        const st = getComputedStyle(el);
        const bw = parseFloat(st.borderTopWidth) || 0;
        const bbw = parseFloat(st.borderBottomWidth) || 0;
        if (bw >= 0.5 && bbw >= 0.5 && st.borderTopStyle !== "none" && st.borderBottomStyle !== "none") {
          const r = el.getBoundingClientRect();
          if (r.height >= 48 && r.width >= 160) return true;
        }
        if (st.boxShadow && st.boxShadow !== "none") {
          const r = el.getBoundingClientRect();
          if (r.height >= 48 && r.width >= 160) return true;
        }
      } catch (_) {}
      return false;
    }

    function containsAny(el, list) {
      if (!el || !list || !list.length) return false;
      for (let i = 0; i < list.length; i++) {
        if (el === list[i] || (el.contains && el.contains(list[i]))) return true;
      }
      return false;
    }

    function detailContainerFor(itemEl, claimedTables) {
      let cur = itemEl;
      let fallback = itemEl;
      for (let depth = 0; cur && cur !== document.body && cur !== document.documentElement && depth < 8; depth++) {
        if (__locusCtx.isOurNode(cur) || __locusCtx.isTooLarge(cur)) break;
        if (containsAny(cur, claimedTables)) break;
        if (depth >= 1 && hasCardBoundary(cur)) return cur;
        if (depth >= 1) fallback = cur;
        cur = cur.parentElement;
      }
      return fallback;
    }

    function collectUnlabeledSlots(box, kvPairs, claimedTables, nestedBoxes) {
      const slots = [];
      const seenEl = new Set();
      function insideKv(el) {
        for (let i = 0; i < kvPairs.length; i++) {
          const p = kvPairs[i];
          if (p.labelEl === el || p.labelEl.contains(el) || p.valueEl === el || p.valueEl.contains(el)) return true;
        }
        return false;
      }
      function insideOtherBox(el) {
        for (let i = 0; i < nestedBoxes.length; i++) {
          if (nestedBoxes[i] === el || nestedBoxes[i].contains(el)) return true;
        }
        return false;
      }

      // 1. Standalone rating widgets inside box
      if (box.querySelectorAll) {
        const ratings = box.querySelectorAll(".el-rate, .ant-rate, .van-rate, [role='slider'][aria-valuenow], [role='meter'][aria-valuenow]");
        for (let i = 0; i < ratings.length && slots.length < 100; i++) {
          const el = ratings[i];
          if (seenEl.has(el) || insideKv(el) || insideAny(el, claimedTables) || insideOtherBox(el)) continue;
          if (!__locusCtx.isVisible(el)) continue;
          const r = readRatingValueOn(el);
          if (!r) continue;
          seenEl.add(el);
          slots.push({
            kind: "value",
            labelEl: null,
            labelText: "",
            valueEl: el,
            sectionEl: box,
            parts: { el: el, text: String(r.value), title: "", alt: "", controlEl: null, rating: r.value, ratingEl: el }
          });
        }

        // 2. Standalone form inputs inside box
        const controls = box.querySelectorAll("input, textarea, select");
        for (let i = 0; i < controls.length && slots.length < 100; i++) {
          const el = controls[i];
          if (seenEl.has(el) || insideKv(el) || insideAny(el, claimedTables) || insideOtherBox(el)) continue;
          if (!__locusCtx.isVisible(el)) continue;
          const c = readControlValue(el);
          if (!c) continue;
          seenEl.add(el);
          slots.push({
            kind: "value",
            labelEl: null,
            labelText: "",
            valueEl: el,
            sectionEl: box,
            parts: { el: el, text: c.text, title: "", alt: c.alt || "", controlEl: el, rating: null, ratingEl: null }
          });
        }
      }

      // 3. Leaf text nodes inside box
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, {
        acceptNode: function (node) {
          const p = node.parentElement;
          if (!p || __locusCtx.SKIP_TAGS.has(p.tagName) || __locusCtx.isOurNode(p)) return NodeFilter.FILTER_REJECT;
          if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      let scanned = 0;
      let node;
      while ((node = walker.nextNode()) && scanned < 240 && slots.length < 120) {
        scanned++;
        const el = node.parentElement;
        if (!el || seenEl.has(el) || insideKv(el) || insideAny(el, claimedTables) || insideOtherBox(el)) continue;
        if (el.closest && el.closest("button, [role=button], .el-pagination, nav")) continue;
        if (!__locusCtx.isVisible(el)) continue;
        const trimmed = node.nodeValue.replace(/\s+/g, " ").trim();
        if (!trimmed || trimmed.length > 160) continue;
        // Skip decorative section titles like "-基本信息-" or colon labels
        if (/^[-—\s]+.{1,16}[-—\s]+$/.test(trimmed)) continue;
        seenEl.add(el);
        const parts = cellParts(el);
        if (!parts.text && trimmed) parts.text = trimmed;
        slots.push({
          kind: "value",
          labelEl: null,
          labelText: "",
          valueEl: el,
          sectionEl: box,
          parts: parts
        });
      }

      return slots;
    }

    function applyDetailClaim(claim, fieldsOnly, claimedTables) {
      const record = claim.record;
      const box = claim.box;
      if (!fieldsOnly && claim.claimRegion) {
        // If an outer ancestor is already data-mapped to this SAME record, keep the outer mapping
        const m = __locusCtx.getMapping(record.id);
        const alreadyCovered = (m.containers || []).some(function (c) {
          return c.el && c.reason === "data" && (c.el === box || c.el.contains(box));
        });
        if (!alreadyCovered) {
          const kept = (m.containers || []).filter(function (c) {
            return c.el && c.reason === "data" && !__locusCtx.overlaps(c.el, box);
          }).map(function (c) { return { el: c.el, confidence: c.confidence || 0.8 }; });
          kept.push({ el: box, confidence: 0.93 });
          __locusCtx.setDataMapping(record, kept, claim.hits.map(function (h) { return h.raw; }));
        }
        // Drop competing records inside this structured KV box
        for (let r = 0; r < state.records.length; r++) {
          if (state.records[r].id === record.id) continue;
          const otherM = state.mappings.get(state.records[r].id);
          if (otherM) {
            otherM.containers = (otherM.containers || []).filter(function (c) {
              return !(c.el && (c.el === box || box.contains(c.el)));
            });
          }
          state.fieldHits = state.fieldHits.filter(function (h) {
            if (h.recordId !== state.records[r].id) return true;
            return !(h.el && (box === h.el || box.contains(h.el)));
          });
        }
      }

      // Replace fieldHits inside box for this record (preserving any claimed nested table hits)
      state.fieldHits = state.fieldHits.filter(function (h) {
        if (h.recordId !== record.id) return true;
        if (insideAny(h.el, claimedTables)) return true;
        return !(h.el && (box === h.el || box.contains(h.el)));
      });
      for (let i = 0; i < claim.hits.length; i++) {
        const h = claim.hits[i];
        state.fieldHits.push({ ...h, sectionEl: box, recordId: record.id });
      }
    }

    function collectRecordScopes() {
      const recordScopes = [];
      for (let i = 0; i < state.records.length; i++) {
        const rec = state.records[i];
        const scopes = recordScopesFor(rec);
        if (scopes.length) recordScopes.push({ record: rec, scopes: scopes });
      }
      return recordScopes;
    }

    function alignDetailSections(fieldsOnly, claimedTables, precomputedRecordScopes) {
      const recordScopes = precomputedRecordScopes || collectRecordScopes();
      if (!recordScopes.length) return;

      const pairs = collectKeyValuePairs(claimedTables);
      const byBox = new Map();
      for (let i = 0; i < pairs.length; i++) {
        const box = detailContainerFor(pairs[i].itemEl, claimedTables);
        if (!box || __locusCtx.isTooLarge(box) || __locusCtx.isOurNode(box)) continue;
        if (!byBox.has(box)) byBox.set(box, { box: box, kvPairs: [], isStructuredKv: true });
        byBox.get(box).kvPairs.push(pairs[i]);
      }

      // Keep only genuine multi-item KV boxes (>= 2 KV pairs), or boxes that also hold unlabeled fields alongside >= 1 KV pair
      const candidates = [];
      byBox.forEach(function (entry) {
        if (entry.kvPairs.length >= 2) candidates.push(entry);
      });

      // Also include already-mapped non-table single-card containers so unlabeled fields (like 儿童1, 10分) get enriched
      const seenBoxes = new Set(candidates.map(function (c) { return c.box; }));
      state.mappings.forEach(function (m) {
        (m.containers || []).forEach(function (c) {
          if (!c.el || !c.el.isConnected || c.reason !== "data") return;
          if (c.el.tagName === "TABLE" || (c.el.classList && c.el.classList.contains("el-table"))) return;
          if (insideAny(c.el, claimedTables) || containsAny(c.el, claimedTables)) return;
          if (seenBoxes.has(c.el)) return;
          // Skip containers that already wrap a KV candidate box (we don't want to swallow sub-cards)
          for (const existing of seenBoxes) {
            if (c.el.contains(existing) || existing.contains(c.el)) return;
          }
          // Skip multi-item repeating list containers (e.g. #users-region with 3 .user cards)
          function hasRepeatingCards(rootEl) {
            const checkList = [rootEl];
            const kids = rootEl.children || [];
            for (let k = 0; k < kids.length && k < 6; k++) checkList.push(kids[k]);
            for (let ci = 0; ci < checkList.length; ci++) {
              const parent = checkList[ci];
              const ch = parent.children || [];
              if (ch.length < 2) continue;
              const counts = new Map();
              for (let k = 0; k < ch.length; k++) {
                const sig = ch[k].tagName + "|" + classNameOf(ch[k]);
                counts.set(sig, (counts.get(sig) || 0) + 1);
              }
              for (const n of counts.values()) {
                if (n >= 3) return true;
              }
            }
            return false;
          }
          if (hasRepeatingCards(c.el)) return;
          seenBoxes.add(c.el);
          candidates.push({ box: c.el, kvPairs: [], isStructuredKv: false });
        });
      });

      if (!candidates.length) return;

      const allBoxes = candidates.map(function (c) { return c.box; });
      const claims = [];

      for (let c = 0; c < candidates.length; c++) {
        const entry = candidates[c];
        const box = entry.box;
        const nestedBoxes = allBoxes.filter(function (other) { return other !== box && box.contains(other); });
        const kvSlots = entry.kvPairs.map(function (p) {
          return { ...p, sectionEl: box };
        });
        const unlabeledSlots = collectUnlabeledSlots(box, entry.kvPairs, claimedTables, nestedBoxes);
        const slots = kvSlots.concat(unlabeledSlots);
        if (slots.length < 2) continue;

        let best = null;
        for (let r = 0; r < recordScopes.length; r++) {
          const item = recordScopes[r];
          for (let s = 0; s < item.scopes.length; s++) {
            const scored = scoreSlotsAgainstScope(slots, item.scopes[s]);
            if (!scored) continue;
            if (!best ||
                scored.strong > best.strong ||
                (scored.strong === best.strong && scored.matchedCount > best.matchedCount) ||
                (scored.strong === best.strong && scored.matchedCount === best.matchedCount && !scored.fromArray && best.fromArray) ||
                (scored.strong === best.strong && scored.matchedCount === best.matchedCount && scored.fromArray === best.fromArray && scored.totalRank > best.totalRank + 0.05) ||
                (scored.strong === best.strong && scored.matchedCount === best.matchedCount && scored.fromArray === best.fromArray && Math.abs(scored.totalRank - best.totalRank) <= 0.05 && scored.scopeSize < best.scopeSize) ||
                (scored.strong === best.strong && scored.matchedCount === best.matchedCount && scored.fromArray === best.fromArray && Math.abs(scored.totalRank - best.totalRank) <= 0.05 && scored.scopeSize === best.scopeSize && (item.record.completedAt || 0) > (best.record.completedAt || 0))) {
              best = {
                box: box,
                record: item.record,
                hits: scored.hits,
                strong: scored.strong,
                matchedCount: scored.matchedCount,
                totalRank: scored.totalRank,
                scopeSize: scored.scopeSize,
                fromArray: scored.fromArray,
                claimRegion: entry.isStructuredKv
              };
            }
          }
        }
        if (best) claims.push(best);
      }

      // Drop outer box claims that merely wrap already-claimed inner boxes unless the outer adds unique hits
      const finalClaims = claims.filter(function (a) {
        return !claims.some(function (b) {
          return b !== a && a.box.contains(b.box) && a.matchedCount <= b.matchedCount;
        });
      });

      for (let i = 0; i < finalClaims.length; i++) {
        applyDetailClaim(finalClaims[i], fieldsOnly, claimedTables);
      }
    }

    function reconcileTables(fieldsOnly = false) {
      state.fieldHits = state.fieldHits.filter(function (h) { return h.el && h.el.isConnected; });
      if (!state.records.length) return;
      const tables = tablesOnPage();
      const claims = [];
      const claimedTables = [];
      if (tables.length) {
        const snapshots = buildTableSnapshots(tables);
        if (snapshots.length) {
          for (let i = 0; i < state.records.length; i++) {
            const claim = alignRecord(state.records[i], snapshots);
            if (claim) claims.push(claim);
          }
        }
      }
      const used = new Set();
      for (let i = 0; i < claims.length; i++) {
        if (used.has(i)) continue;
        const group = [claims[i]];
        used.add(i);
        for (let j = i + 1; j < claims.length; j++) {
          if (used.has(j)) continue;
          if (__locusCtx.overlaps(claims[i].table, claims[j].table)) {
            group.push(claims[j]);
            used.add(j);
          }
        }
        group.sort(function (a, b) {
          if (b.rows !== a.rows) return b.rows - a.rows;
          return (b.completedAt || 0) - (a.completedAt || 0);
        });
        const winner = group[0];
        applyTableClaim(winner, fieldsOnly);
        claimedTables.push(winner.table);
        for (let r = 0; r < state.records.length; r++) {
          if (state.records[r].id === winner.record.id) continue;
          dropInsideTable(state.records[r].id, winner.table, fieldsOnly);
        }
      }
      const recordScopes = collectRecordScopes();
      if (!recordScopes.length) return;
      alignKeyValueTables(fieldsOnly, claimedTables, recordScopes);
      alignDetailSections(fieldsOnly, claimedTables, recordScopes);
    }

    __locusCtx.lowInfoValue = lowInfoValue;
    __locusCtx.parseUnitNumber = parseUnitNumber;
    __locusCtx.dateFormsOf = dateFormsOf;
    __locusCtx.matchDate = matchDate;
    __locusCtx.isMetaKey = isMetaKey;
    __locusCtx.labelKeyAffinity = labelKeyAffinity;
    __locusCtx.extractObjectScopes = extractObjectScopes;
    __locusCtx.readRatingValue = readRatingValue;
    __locusCtx.readControlValue = readControlValue;
    __locusCtx.formsOf = formsOf;
    __locusCtx.maskMatch = maskMatch;
    __locusCtx.cellParts = cellParts;
    __locusCtx.matchHow = matchHow;
    __locusCtx.findRecordArrays = findRecordArrays;
    __locusCtx.mainTableRows = mainTableRows;
    __locusCtx.tablesOnPage = tablesOnPage;
    __locusCtx.scoreTableRow = scoreTableRow;
    __locusCtx.alignRecord = alignRecord;
    __locusCtx.dropInsideTable = dropInsideTable;
    __locusCtx.applyTableClaim = applyTableClaim;
    __locusCtx.reconcileTables = reconcileTables;
    __locusCtx.keyValueRows = keyValueRows;
    __locusCtx.scoreKeyValue = scoreKeyValue;
    __locusCtx.alignKeyValueTables = alignKeyValueTables;
    __locusCtx.alignDetailSections = alignDetailSections;
  }

  app.installTableAlign = installTableAlign;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      lowInfoValue: lowInfoValue,
      parseUnitNumber: parseUnitNumber,
      normalizeDateText: normalizeDateText,
      dateFormsOf: dateFormsOf,
      matchDate: matchDate,
      maskMatch: maskMatch,
      isMetaKey: isMetaKey,
      cleanLabelText: cleanLabelText,
      labelKeyAffinity: labelKeyAffinity,
      extractObjectScopes: extractObjectScopes,
      installTableAlign: installTableAlign
    };
  }
})(typeof globalThis !== "undefined" ? globalThis : this);

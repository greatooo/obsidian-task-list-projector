var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// main.ts
var main_exports = {};
__export(main_exports, {
  clearDocCache: () => clearDocCache,
  default: () => TaskListPlugin
});
module.exports = __toCommonJS(main_exports);
var import_obsidian = require("obsidian");

// core.ts
function cleanTitle(input) {
  let s = String(input != null ? input : "");
  s = s.replace(/%%[\s\S]*?%%/g, "");
  s = s.replace(/\s+\^[A-Za-z0-9_-]+\s*$/g, "");
  s = s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, (_m, _target, alias) => alias);
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_m, inner) => {
    const parts = inner.split("|")[0].split("#");
    const name = parts[0] || parts[1] || "";
    return (name.split("/").pop() || name).trim();
  });
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  s = s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/__([^_]+)__/g, "$1");
  s = s.replace(/`([^`]+)`/g, "$1");
  return s.replace(/\s+/g, " ").trim();
}
function cleanNote(input) {
  let s = String(input != null ? input : "");
  s = s.replace(/^\s*>\s?/, "");
  if (/^\s*\[!note\]/i.test(s))
    return "";
  s = s.replace(/%%[\s\S]*?%%/g, "");
  s = s.replace(/\s+\^[A-Za-z0-9_-]+\s*$/g, "");
  s = s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, (_m, _t, a) => a);
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_m, inner) => {
    const parts = inner.split("|")[0].split("#");
    const name = parts[0] || parts[1] || "";
    return name.split("/").pop() || name;
  });
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  return s.trim();
}
function indentOf(line) {
  const m = /^([ \t]*)/.exec(line);
  if (!m)
    return 0;
  const ws = m[1];
  const tabs = (ws.match(/\t/g) || []).length;
  const spaces = (ws.match(/ /g) || []).length;
  return tabs + Math.floor(spaces / 2);
}
var seq = 0;
function newId() {
  seq += 1;
  return "n" + seq;
}
function makeNode(raw, level, line, parent, titleOverride) {
  const node = {
    id: newId(),
    title: titleOverride !== void 0 ? titleOverride : cleanTitle(raw),
    raw,
    level,
    line,
    notes: [],
    children: [],
    parent
  };
  Object.defineProperty(node, "parent", {
    value: parent,
    enumerable: false,
    writable: true,
    configurable: true
  });
  if (parent)
    parent.children.push(node);
  return node;
}
function frontmatterLineCount(lines) {
  if (lines.length === 0 || lines[0].trim() !== "---")
    return 0;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trim() === "---" || lines[i].trim() === "...")
      return i + 1;
  }
  return 0;
}
function parseOutline(text) {
  seq = 0;
  const lines = text.split(/\r?\n/);
  const offset = frontmatterLineCount(lines);
  const fileTitle = "Untitled";
  const root = makeNode(fileTitle, 0, 0, null, fileTitle);
  let headingCount = 0;
  let listCount = 0;
  const headingStack = [];
  const listStack = [];
  let lastNode = root;
  let fence = null;
  for (let i = offset; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i;
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const mark = fenceMatch[1][0];
      if (fence === null)
        fence = mark;
      else if (fence === mark)
        fence = null;
      continue;
    }
    if (fence !== null)
      continue;
    if (line.trim() === "")
      continue;
    if (/^\s*%%[\s\S]*%%\s*$/.test(line))
      continue;
    const hm = /^(#{1,6})\s+(.*)$/.exec(line);
    if (hm) {
      const level = hm[1].length;
      const title = cleanTitle(hm[2]);
      let parent = root;
      for (let l = level - 1; l >= 1; l -= 1) {
        if (headingStack[l - 1]) {
          parent = headingStack[l - 1];
          break;
        }
      }
      const node = makeNode(hm[2], level, lineNo, parent, title);
      headingStack.length = level - 1;
      headingStack[level - 1] = node;
      listStack.length = 0;
      lastNode = node;
      headingCount += 1;
      continue;
    }
    const lm = /^([ \t]*)(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (lm) {
      const indent = indentOf(line);
      const title = cleanTitle(lm[2]);
      let parent = root;
      for (let k = listStack.length - 1; k >= 0; k -= 1) {
        if (listStack[k].indent < indent) {
          parent = listStack[k].node;
          break;
        }
      }
      if (parent === root) {
        for (let l = headingStack.length - 1; l >= 0; l -= 1) {
          if (headingStack[l]) {
            parent = headingStack[l];
            break;
          }
        }
      }
      const node = makeNode(lm[2], Math.max(parent.level + 1, 7), lineNo, parent, title);
      while (listStack.length && listStack[listStack.length - 1].indent >= indent) {
        listStack.pop();
      }
      listStack.push({ indent, node });
      lastNode = node;
      listCount += 1;
      continue;
    }
    const note = cleanNote(line);
    if (note.trim() !== "")
      lastNode.notes.push(note);
  }
  return { root, fileTitle, headingCount, listCount };
}
function findNodeByLine(root, line) {
  if (root.line === line)
    return root;
  for (const c of root.children) {
    const hit = findNodeByLine(c, line);
    if (hit)
      return hit;
  }
  return null;
}
function findNodeAtLine(root, line) {
  const at = Math.max(0, Math.floor(Number(line) || 0));
  let best = root;
  const walk = (n) => {
    if (n.line <= at && n.line >= best.line)
      best = n;
    for (const c of n.children) {
      if (c.line <= at)
        walk(c);
    }
  };
  walk(root);
  return best;
}
var COLOR_NAMES = [
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
  "gray"
];
var QUOTED_RE = /"[^"]*"/g;
function quotedText(inner, re) {
  const m = re.exec(inner);
  return m ? m[1].replace(/<br\s*\/?>/gi, " ") : void 0;
}
function parseMarkers(raw) {
  const m = {};
  const re = /%%([\s\S]*?)%%/g;
  let x;
  while ((x = re.exec(raw)) !== null) {
    const inner = x[1].trim();
    const callout = quotedText(inner, /(?:^|\s)(?:callout|note)\s+"([^"]*)"/);
    if (callout !== void 0)
      m.callout = callout;
    const summary = quotedText(inner, /(?:^|\s)summary(?:=\d+)?\s+"([^"]*)"/);
    if (summary !== void 0)
      m.summary = summary;
    const tokens = inner.replace(QUOTED_RE, " ").split(/\s+/).filter(Boolean);
    for (const t of tokens) {
      if (COLOR_NAMES.indexOf(t) >= 0 || /^[0-9a-fA-F]{3,8}$/.test(t))
        m.color = t;
      else if (t === "fold")
        m.fold = true;
      else if (t === "hide")
        m.hide = true;
      else if (t === "num")
        m.num = true;
      else if (t === "box" || /^box(=|$)/.test(t))
        m.box = true;
      else if (t === "left" || t === "right")
        m.side = t;
      else if (/^w=(\d+)$/.test(t)) {
        const n = parseInt(t.slice(2), 10);
        if (Number.isFinite(n))
          m.width = n;
      } else if (/^cc=/.test(t)) {
        m.calloutColor = t.slice(3);
      }
    }
  }
  return m;
}
function normDate(s) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (!m)
    return s;
  return m[1] + "-" + m[2].padStart(2, "0") + "-" + m[3].padStart(2, "0");
}
function pickDate(raw, res) {
  for (const re of res) {
    const m = re.exec(raw);
    if (m)
      return normDate(m[1]);
  }
  return void 0;
}
function parseTaskDates(raw) {
  return {
    start: pickDate(raw, [
      /🛫\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /\[(?:start|start_date|started)[^\]]*::\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /@(?:start|started)\((\d{4}-\d{1,2}-\d{1,2})/
    ]),
    scheduled: pickDate(raw, [
      /⏳\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /\[(?:scheduled|schedule)[^\]]*::\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /@scheduled\((\d{4}-\d{1,2}-\d{1,2})/
    ]),
    due: pickDate(raw, [
      /(?:📅|⏰)\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /\[(?:due|deadline|due_date|end)[^\]]*::\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /@(?:due|deadline)\((\d{4}-\d{1,2}-\d{1,2})/
    ]),
    created: pickDate(raw, [
      /\[(?:created|date_created|created_date|date)[^\]]*::\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /@created\((\d{4}-\d{1,2}-\d{1,2})/
    ]),
    done: pickDate(raw, [
      /✅\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /\[completion::\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /@(?:done|completed)\((\d{4}-\d{1,2}-\d{1,2})/
    ])
  };
}
var TASK_RE = /^\[([ xX\/\-?>!])\]\s*(.*)$/;
function toTask(node) {
  const m = TASK_RE.exec(node.raw);
  if (!m)
    return null;
  const body = m[2];
  return {
    line: node.line,
    done: m[1] === "x" || m[1] === "X",
    status: m[1],
    text: cleanTitle(body),
    notes: node.notes.slice(),
    markers: parseMarkers(node.raw),
    dates: parseTaskDates(body),
    children: collectFrom(node.children)
  };
}
function collectFrom(nodes) {
  const out = [];
  for (const n of nodes) {
    const t = toTask(n);
    if (t)
      out.push(t);
    else
      out.push(...collectFrom(n.children));
  }
  return out;
}
function collectRange(node, start, end) {
  const out = [];
  for (const c of node.children) {
    if (c.line >= end)
      break;
    if (c.line >= start)
      out.push(...collectFrom([c]));
    else
      out.push(...collectRange(c, start, end));
  }
  return out;
}
function tasksInRange(root, start, end) {
  return collectRange(root, start, end);
}
function tasksInBlock(root, start, end) {
  const node = findNodeByLine(root, start);
  if (node)
    return collectFrom([node]);
  const near = findNodeAtLine(root, start);
  const all = collectFrom(near.children);
  return all.filter((t) => t.line >= start && t.line < end);
}
function parseLink(link) {
  const original = String(link != null ? link : "").trim();
  if (!original)
    return { path: "", link: "" };
  if (/^self$/i.test(original))
    return { path: "", link: "self" };
  let s = original;
  const md = /^\[\s*[^\]]*\]\(([^)]+)\)$/.exec(s);
  if (md)
    s = md[1].trim();
  if (s.startsWith("[["))
    s = s.slice(2);
  const close = s.indexOf("]]");
  if (close >= 0)
    s = s.slice(0, close);
  if (s.includes("|"))
    s = s.split("|")[0].trim();
  const idx = s.indexOf("#");
  if (idx < 0)
    return { path: s.trim(), link: original };
  const path = s.slice(0, idx).trim();
  const sub = s.slice(idx + 1).trim();
  if (sub.startsWith("^")) {
    const id = sub.slice(1).trim();
    return id ? { path, block: id, link: original } : null;
  }
  return sub ? { path, heading: sub, link: original } : { path, link: original };
}
function headingName(s) {
  return s.replace(/%%[\s\S]*?%%/g, "").replace(/\s+#+\s*$/, "").trim();
}
function resolveRange(text, sub) {
  const lines = text.split(/\r?\n/);
  const n = lines.length;
  if (!sub || !sub.heading && !sub.block) {
    return { ok: true, range: { kind: "note", start: 0, end: n } };
  }
  const heads = [];
  let blockLine = -1;
  let fence = null;
  for (let i = frontmatterLineCount(lines); i < n; i += 1) {
    const line = lines[i];
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (f) {
      const mark = f[1][0];
      if (fence === null)
        fence = mark;
      else if (fence === mark)
        fence = null;
      continue;
    }
    if (fence !== null)
      continue;
    if (sub.block) {
      const bm = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/.exec(line);
      if (bm && bm[1] === sub.block) {
        blockLine = i;
        break;
      }
      continue;
    }
    const hm = /^(#{1,6})\s+(.+)$/.exec(line);
    if (hm)
      heads.push({ line: i, level: hm[1].length, text: headingName(hm[2]) });
  }
  if (sub.block) {
    if (blockLine < 0)
      return { ok: false, error: "block" };
    const base = indentOf(lines[blockLine]);
    let end2 = blockLine + 1;
    while (end2 < n) {
      const l = lines[end2];
      if (l.trim() === "" || /^\s/.test(l) || indentOf(l) > base) {
        end2 += 1;
        continue;
      }
      break;
    }
    while (end2 > blockLine + 1 && lines[end2 - 1].trim() === "")
      end2 -= 1;
    return { ok: true, range: { kind: "block", start: blockLine, end: end2 } };
  }
  const want = headingName(String(sub.heading));
  let hits = heads.filter((h2) => h2.text === want);
  if (!hits.length)
    hits = heads.filter((h2) => h2.text.toLowerCase() === want.toLowerCase());
  if (!hits.length)
    return { ok: false, error: "heading" };
  const h = hits[0];
  let end = n;
  for (const o of heads) {
    if (o.line > h.line && o.level <= h.level) {
      end = o.line;
      break;
    }
  }
  return {
    ok: true,
    range: {
      kind: "heading",
      start: h.line,
      end,
      level: h.level,
      duplicates: hits.length - 1
    }
  };
}

// model.ts
function makeSettings() {
  return { projects: [], taskOrder: {}, emptyTaskMode: "include", sortDoneLast: false };
}
function getEmptyTaskMode(s) {
  return s.emptyTaskMode === "exclude" ? "exclude" : "include";
}
function getSortDoneLast(s) {
  return s.sortDoneLast === true;
}
var counter = 0;
function makeId() {
  counter += 1;
  return "p" + Date.now().toString(36) + counter.toString(36);
}
function newProject(name, link) {
  return { id: makeId(), name: String(name || "").trim(), link: String(link || "").trim(), children: [], collapsed: false };
}
function displayName(item) {
  if (item.name && item.name.trim())
    return item.name.trim();
  let s = String(item.link || "").trim();
  if (s.startsWith("[["))
    s = s.slice(2);
  if (s.endsWith("]]"))
    s = s.slice(0, -2);
  const pipe = s.indexOf("|");
  if (pipe >= 0)
    s = s.slice(pipe + 1);
  const hash = s.indexOf("#");
  if (hash >= 0)
    s = s.slice(hash + 1);
  if (s.startsWith("^"))
    s = s.slice(1);
  return (s || "未命名").trim();
}
function locate(list, id, parent = null) {
  for (let i = 0; i < list.length; i += 1) {
    const it = list[i];
    if (it.id === id)
      return { arr: list, idx: i, item: it, parent };
    const deep = locate(it.children, id, it);
    if (deep)
      return deep;
  }
  return null;
}
function addProject(settings, data, parentId) {
  const item = newProject(data.name, data.link);
  const parent = parentId ? locate(settings.projects, parentId) : null;
  (parent ? parent.item.children : settings.projects).push(item);
  if (parent)
    parent.item.collapsed = false;
  return item;
}
function updateProject(settings, id, data) {
  const hit = locate(settings.projects, id);
  if (!hit)
    return false;
  hit.item.name = String(data.name || "").trim();
  hit.item.link = String(data.link || "").trim();
  return true;
}
function removeProject(settings, id) {
  const hit = locate(settings.projects, id);
  if (!hit)
    return false;
  hit.arr.splice(hit.idx, 1);
  return true;
}
function reorder(settings, fromId, toId) {
  if (fromId === toId)
    return false;
  const from = locate(settings.projects, fromId);
  const to = locate(settings.projects, toId);
  if (!from || !to || from.arr !== to.arr || from.parent !== to.parent)
    return false;
  const moved = from.arr.splice(from.idx, 1)[0];
  const at = to.arr.indexOf(to.item);
  to.arr.splice(at < 0 ? to.arr.length : at, 0, moved);
  return true;
}
function shiftProject(settings, id, delta) {
  const hit = locate(settings.projects, id);
  if (!hit)
    return false;
  const to = hit.idx + (delta < 0 ? -1 : 1);
  if (to < 0 || to >= hit.arr.length)
    return false;
  const [item] = hit.arr.splice(hit.idx, 1);
  hit.arr.splice(to, 0, item);
  return true;
}
function toggleCollapsed(settings, id) {
  const hit = locate(settings.projects, id);
  if (!hit)
    return false;
  hit.item.collapsed = !hit.item.collapsed;
  return true;
}
function countAll(settings) {
  let n = 0;
  const walk = (list) => {
    for (const it of list) {
      n += 1;
      walk(it.children);
    }
  };
  walk(settings.projects);
  return n;
}
function normalizeSettings(raw) {
  const out = makeSettings();
  if (!raw || typeof raw !== "object")
    return out;
  const src = raw;
  if (!Array.isArray(src.projects))
    return out;
  const clean = (list, seen) => {
    const arr = [];
    for (const v of list) {
      if (!v || typeof v !== "object")
        continue;
      const o = v;
      let id = typeof o.id === "string" && o.id ? o.id : makeId();
      if (seen.has(id))
        id = makeId();
      seen.add(id);
      arr.push({
        id,
        name: typeof o.name === "string" ? o.name : "",
        link: typeof o.link === "string" ? o.link : "",
        children: Array.isArray(o.children) ? clean(o.children, seen) : [],
        collapsed: o.collapsed === true
      });
    }
    return arr;
  };
  out.projects = clean(src.projects, /* @__PURE__ */ new Set());
  const rawMode = raw.emptyTaskMode;
  out.emptyTaskMode = rawMode === "exclude" ? "exclude" : "include";
  out.sortDoneLast = raw.sortDoneLast === true;
  const rawOrders = raw.taskOrder;
  if (rawOrders && typeof rawOrders === "object") {
    for (const [key, value] of Object.entries(rawOrders)) {
      if (Array.isArray(value)) {
        out.taskOrder[key] = value.filter((v) => typeof v === "number" && Number.isFinite(v));
      }
    }
  }
  return out;
}
function getTaskOrder(settings, id) {
  return settings.taskOrder && settings.taskOrder[id] || [];
}
function setTaskOrder(settings, id, lines) {
  if (!settings.taskOrder)
    settings.taskOrder = {};
  settings.taskOrder[id] = lines.filter((v) => typeof v === "number" && Number.isFinite(v));
}

// main.ts
var VIEW_TYPE = "tasklist-projector-view";
var CACHE_MS = 3e4;
var docCache = /* @__PURE__ */ new Map();
function clearDocCache(path) {
  if (path)
    docCache.delete(path);
  else
    docCache.clear();
}
function newlineOf(text) {
  return text.indexOf(String.fromCharCode(13)) >= 0 ? String.fromCharCode(13, 10) : String.fromCharCode(10);
}
function fileFor(app, path, source) {
  try {
    const direct = app.metadataCache.getFirstLinkpathDest(path, source);
    if (direct)
      return direct;
  } catch (_e) {
  }
  const all = app.vault.getMarkdownFiles();
  let hit = all.find((f) => f.path === path || f.basename === path) || null;
  if (!hit) {
    const base = path.split("/").pop() || path;
    hit = all.find((f) => f.basename === base) || null;
  }
  return hit;
}
async function docFor(app, file) {
  const hit = docCache.get(file.path);
  if (hit && Date.now() - hit.at < CACHE_MS && hit.text.length)
    return hit;
  const text = await app.vault.cachedRead(file);
  const doc = { text, outline: parseOutline(text), at: Date.now() };
  docCache.set(file.path, doc);
  return doc;
}
async function loadPreview(app, link, source, mode = "include") {
  const empty = { link, file: null, text: "", tasks: [] };
  if (!link || !link.trim())
    return empty;
  const sub = parseLink(link);
  if (!sub || !sub.path)
    return empty;
  const file = fileFor(app, sub.path, source);
  if (!file)
    return empty;
  try {
    const doc = await docFor(app, file);
    const r = resolveRange(doc.text, sub);
    if (!r.ok)
      return { ...empty, file, text: doc.text };
    const items = r.range.kind === "block" ? tasksInBlock(doc.outline.root, r.range.start, r.range.end) : tasksInRange(doc.outline.root, r.range.start, r.range.end);
    const lines = doc.text.split(/\r?\n/);
    const conv = (list) => {
      const out = [];
      for (const t of list) {
        const children = conv(t.children);
        if (mode === "exclude" && !t.text.trim()) {
          for (const child of children)
            out.push(child);
          continue;
        }
        out.push({
          line: t.line,
          done: t.done,
          status: t.status,
          text: t.text,
          raw: lines[t.line] || "",
          children
        });
      }
      return out;
    };
    return { link, file, text: doc.text, tasks: conv(items) };
  } catch (_e) {
    return empty;
  }
}
function countPreview(pv) {
  let done = 0;
  let total = 0;
  const walk = (list) => {
    for (const t of list) {
      total += 1;
      if (t.done)
        done += 1;
      walk(t.children);
    }
  };
  walk(pv.tasks);
  return { done, total };
}
async function writeTaskLine(app, pv, task, change) {
  if (!pv.file)
    return false;
  const nl = newlineOf(pv.text);
  const lines = pv.text.split(/\r?\n/);
  const raw = lines[task.line];
  if (raw === void 0)
    return false;
  const next = change(raw);
  if (next === null || next === raw)
    return false;
  lines[task.line] = next;
  const full = lines.join(nl);
  try {
    await app.vault.modify(pv.file, full);
  } catch (_e) {
    new import_obsidian.Notice("写回笔记失败：" + pv.file.basename);
    return false;
  }
  pv.text = full;
  task.raw = next;
  clearDocCache(pv.file.path);
  return true;
}
async function toggleTask(app, pv, task, done) {
  const re = /^(\s*-\s*\[)([ xX\/\-?>!])(\])/;
  const changed = await writeTaskLine(app, pv, task, (raw) => {
    const m = re.exec(raw);
    if (!m)
      return null;
    return m[1] + (done ? "x" : " ") + m[3] + raw.slice(m[0].length);
  });
  if (changed) {
    task.done = done;
    task.status = done ? "x" : " ";
  }
}
async function editTask(app, pv, task, body) {
  const re = /^(\s*-\s*\[[ xX\/\-?>!]\]\s*)(.*)$/;
  const changed = await writeTaskLine(app, pv, task, (raw) => {
    const m = re.exec(raw);
    if (!m)
      return null;
    const tail = /(\s+\^[A-Za-z0-9_-]+)\s*$/.exec(m[2]);
    const suffix = tail ? tail[1] : "";
    return m[1] + body.trim() + suffix;
  });
  if (changed)
    task.text = body.trim();
}
function pct(done, total) {
  return total > 0 ? Math.max(0, Math.min(100, Math.round(done / total * 100))) : 0;
}
function partNo(prefix, index) {
  return prefix ? prefix + "." + (index + 1) : String(index + 1);
}
var touchDragActive = false;
function attachTouchDrag(grip, row, rowSelector, dropClass, fromId, idOf, onDrop) {
  let startX = 0;
  let startY = 0;
  let active = false;
  let moved = false;
  let hover = null;
  const doc = row.ownerDocument;
  const draggingClass = rowSelector === "tr.tlb-row" ? "tlb-dragging" : "tlb-task-dragging";
  const clearHover = () => {
    if (hover)
      hover.removeClass(dropClass);
    hover = null;
  };
  const targetAt = (x, y) => {
    const fn = doc.elementFromPoint;
    if (typeof fn !== "function")
      return null;
    const hit = fn.call(doc, x, y);
    if (!hit || typeof hit.closest !== "function")
      return null;
    const closest = hit.closest(rowSelector);
    return closest && closest !== row ? closest : null;
  };
  const finish = (e) => {
    if (!active)
      return;
    active = false;
    touchDragActive = false;
    const to = moved ? targetAt(e.clientX, e.clientY) : null;
    const from = fromId();
    clearHover();
    row.removeClass(draggingClass);
    const capture = grip;
    if (typeof capture.releasePointerCapture === "function") {
      try {
        capture.releasePointerCapture(e.pointerId);
      } catch (_err) {
      }
    }
    if (to && from) {
      const toId = idOf(to);
      if (toId && toId !== from)
        void onDrop(from, toId);
    }
  };
  grip.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch")
      return;
    startX = e.clientX;
    startY = e.clientY;
    active = true;
    touchDragActive = true;
    moved = false;
    const capture = grip;
    if (typeof capture.setPointerCapture === "function") {
      try {
        capture.setPointerCapture(e.pointerId);
      } catch (_err) {
      }
    }
    if (e.cancelable)
      e.preventDefault();
  }, { passive: false });
  grip.addEventListener("pointermove", (e) => {
    if (!active)
      return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!moved && Math.sqrt(dx * dx + dy * dy) < 6)
      return;
    if (!moved) {
      moved = true;
      row.addClass(draggingClass);
    }
    if (e.cancelable)
      e.preventDefault();
    const target = targetAt(e.clientX, e.clientY);
    clearHover();
    if (target) {
      target.addClass(dropClass);
      hover = target;
    }
  }, { passive: false });
  grip.addEventListener("pointerup", finish, { passive: false });
  grip.addEventListener("pointercancel", finish, { passive: false });
  grip.addEventListener("lostpointercapture", () => {
    if (!active)
      return;
    active = false;
    touchDragActive = false;
    clearHover();
    row.removeClass(draggingClass);
  });
}
function renderRichText(host, text) {
  const src = String(text != null ? text : "");
  const re = /<span\s+style="([^"]*)">([\s\S]*?)<\/span>/gi;
  let cursor = 0;
  let m;
  const appendPlain = (chunk) => {
    if (!chunk)
      return;
    const parts = chunk.split(/(\n)/);
    for (const part of parts) {
      if (part === "\n")
        host.createEl("br");
      else if (part)
        host.appendChild(host.ownerDocument.createTextNode(part));
    }
  };
  while ((m = re.exec(src)) !== null) {
    appendPlain(src.slice(cursor, m.index));
    const span = host.createEl("span", { cls: "tlb-rich-span" });
    const declared = m[1] || "";
    const decls = declared.split(";");
    for (const d of decls) {
      const kv = /^\s*(background-color|background|color)\s*:\s*([^;]+?)\s*$/i.exec(d);
      if (!kv)
        continue;
      const val = kv[2];
      if (!/^#[0-9a-f]{3,8}$|^rgba?\([\d\s.,%]+\)$|^[a-z]+$/i.test(val))
        continue;
      if (kv[1].toLowerCase() === "color")
        span.style.color = val;
      else
        span.style.backgroundColor = val;
    }
    renderRichText(span, m[2]);
    cursor = re.lastIndex;
  }
  appendPlain(src.slice(cursor));
}
function flattenTasks(list, prefix, out) {
  for (let i = 0; i < list.length; i += 1) {
    const t = list[i];
    const no = partNo(prefix, i);
    out.push({ task: t, no });
    flattenTasks(t.children, no, out);
  }
}
var NotePickerModal = class extends import_obsidian.Modal {
  constructor(app, onPick) {
    super(app);
    this.onPick = onPick;
    this.query = "";
    this.listEl = null;
    this.detailEl = null;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "选择库内笔记" });
    contentEl.createDiv({
      cls: "tlb-hint",
      text: "输入 [[笔记名 或直接输入关键词搜索；选中笔记后可继续选内部标题或块 ID。"
    });
    const row = contentEl.createDiv({ cls: "tlb-form-row" });
    const input = row.createEl("input", { type: "text", placeholder: "[[笔记名 或 关键词" });
    input.value = this.query;
    input.oninput = () => {
      this.query = input.value;
      void this.search();
    };
    this.listEl = contentEl.createDiv({ cls: "tlb-picker-list" });
    this.detailEl = contentEl.createDiv({ cls: "tlb-picker-detail" });
    void this.search();
  }
  async search() {
    if (!this.listEl)
      return;
    this.listEl.empty();
    if (this.detailEl)
      this.detailEl.empty();
    const q = this.query.trim().replace(/^\[\[/, "").replace(/\]\]$/, "").toLowerCase();
    const all = this.app.vault.getMarkdownFiles();
    const hits = (q ? all.filter((f) => f.basename.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)) : all).slice(0, 40);
    if (!hits.length) {
      this.listEl.createDiv({ cls: "tlb-hint", text: "没有匹配的笔记。" });
      return;
    }
    for (const f of hits) {
      const b = this.listEl.createEl("button", { cls: "tlb-picker-item", text: f.basename });
      b.title = f.path;
      b.onclick = () => void this.showDetail(f);
    }
  }
  async showDetail(file) {
    if (!this.detailEl)
      return;
    this.detailEl.empty();
    this.detailEl.createEl("h3", { text: file.basename });
    const add = (label, link) => {
      const box = this.detailEl;
      const b = box.createEl("button", { cls: "tlb-picker-item", text: label });
      b.onclick = () => {
        this.onPick(link);
        this.close();
      };
    };
    add("整篇笔记", "[[" + file.basename + "]]");
    let text = "";
    try {
      text = await this.app.vault.cachedRead(file);
    } catch (_e) {
    }
    if (!text)
      return;
    const heads = [];
    const blocks = [];
    for (const l of text.split(/\r?\n/)) {
      const hm = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(l);
      if (hm) {
        const name = headingName(hm[1]);
        if (name && heads.indexOf(name) < 0)
          heads.push(name);
      }
      const bm = /\s\^([A-Za-z0-9_-]+)\s*$/.exec(l);
      if (bm && blocks.indexOf(bm[1]) < 0)
        blocks.push(bm[1]);
    }
    for (const h of heads.slice(0, 80))
      add("# " + h, "[[" + file.basename + "#" + h + "]]");
    for (const id of blocks.slice(0, 40))
      add("^" + id, "[[" + file.basename + "#^" + id + "]]");
  }
  onClose() {
    this.contentEl.empty();
  }
};
var ProjectModal = class extends import_obsidian.Modal {
  constructor(app, title, initial, onSubmit) {
    super(app);
    this.title = title;
    this.initial = initial;
    this.onSubmit = onSubmit;
    this.nameInput = null;
    this.linkInput = null;
    this.suggestEl = null;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: this.title });
    const nameRow = contentEl.createDiv({ cls: "tlb-form-row" });
    nameRow.createEl("label", { text: "显示名" });
    this.nameInput = nameRow.createEl("input", { type: "text", value: this.initial.name });
    this.nameInput.placeholder = "留空则取链接里的笔记/标题名";
    const linkRow = contentEl.createDiv({ cls: "tlb-form-row" });
    linkRow.createEl("label", { text: "关联笔记" });
    const linkField = linkRow.createDiv({ cls: "tlb-link-field" });
    this.linkInput = linkField.createEl("input", { type: "text", value: this.initial.link });
    this.linkInput.placeholder = "输入 [[ 搜索，或点右侧按钮选笔记/标题/块";
    const pickBtn = linkField.createEl("button", { cls: "tlb-op tlb-pick-btn", text: "🔍 搜索笔记" });
    pickBtn.onclick = () => {
      new NotePickerModal(this.app, (link) => {
        if (this.linkInput)
          this.linkInput.value = link;
      }).open();
    };
    this.suggestEl = linkField.createDiv({ cls: "tlb-picker-suggest" });
    this.suggestEl.style.display = "none";
    this.linkInput.oninput = () => void this.updateSuggest();
    linkRow.createEl("div", {
      cls: "tlb-hint",
      text: "整篇笔记、某个标题下的全部任务、或某个块及其子任务；留空为手工行。"
    });
    const btns = contentEl.createDiv({ cls: "tlb-modal-btns" });
    const cancel = btns.createEl("button", { text: "取消" });
    cancel.onclick = () => this.close();
    const ok = btns.createEl("button", { cls: "tlb-btn-primary", text: "保存" });
    const finish = () => {
      const name = this.nameInput && this.nameInput.value || "";
      const link = this.linkInput && this.linkInput.value || "";
      this.onSubmit({ name, link });
      this.close();
    };
    ok.onclick = finish;
    this.linkInput.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        finish();
      }
    };
    this.nameInput.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (this.linkInput)
          this.linkInput.focus();
      }
    };
  }
  async updateSuggest() {
    const box = this.suggestEl;
    const input = this.linkInput;
    if (!box || !input)
      return;
    box.empty();
    const m = /\[\[([^\]]*)$/.exec(input.value);
    if (!m) {
      box.style.display = "none";
      return;
    }
    const files = this.app.vault.getMarkdownFiles();
    const typed = m[1];
    const hash = typed.indexOf("#");
    if (hash >= 0) {
      const base = typed.slice(0, hash).trim().toLowerCase();
      const sub = typed.slice(hash + 1).trim().toLowerCase();
      const file = files.find((f) => f.basename.toLowerCase() === base || f.path.toLowerCase().endsWith("/" + base + ".md"));
      if (file) {
        let text = "";
        try {
          text = await this.app.vault.cachedRead(file);
        } catch (_e) {
        }
        const heads = [];
        for (const l of text.split(/\r?\n/)) {
          const hm = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(l);
          if (hm) {
            const name = headingName(hm[1]);
            if (name && heads.indexOf(name) < 0)
              heads.push(name);
          }
        }
        const matched = heads.filter((h) => !sub || h.toLowerCase().includes(sub)).slice(0, 8);
        for (const h of matched) {
          const b = box.createEl("button", { cls: "tlb-picker-item", text: "# " + h });
          b.onclick = () => {
            if (this.linkInput)
              this.linkInput.value = "[[" + file.basename + "#" + h + "]]";
            box.style.display = "none";
          };
        }
        box.style.display = matched.length ? "block" : "none";
        return;
      }
    }
    const q = typed.trim().toLowerCase();
    const hits = (q ? files.filter((f) => f.basename.toLowerCase().includes(q)) : files).slice(0, 8);
    for (const f of hits) {
      const b = box.createEl("button", { cls: "tlb-picker-item", text: f.basename });
      b.title = f.path;
      b.onclick = () => {
        if (this.linkInput)
          this.linkInput.value = "[[" + f.basename + "]]";
        box.style.display = "none";
      };
    }
    box.style.display = hits.length ? "block" : "none";
  }
  onClose() {
    this.contentEl.empty();
  }
};
var BoardView = class extends import_obsidian.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.previews = /* @__PURE__ */ new Map();
    this.expanded = /* @__PURE__ */ new Set();
    this.pendingEdit = null;
  }
  getViewType() {
    return VIEW_TYPE;
  }
  getDisplayText() {
    return "Task List Projector";
  }
  getIcon() {
    return "list-checks";
  }
  async onOpen() {
    await this.render();
  }
  async jumpTo(link) {
    const sub = parseLink(link);
    if (!sub || !sub.path)
      return;
    const file = fileFor(this.app, sub.path, "");
    if (!file) {
      new import_obsidian.Notice("找不到已存在的笔记：" + sub.path);
      return;
    }
    const leaf = this.app.workspace.getLeaf(true);
    try {
      const state = {};
      if (sub.heading)
        state.subpath = "#" + sub.heading;
      else if (sub.block)
        state.subpath = "#^" + sub.block;
      await leaf.openFile(file, Object.keys(state).length ? { eState: state } : void 0);
    } catch (_e) {
      const tail = sub.heading ? "#" + sub.heading : sub.block ? "#^" + sub.block : "";
      await this.app.workspace.openLinkText(file.path + tail, "", false);
    }
  }
  async render() {
    const el = this.contentEl;
    el.empty();
    el.addClass("tlb-view");
    const bar = el.createDiv({ cls: "tlb-toolbar" });
    const add = bar.createEl("button", { cls: "tlb-btn", text: "＋ 添加项目" });
    add.onclick = () => this.editProject(null, null);
    const refresh = bar.createEl("button", { cls: "tlb-btn", text: "↻ 刷新" });
    refresh.onclick = async () => {
      clearDocCache();
      this.previews.clear();
      await this.render();
    };
    const settings = bar.createEl("button", { cls: "tlb-btn", text: "设置" });
    settings.onclick = () => {
      const app2 = this.app;
      try {
        if (app2.setting) {
          app2.setting.open();
          app2.setting.openTabById("tasklist-projector");
        } else {
          new import_obsidian.Notice("请在 设置 → 第三方插件 → Task List Projector 中管理项目");
        }
      } catch (_e) {
        new import_obsidian.Notice("请在 设置 → 第三方插件 → Task List Projector 中管理项目");
      }
    };
    const total = countAll(this.plugin.settings);
    bar.createEl("span", { cls: "tlb-count", text: "共 " + total + " 项" });
    const table = el.createEl("table", { cls: "tlb-table" });
    const thead = table.createEl("thead");
    const hr = thead.createEl("tr");
    hr.createEl("th", { cls: "tlb-c-num", text: "" });
    hr.createEl("th", { cls: "tlb-c-name", text: "项目" });
    hr.createEl("th", { cls: "tlb-c-count", text: "完成/总数" });
    hr.createEl("th", { cls: "tlb-c-bar", text: "进度" });
    const tbody = table.createEl("tbody");
    const draw = async (list, depth, prefix) => {
      for (let i = 0; i < list.length; i += 1) {
        const item = list[i];
        const num = partNo(prefix, i);
        const row = tbody.createEl("tr", { cls: "tlb-row" });
        row.setAttribute("draggable", "true");
        row.dataset.id = item.id;
        if (depth)
          row.addClass("tlb-child");
        row.style.setProperty("--tlb-depth", String(depth));
        const numTd = row.createEl("td", { cls: "tlb-c-num" });
        const numBox = numTd.createDiv({ cls: "tlb-num-box" });
        const rowGrip = numBox.createEl("span", { cls: "tlb-grip tlb-row-grip", text: "⠿" });
        rowGrip.title = "拖动调整同级项目顺序";
        if (item.children.length) {
          const tg = numBox.createEl("button", {
            cls: "tlb-toggle",
            text: item.collapsed ? "▸" : "▾"
          });
          tg.onclick = async (e) => {
            e.stopPropagation();
            toggleCollapsed(this.plugin.settings, item.id);
            await this.plugin.save();
            await this.render();
          };
        } else {
          numBox.createEl("span", { cls: "tlb-toggle-ph" });
        }
        numBox.createEl("span", { cls: "tlb-num", text: num });
        const nameTd = row.createEl("td", { cls: "tlb-c-name" });
        const linkEl = nameTd.createEl("a", {
          cls: "internal-link tlb-name",
          text: displayName(item)
        });
        linkEl.title = item.link || "手工行";
        const parentId = findParentId(this.plugin.settings, item.id);
        linkEl.onclick = async (e) => {
          e.preventDefault();
          if (!item.link) {
            this.editProject(item.id, parentId);
            return;
          }
          await this.jumpTo(item.link);
        };
        const ops = nameTd.createSpan({ cls: "tlb-row-ops" });
        const addChild = ops.createEl("button", { cls: "tlb-op", text: "＋子项", title: "添加子项目" });
        addChild.onclick = (e) => {
          e.stopPropagation();
          this.editProject(null, item.id);
        };
        const edit = ops.createEl("button", { cls: "tlb-op", text: "✎", title: "编辑" });
        edit.onclick = (e) => {
          e.stopPropagation();
          this.editProject(item.id, parentId);
        };
        const del = ops.createEl("button", { cls: "tlb-op tlb-op-danger", text: "×", title: "删除" });
        del.onclick = async (e) => {
          e.stopPropagation();
          if (!window.confirm("删除「" + displayName(item) + "」及其所有子项目？"))
            return;
          removeProject(this.plugin.settings, item.id);
          await this.plugin.save();
          await this.render();
        };
        let pv = this.previews.get(item.id);
        if (!pv || pv.link !== item.link) {
          pv = await loadPreview(this.app, item.link, "", getEmptyTaskMode(this.plugin.settings));
          this.previews.set(item.id, pv);
        }
        const stat = countPreview(pv);
        const value = pct(stat.done, stat.total);
        const isOpen = this.expanded.has(item.id);
        const countTd = row.createEl("td", {
          cls: "tlb-c-count tlb-clickable",
          text: stat.done + "/" + stat.total
        });
        countTd.title = "点击展开任务";
        countTd.onclick = (e) => {
          e.stopPropagation();
          this.toggleExpand(item.id);
        };
        const barTd = row.createEl("td", { cls: "tlb-c-bar tlb-clickable" });
        barTd.title = "点击展开任务";
        barTd.onclick = (e) => {
          e.stopPropagation();
          this.toggleExpand(item.id);
        };
        const capsule = barTd.createDiv({ cls: "tlb-capsule" });
        const track = capsule.createDiv({ cls: "tlb-track" });
        track.createDiv({ cls: "tlb-seg tlb-done" }).style.width = value + "%";
        track.createDiv({ cls: "tlb-seg tlb-todo" }).style.width = 100 - value + "%";
        barTd.createEl("span", { cls: "tlb-pct", text: value + "%" });
        const dropProject = async (from, to) => {
          if (from && from !== to && reorder(this.plugin.settings, from, to)) {
            await this.plugin.save();
            await this.render();
          }
        };
        row.ondragstart = (e) => {
          if (touchDragActive) {
            if (typeof e.preventDefault === "function")
              e.preventDefault();
            return;
          }
          if (e.dataTransfer)
            e.dataTransfer.setData("text/plain", item.id);
          row.addClass("tlb-dragging");
        };
        row.ondragend = () => row.removeClass("tlb-dragging");
        row.ondragover = (e) => {
          e.preventDefault();
          row.addClass("tlb-drop-target");
        };
        row.ondragleave = () => row.removeClass("tlb-drop-target");
        row.ondrop = async (e) => {
          e.preventDefault();
          row.removeClass("tlb-drop-target");
          const from = e.dataTransfer ? e.dataTransfer.getData("text/plain") : "";
          await dropProject(from, item.id);
        };
        attachTouchDrag(rowGrip, row, "tr.tlb-row", "tlb-drop-target", () => item.id, (el2) => el2.dataset.id || "", dropProject);
        if (isOpen)
          this.drawPreview(tbody, item.id, pv);
        if (!item.collapsed && item.children.length)
          await draw(item.children, depth + 1, num);
      }
    };
    await draw(this.plugin.settings.projects, 0, "");
    if (!this.plugin.settings.projects.length) {
      el.createDiv({
        cls: "tlb-empty",
        text: "还没有项目。点上方「＋ 添加项目」，或在 设置 → 第三方插件 → Task List Projector 中设置页添加。"
      });
    }
    this.pendingEdit = null;
  }
  clearPreviews() {
    this.previews.clear();
  }
  toggleExpand(id) {
    if (this.expanded.has(id))
      this.expanded.delete(id);
    else
      this.expanded.add(id);
    void this.render();
  }
  async jumpToTask(pv, task) {
    if (!pv.file) {
      new import_obsidian.Notice("该任务没有关联笔记");
      return;
    }
    const leaf = this.app.workspace.getLeaf(true);
    try {
      await leaf.openFile(pv.file, { eState: { line: task.line } });
    } catch (_e) {
      await leaf.openFile(pv.file);
    }
  }
  beginEdit(text, pv, t) {
    const input = this.contentEl.ownerDocument.createElement("input");
    input.type = "text";
    input.className = "tlb-task-input";
    input.value = t.text;
    input.placeholder = "输入任务内容…";
    text.replaceWith(input);
    input.focus();
    const commit = async (save) => {
      if (save)
        await editTask(this.app, pv, t, input.value);
      await this.render();
    };
    input.onkeydown = (ev) => {
      if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        void this.jumpToTask(pv, t);
      } else if (ev.key === "Enter") {
        ev.preventDefault();
        void commit(true);
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        void commit(false);
      }
    };
    input.onblur = () => {
      if (input.isConnected)
        void commit(true);
    };
  }
  async insertTask(pv, task, asChild, id) {
    if (!pv.file) {
      new import_obsidian.Notice("该任务没有关联笔记，无法插入");
      return;
    }
    const nl = newlineOf(pv.text);
    const lines = pv.text.split(/\r?\n/);
    const raw = lines[task.line];
    if (raw === void 0)
      return;
    const lead = /^([ \t]*)/.exec(raw);
    const indent = lead ? lead[1] : "";
    const unit = indent.indexOf("	") >= 0 ? "	" : "  ";
    const width = (s) => s.replace(/\t/g, "  ").length;
    let at = task.line + 1;
    let newIndent = indent;
    if (asChild) {
      newIndent = indent + unit;
    } else {
      while (at < lines.length) {
        const next = lines[at];
        if (!next.trim())
          break;
        const m = /^([ \t]*)/.exec(next);
        if (width(m ? m[1] : "") <= width(indent))
          break;
        at += 1;
      }
    }
    const full = lines.slice();
    full.splice(at, 0, newIndent + "- [ ] ");
    try {
      await this.app.vault.modify(pv.file, full.join(nl));
    } catch (_e) {
      new import_obsidian.Notice("写回笔记失败：" + pv.file.basename);
      return;
    }
    pv.text = full.join(nl);
    clearDocCache(pv.file.path);
    this.pendingEdit = { id, line: at };
    this.previews.clear();
    await this.plugin.refreshViews();
  }
  drawPreview(tbody, id, pv) {
    const paneRow = tbody.createEl("tr", { cls: "tlb-preview-row" });
    const cell = paneRow.createEl("td", { cls: "tlb-preview-cell" });
    cell.setAttribute("colspan", "4");
    const box = cell.createDiv({ cls: "tlb-preview" });
    const head = box.createDiv({ cls: "tlb-preview-head" });
    const st = countPreview(pv);
    const v = pct(st.done, st.total);
    head.createEl("span", { cls: "tlb-preview-stat", text: st.done + "/" + st.total });
    const capsule = head.createDiv({ cls: "tlb-capsule" });
    const track = capsule.createDiv({ cls: "tlb-track" });
    track.createDiv({ cls: "tlb-seg tlb-done" }).style.width = v + "%";
    track.createDiv({ cls: "tlb-seg tlb-todo" }).style.width = 100 - v + "%";
    head.createEl("span", { cls: "tlb-pct", text: v + "%" });
    const src = head.createEl("span", { cls: "tlb-preview-src", text: pv.file ? pv.file.basename : "无关联笔记" });
    src.title = pv.file ? pv.file.path : "";
    const close = head.createEl("button", { cls: "tlb-op", text: "收起", title: "收起" });
    close.onclick = () => this.toggleExpand(id);
    if (!pv.tasks.length) {
      box.createDiv({
        cls: "tlb-hint",
        text: pv.file ? "该范围内没有清单任务。" : "找不到关联笔记，或该行为手工行。"
      });
      return;
    }
    const list = box.createDiv({ cls: "tlb-task-list" });
    const flat = [];
    flattenTasks(pv.tasks, "", flat);
    const pe = this.pendingEdit;
    if (pe && pe.id === id && pv.file && !flat.some((f) => f.task.line === pe.line)) {
      const raw = pv.text.split(/\r?\n/)[pe.line] || "";
      const m = /^\s*-\s*\[([ xX\/\-?>!])\]\s*(.*)$/.exec(raw);
      if (m) {
        flat.push({
          task: {
            line: pe.line,
            done: m[1] === "x" || m[1] === "X",
            status: m[1],
            text: m[2].replace(/\s+\^[A-Za-z0-9_-]+\s*$/, ""),
            raw,
            children: []
          },
          no: String(flat.length + 1)
        });
      }
    }
    const savedOrder = getTaskOrder(this.plugin.settings, id);
    if (savedOrder.length) {
      const rank = /* @__PURE__ */ new Map();
      savedOrder.forEach((ln, i) => rank.set(ln, i));
      flat.sort((a, b) => {
        const ra = rank.has(a.task.line) ? rank.get(a.task.line) : Number.MAX_SAFE_INTEGER;
        const rb = rank.has(b.task.line) ? rank.get(b.task.line) : Number.MAX_SAFE_INTEGER;
        return ra - rb;
      });
    }
    if (getSortDoneLast(this.plugin.settings)) {
      flat.sort((a, b) => Number(a.task.done) - Number(b.task.done));
    }
    const persistOrder = async () => {
      setTaskOrder(this.plugin.settings, id, flat.map((f) => f.task.line));
      await this.plugin.save();
    };
    for (const { task: t, no } of flat) {
      const autoEdit = !!(pe && pe.id === id && t.line === pe.line);
      if (autoEdit)
        this.pendingEdit = null;
      const line = list.createDiv({ cls: "tlb-task-row" });
      line.dataset.line = String(t.line);
      const grip = line.createEl("span", { cls: "tlb-grip tlb-task-grip", text: "⠿" });
      grip.setAttribute("title", "拖动调整执行顺序（只改本看板，不动原笔记）");
      line.setAttribute("draggable", "true");
      const dropTask = async (fromStr, toStr) => {
        const from = Number(fromStr);
        const target = Number(toStr);
        if (!Number.isFinite(from) || !Number.isFinite(target) || from === target)
          return;
        const idx = flat.findIndex((f) => f.task.line === from);
        const to = flat.findIndex((f) => f.task.line === target);
        if (idx < 0 || to < 0)
          return;
        const [moved] = flat.splice(idx, 1);
        flat.splice(to, 0, moved);
        await persistOrder();
        await this.render();
      };
      line.ondragstart = (e) => {
        if (touchDragActive) {
          if (typeof e.preventDefault === "function")
            e.preventDefault();
          return;
        }
        if (e.dataTransfer)
          e.dataTransfer.setData("text/plain", String(t.line));
        line.addClass("tlb-task-dragging");
      };
      line.ondragend = () => line.removeClass("tlb-task-dragging");
      line.ondragover = (e) => {
        e.preventDefault();
        line.addClass("tlb-task-drop-target");
      };
      line.ondragleave = () => line.removeClass("tlb-task-drop-target");
      line.ondrop = async (e) => {
        e.preventDefault();
        line.removeClass("tlb-task-drop-target");
        await dropTask(e.dataTransfer ? e.dataTransfer.getData("text/plain") : "", String(t.line));
      };
      attachTouchDrag(grip, line, ".tlb-task-row", "tlb-task-drop-target", () => String(t.line), (el) => el.dataset.line || "", dropTask);
      line.createEl("span", { cls: "tlb-task-num", text: no });
      const cb = line.createEl("input", { type: "checkbox" });
      cb.checked = t.done;
      cb.onclick = async (e) => {
        e.stopPropagation();
        await toggleTask(this.app, pv, t, cb.checked);
        await this.render();
      };
      const isEmpty = !t.text.trim();
      const text = line.createEl("span", { cls: "tlb-task-text" + (isEmpty ? " tlb-task-empty" : "") });
      renderRichText(text, t.text);
      if (isEmpty) {
        text.createSpan({ cls: "tlb-task-empty-ph", text: "（空清单项，点击填写）" });
      }
      text.title = "点击编辑；Ctrl/Cmd+Enter 跳到源笔记该行";
      text.onclick = (e) => {
        e.stopPropagation();
        this.beginEdit(text, pv, t);
      };
      if (autoEdit)
        this.beginEdit(text, pv, t);
      line.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const menu = new import_obsidian.Menu(this.app);
        menu.addItem((item) => item.setTitle("插入任务（同级）").setIcon("plus").onClick(() => void this.insertTask(pv, t, false, id)));
        menu.addItem((item) => item.setTitle("插入子任务（下一级）").setIcon("indent").onClick(() => void this.insertTask(pv, t, true, id)));
        menu.showAtMouseEvent(e);
      };
      const jump = line.createEl("button", { cls: "tlb-task-op tlb-task-jump", text: "↗", title: "跳到源笔记该任务行" });
      jump.onclick = (e) => {
        e.stopPropagation();
        void this.jumpToTask(pv, t);
      };
    }
  }
  editProject(id, parentId) {
    const hit = id ? findItem(this.plugin.settings, id) : null;
    new ProjectModal(this.app, id ? "编辑项目" : parentId ? "添加子项目" : "添加项目", hit ? { name: hit.name, link: hit.link } : { name: "", link: "" }, async (data) => {
      if (id)
        updateProject(this.plugin.settings, id, data);
      else
        addProject(this.plugin.settings, data, parentId);
      this.previews.clear();
      await this.plugin.save();
      await this.render();
    }).open();
  }
};
function findItem(settings, id) {
  const walk = (list) => {
    for (const it of list) {
      if (it.id === id)
        return it;
      const deep = walk(it.children);
      if (deep)
        return deep;
    }
    return null;
  };
  return walk(settings.projects);
}
function findParentId(settings, id) {
  const walk = (list, parent) => {
    for (const it of list) {
      if (it.id === id)
        return parent;
      const deep = walk(it.children, it.id);
      if (deep !== null)
        return deep;
    }
    return null;
  };
  return walk(settings.projects, null);
}
var TaskListSettingTab = class extends import_obsidian.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Task List Projector 设置" });
    containerEl.createEl("p", {
      cls: "tlb-hint",
      text: "项目与子项目在此手工添加；表格视图里也能增删和改显示名。任务数量由插件自动从关联笔记统计。"
    });
    new import_obsidian.Setting(containerEl).setName("空清单项处理").setDesc("内容为空的任务（如 - [ ] 后没有文字）：识别后纳入可点击填写，或识别后不纳入统计与预览。").addDropdown((d) => {
      d.addOption("include", "识别后纳入（可编辑）");
      d.addOption("exclude", "识别后不纳入");
      d.setValue(getEmptyTaskMode(this.plugin.settings));
      d.onChange(async (v) => {
        this.plugin.settings.emptyTaskMode = v;
        await this.plugin.save();
        await this.plugin.refreshViews();
      });
      return d;
    });
    new import_obsidian.Setting(containerEl).setName("自动排序：未完成优先").setDesc("开启后未完成的任务显示在上方，已完成的归集到下方；两组内保留手动拖拽的顺序。").addToggle((t) => {
      t.setValue(getSortDoneLast(this.plugin.settings));
      t.onChange(async (v) => {
        this.plugin.settings.sortDoneLast = v;
        await this.plugin.save();
        await this.plugin.refreshViews();
      });
      return t;
    });
    new import_obsidian.Setting(containerEl).addButton((b) => b.setButtonText("＋ 添加项目").setCta().onClick(() => {
      new ProjectModal(this.app, "添加项目", { name: "", link: "" }, async (data) => {
        addProject(this.plugin.settings, data, null);
        await this.plugin.save();
        this.display();
      }).open();
    }));
    const list = containerEl.createDiv({ cls: "tlb-settings-list" });
    const draw = (items, depth, prefix) => {
      for (let i = 0; i < items.length; i += 1) {
        const it = items[i];
        const num = partNo(prefix, i);
        const row = list.createDiv({ cls: "tlb-settings-row" });
        row.style.paddingLeft = 8 + depth * 18 + "px";
        row.createEl("span", { cls: "tlb-num", text: num + "." });
        row.createEl("span", { cls: "tlb-settings-name", text: displayName(it) });
        row.createEl("span", { cls: "tlb-settings-link", text: it.link || "手工行" });
        const up = row.createEl("button", { text: "↑", title: "上移" });
        up.onclick = async () => {
          if (shiftProject(this.plugin.settings, it.id, -1)) {
            await this.plugin.save();
            this.display();
          }
        };
        const down = row.createEl("button", { text: "↓", title: "下移" });
        down.onclick = async () => {
          if (shiftProject(this.plugin.settings, it.id, 1)) {
            await this.plugin.save();
            this.display();
          }
        };
        const child = row.createEl("button", { text: "＋子项", title: "添加子项目" });
        child.onclick = () => {
          new ProjectModal(this.app, "添加子项目", { name: "", link: "" }, async (data) => {
            addProject(this.plugin.settings, data, it.id);
            await this.plugin.save();
            this.display();
          }).open();
        };
        const edit = row.createEl("button", { text: "✎", title: "编辑" });
        edit.onclick = () => {
          new ProjectModal(this.app, "编辑项目", { name: it.name, link: it.link }, async (data) => {
            updateProject(this.plugin.settings, it.id, data);
            await this.plugin.save();
            this.display();
          }).open();
        };
        const del = row.createEl("button", { text: "×", title: "删除" });
        del.onclick = async () => {
          if (!window.confirm("删除「" + displayName(it) + "」及其所有子项目？"))
            return;
          removeProject(this.plugin.settings, it.id);
          await this.plugin.save();
          this.display();
        };
        draw(it.children, depth + 1, num);
      }
    };
    draw(this.plugin.settings.projects, 0, "");
  }
};
var TaskListPlugin = class extends import_obsidian.Plugin {
  constructor() {
    super(...arguments);
    this.settings = makeSettings();
    this.timer = null;
  }
  async onload() {
    try {
      this.settings = normalizeSettings(await this.loadData());
    } catch (_e) {
      this.settings = makeSettings();
    }
    this.registerView(VIEW_TYPE, (leaf) => new BoardView(leaf, this));
    this.addCommand({
      id: "open",
      name: "打开任务看板（新标签页）",
      callback: () => {
        void this.openBoard();
      }
    });
    this.addCommand({
      id: "add-project",
      name: "添加项目",
      callback: () => {
        new ProjectModal(this.app, "添加项目", { name: "", link: "" }, async (data) => {
          addProject(this.settings, data, null);
          await this.save();
          await this.refreshViews();
        }).open();
      }
    });
    this.addSettingTab(new TaskListSettingTab(this.app, this));
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (file instanceof import_obsidian.TFile && file.extension === "md")
        this.scheduleRefresh(file.path);
    }));
  }
  onunload() {
    if (this.timer !== null)
      window.clearTimeout(this.timer);
  }
  async save() {
    await this.saveData(this.settings);
  }
  views() {
    const out = [];
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof BoardView)
        out.push(leaf.view);
    }
    return out;
  }
  async refreshViews() {
    for (const v of this.views()) {
      v.clearPreviews();
      await v.render();
    }
  }
  scheduleRefresh(path) {
    clearDocCache(path);
    if (this.timer !== null)
      window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void this.refreshViews();
    }, 300);
  }
  async openBoard() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0] || null;
    if (!leaf) {
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    const view = leaf.view;
    if (view instanceof BoardView)
      await view.render();
    this.app.workspace.revealLeaf(leaf);
  }
};

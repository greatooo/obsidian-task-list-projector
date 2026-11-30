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
function indentOf(line2) {
  const m = /^([ \t]*)/.exec(line2);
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
function makeNode(raw, level, line2, parent, titleOverride) {
  const node = {
    id: newId(),
    title: titleOverride !== void 0 ? titleOverride : cleanTitle(raw),
    raw,
    level,
    line: line2,
    notes: [],
    noteLines: [],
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
    const line2 = lines[i];
    const lineNo = i;
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line2);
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
    if (line2.trim() === "")
      continue;
    if (/^\s*%%[\s\S]*%%\s*$/.test(line2))
      continue;
    const hm = /^(#{1,6})\s+(.*)$/.exec(line2);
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
    const lm = /^([ \t]*)(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line2);
    if (lm) {
      const indent = indentOf(line2);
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
    const note = cleanNote(line2);
    if (note.trim() !== "") {
      lastNode.notes.push(note);
      lastNode.noteLines.push(lineNo);
    }
  }
  return { root, fileTitle, headingCount, listCount };
}
function findNodeByLine(root, line2) {
  if (root.line === line2)
    return root;
  for (const c of root.children) {
    const hit = findNodeByLine(c, line2);
    if (hit)
      return hit;
  }
  return null;
}
function findNodeAtLine(root, line2) {
  const at = Math.max(0, Math.floor(Number(line2) || 0));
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
    noteLines: node.noteLines.slice(),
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
    const line2 = lines[i];
    const f = /^\s*(`{3,}|~{3,})/.exec(line2);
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
      const bm = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/.exec(line2);
      if (bm && bm[1] === sub.block) {
        blockLine = i;
        break;
      }
      continue;
    }
    const hm = /^(#{1,6})\s+(.+)$/.exec(line2);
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
function parseLinks(text) {
  const out = [];
  const re = /\[\[([^\]]+)\]\]/g;
  let m;
  while ((m = re.exec(String(text != null ? text : ""))) !== null) {
    const inner = m[1].split("|")[0].trim();
    if (inner)
      out.push("[[" + inner + "]]");
  }
  return out;
}
function headingTree(text, noteName) {
  const lines = String(text != null ? text : "").split(/\r?\n/);
  const roots = [];
  const stack = [];
  const nm = String(noteName != null ? noteName : "").trim();
  let fence = null;
  for (let i = frontmatterLineCount(lines); i < lines.length; i += 1) {
    const line2 = lines[i];
    const f = /^\s*(`{3,}|~{3,})/.exec(line2);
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
    const hm = /^(#{1,6})\s+(.+)$/.exec(line2);
    if (!hm)
      continue;
    const level = hm[1].length;
    const title = headingName(hm[2]);
    if (!title)
      continue;
    const node = {
      title,
      level,
      line: i,
      link: nm ? "[[" + nm + "#" + title + "]]" : "[[#" + title + "]]",
      children: []
    };
    while (stack.length && stack[stack.length - 1].level >= level)
      stack.pop();
    if (stack.length)
      stack[stack.length - 1].children.push(node);
    else
      roots.push(node);
    stack.push(node);
  }
  return roots;
}
function pruneEmptyHeadings(text, nodes) {
  const lines = String(text != null ? text : "").split(/\r?\n/);
  const taskLine = /^\s*[-*+]\s+\[[ xX\/\-?>!]\]/;
  const nextHeading = (idx) => {
    for (let j = idx + 1; j < lines.length; j += 1) {
      if (/^#{1,6}\s+/.test(lines[j]))
        return j;
    }
    return lines.length;
  };
  const walk = (list) => {
    const out = [];
    for (const n of list) {
      const children = walk(n.children || []);
      const end = n.children && n.children.length ? n.children[0].line : nextHeading(n.line);
      let direct = false;
      for (let j = n.line + 1; j < end; j += 1) {
        if (taskLine.test(lines[j])) {
          direct = true;
          break;
        }
      }
      if (direct || children.length)
        out.push({ ...n, children });
    }
    return out;
  };
  return walk(nodes || []);
}
function compactNumber(full) {
  const parts = String(full || "").split(".").filter(Boolean);
  if (!parts.length)
    return "";
  if (parts.length <= 3)
    return parts.join(".");
  return parts[0] + "." + parts[1] + "..." + parts[parts.length - 1];
}
function refreshAncestors(ancestors) {
  for (let i = ancestors.length - 1; i >= 0; i -= 1) {
    const p = ancestors[i];
    if (p.children.length)
      p.done = p.children.every((c) => c.done);
  }
}

// model.ts
function normalizeNoteName(raw) {
  let s = String(raw == null ? "" : raw).trim();
  const wiki = /^\[\[([^\]]*)\]\]$/.exec(s);
  if (wiki)
    s = wiki[1];
  const pipe = s.indexOf("|");
  if (pipe >= 0)
    s = s.slice(0, pipe);
  const hash = s.indexOf("#");
  if (hash >= 0)
    s = s.slice(0, hash);
  s = s.replace(/\.md$/i, "").trim();
  return s.split("/").pop() || s;
}
function makeSettings() {
  return {
    projects: [],
    taskOrder: {},
    emptyTaskMode: "include",
    sortDoneLast: false,
    expandHeadings: false,
    pinned: [],
    headingBefore: null,
    archived: [],
    deleted: [],
    deletedRetentionDays: 30,
    syncNote: "Task List Projector设置同步",
    syncNotePath: "",
    syncAt: 0
  };
}
function getEmptyTaskMode(s) {
  return s.emptyTaskMode === "exclude" ? "exclude" : "include";
}
function getSortDoneLast(s) {
  return s.sortDoneLast === true;
}
function getExpandHeadings(s) {
  return s.expandHeadings === true;
}
function getPinned(s) {
  return Array.isArray(s.pinned) ? s.pinned : [];
}
var counter = 0;
function makeId() {
  counter += 1;
  return "p" + Date.now().toString(36) + counter.toString(36);
}
function newProject(name, link, auto = false) {
  return {
    id: makeId(),
    name: String(name || "").trim(),
    link: String(link || "").trim(),
    children: [],
    collapsed: false,
    auto
  };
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
        collapsed: o.collapsed === true,
        auto: o.auto === true
      });
    }
    return arr;
  };
  out.projects = clean(src.projects, /* @__PURE__ */ new Set());
  const rawMode = raw.emptyTaskMode;
  out.emptyTaskMode = rawMode === "exclude" ? "exclude" : "include";
  out.sortDoneLast = raw.sortDoneLast === true;
  out.expandHeadings = raw.expandHeadings === true;
  const seenOther = /* @__PURE__ */ new Set();
  const rawBefore = raw.headingBefore;
  out.headingBefore = Array.isArray(rawBefore) ? clean(rawBefore, seenOther) : null;
  const rawArchived = raw.archived;
  out.archived = Array.isArray(rawArchived) ? clean(rawArchived, seenOther) : [];
  const rawDeleted = raw.deleted;
  if (Array.isArray(rawDeleted)) {
    for (const v of rawDeleted) {
      if (!v || typeof v !== "object")
        continue;
      const o = v;
      if (!o.item || typeof o.item !== "object")
        continue;
      const one = clean([o.item], seenOther);
      if (!one.length)
        continue;
      out.deleted.push({
        item: one[0],
        at: typeof o.at === "number" && Number.isFinite(o.at) ? o.at : Date.now()
      });
    }
  }
  const days = raw.deletedRetentionDays;
  out.deletedRetentionDays = typeof days === "number" && Number.isFinite(days) && days >= 0 ? Math.floor(days) : 30;
  const note = raw.syncNote;
  out.syncNote = normalizeNoteName(note) || "Task List Projector设置同步";
  const notePath = raw.syncNotePath;
  out.syncNotePath = typeof notePath === "string" && notePath.trim() ? notePath.trim() : "";
  const at = raw.syncAt;
  out.syncAt = typeof at === "number" && Number.isFinite(at) ? at : 0;
  const rawPinned = raw.pinned;
  if (Array.isArray(rawPinned)) {
    const seen = /* @__PURE__ */ new Set();
    for (const v of rawPinned) {
      if (!v || typeof v !== "object")
        continue;
      const o = v;
      const pid = typeof o.projectId === "string" ? o.projectId : "";
      const line2 = typeof o.line === "number" && Number.isFinite(o.line) ? Math.max(0, Math.floor(o.line)) : -1;
      if (!pid || line2 < 0)
        continue;
      const id = typeof o.id === "string" && o.id && !seen.has(o.id) ? o.id : makeId();
      seen.add(id);
      out.pinned.push({ id, projectId: pid, line: line2, text: typeof o.text === "string" ? o.text : "" });
    }
  }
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
function pinTask(settings, projectId, line2, text) {
  if (!settings.pinned)
    settings.pinned = [];
  if (settings.pinned.some((p) => p.projectId === projectId && p.line === line2))
    return false;
  settings.pinned.push({ id: makeId(), projectId, line: line2, text: String(text || "") });
  return true;
}
function unpinTask(settings, projectId, line2) {
  if (!settings.pinned)
    return false;
  const before = settings.pinned.length;
  settings.pinned = settings.pinned.filter((p) => !(p.projectId === projectId && p.line === line2));
  return settings.pinned.length !== before;
}
function isPinned(settings, projectId, line2) {
  return getPinned(settings).some((p) => p.projectId === projectId && p.line === line2);
}
function setAutoChildren(item, children) {
  const manual = item.children.filter((c) => !c.auto);
  item.children = children.concat(manual);
  item.collapsed = false;
}
function cloneTree(list) {
  return JSON.parse(JSON.stringify(list || []));
}
function containsId(item, id) {
  if (item.id === id)
    return true;
  return (item.children || []).some((c) => containsId(c, id));
}
function dropPinsFor(settings, item) {
  if (!settings.pinned)
    return;
  settings.pinned = settings.pinned.filter((p) => !containsId(item, p.projectId));
}
function snapshotBeforeHeadings(settings) {
  if (settings.headingBefore && settings.headingBefore.length)
    return false;
  settings.headingBefore = cloneTree(settings.projects);
  return true;
}
function restoreBeforeHeadings(settings) {
  if (!settings.headingBefore)
    return false;
  settings.projects = cloneTree(settings.headingBefore);
  settings.headingBefore = null;
  return true;
}
function collapseAutoChildren(settings) {
  let n = 0;
  const walk = (list) => {
    for (const it of list) {
      if (it.children.length) {
        const kept = it.children.filter((c) => !c.auto);
        if (kept.length !== it.children.length)
          n += 1;
        it.children = kept;
      }
      walk(it.children);
    }
  };
  walk(settings.projects);
  return n;
}
function getArchived(settings) {
  return Array.isArray(settings.archived) ? settings.archived : [];
}
function getDeleted(settings) {
  return Array.isArray(settings.deleted) ? settings.deleted : [];
}
function archiveProject(settings, id) {
  const hit = locate(settings.projects, id);
  if (!hit)
    return false;
  const [item] = hit.arr.splice(hit.idx, 1);
  if (!settings.archived)
    settings.archived = [];
  settings.archived.push(item);
  dropPinsFor(settings, item);
  return true;
}
function restoreArchived(settings, id) {
  const list = getArchived(settings);
  const idx = list.findIndex((it) => it.id === id || containsId(it, id));
  if (idx < 0)
    return false;
  const [item] = list.splice(idx, 1);
  settings.projects.push(item);
  return true;
}
function trashProject(settings, id, now = Date.now()) {
  const hit = locate(settings.projects, id);
  if (!hit)
    return false;
  const [item] = hit.arr.splice(hit.idx, 1);
  if (!settings.deleted)
    settings.deleted = [];
  settings.deleted.push({ item, at: now });
  dropPinsFor(settings, item);
  return true;
}
function pruneDeleted(settings, now = Date.now()) {
  const list = getDeleted(settings);
  const days = typeof settings.deletedRetentionDays === "number" ? settings.deletedRetentionDays : 30;
  if (days <= 0)
    return 0;
  const cutoff = now - days * 864e5;
  const keep = list.filter((d) => d.at >= cutoff);
  const dropped = list.length - keep.length;
  settings.deleted = keep;
  return dropped;
}
function restoreDeleted(settings, id) {
  const list = getDeleted(settings);
  const idx = list.findIndex((d) => d.item.id === id || containsId(d.item, id));
  if (idx < 0)
    return false;
  const [entry] = list.splice(idx, 1);
  settings.projects.push(entry.item);
  return true;
}
function allProjectTrees(settings) {
  const out = [settings.projects];
  if (settings.headingBefore)
    out.push(settings.headingBefore);
  if (settings.archived)
    out.push(settings.archived);
  for (const d of getDeleted(settings))
    out.push([d.item]);
  return out;
}
function stripMd(p) {
  return String(p || "").replace(/\.md$/i, "");
}
function renameLinkedNotes(settings, oldPath, newPath) {
  const oldFull = stripMd(oldPath);
  const newFull = stripMd(newPath);
  const oldBase = oldFull.split("/").pop() || oldFull;
  const newBase = newFull.split("/").pop() || newFull;
  if (!oldFull || !newFull || oldFull === newFull)
    return 0;
  let changed = 0;
  const rewrite = (link) => {
    const m = /^\[\[([^\]]+)\]\]$/.exec(String(link || "").trim());
    if (!m)
      return link;
    const inner = m[1];
    const pipe = inner.indexOf("|");
    const target = pipe >= 0 ? inner.slice(0, pipe) : inner;
    const alias = pipe >= 0 ? inner.slice(pipe) : "";
    const hash = target.indexOf("#");
    const part = hash >= 0 ? target.slice(0, hash) : target;
    const rest = hash >= 0 ? target.slice(hash) : "";
    const plain = stripMd(part.trim());
    let next = "";
    if (plain === oldFull || plain.startsWith(oldFull + "/")) {
      next = newFull + plain.slice(oldFull.length);
    } else if (plain === oldBase && newBase !== oldBase) {
      next = newBase;
    } else {
      return link;
    }
    changed += 1;
    return "[[" + next + rest + alias + "]]";
  };
  const walk = (list) => {
    for (const it of list) {
      if (it.link)
        it.link = rewrite(it.link);
      walk(it.children || []);
    }
  };
  for (const tree of allProjectTrees(settings))
    walk(tree);
  return changed;
}

// mirror.ts
var DEFAULT_SYNC_NOTE = "Task List Projector设置同步.md";
var ID_MARK = /<!--\s*tlp:id=([A-Za-z0-9_-]+)\s*-->/;
var WIKI = /\[\[([^\]]+)\]\]/;
function rows(list, depth, out) {
  for (const it of list) {
    out.push({
      id: it.id,
      link: it.link || "",
      indent: depth * 2,
      text: it.name || "",
      at: 0
    });
    rows(it.children || [], depth + 1, out);
  }
}
function line(row, prefix = "") {
  const body = row.link || (row.text ? "（手工行：" + row.text + "）" : "（手工行）");
  return "-".repeat(1) + " ".repeat(1 + row.indent) + body + " <!-- tlp:id=" + row.id + " -->" + prefix;
}
function preserveFrontmatter(existing, body) {
  const old = String(existing || "");
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(old);
  if (!m)
    return body;
  const nl = old.indexOf("\r\n") >= 0 ? "\r\n" : "\n";
  return m[0].replace(/\r?\n/g, nl) + body.replace(/\n/g, nl);
}
function serializeMirror(settings) {
  const cur = [];
  rows(settings.projects, 0, cur);
  const arc = [];
  rows(getArchived(settings), 0, arc);
  const before = [];
  rows(settings.headingBefore || [], 0, before);
  const del = getDeleted(settings).map((d) => {
    const o = [];
    rows([d.item], 0, o);
    return { ...o[0], at: d.at };
  });
  const pinned = getPinned(settings).map((p) => ({
    id: p.projectId,
    link: "",
    indent: 0,
    text: p.text || "",
    at: p.line
  }));
  const days = typeof settings.deletedRetentionDays === "number" ? settings.deletedRetentionDays : 30;
  const out = [
    "# Task List Projector 设置同步",
    "",
    "> 本笔记由插件自动写入。手动改下面 `[[笔记名]]` 的名字并保存，插件会把新链接反向同步回 data.json，任务不会断联；`<!-- tlp:id=... -->` 是匹配用的身份标记，请勿删除。",
    "",
    "## 置顶项目"
  ];
  if (!pinned.length)
    out.push("（无）");
  for (const p of pinned) {
    out.push("- 原项目 `" + p.id + "` · 行 " + (p.at + 1) + " · " + (p.text || "（任务文本缺失）"));
  }
  out.push("", "## 当前项目");
  if (!cur.length)
    out.push("（无）");
  for (const r of cur)
    out.push(line(r));
  out.push("", "## 存档项目");
  if (!arc.length)
    out.push("（无）");
  for (const r of arc)
    out.push(line(r));
  out.push("", "## 已删除项目（保留 " + days + " 天，0 = 永久保留）");
  if (!del.length)
    out.push("（无）");
  for (const r of del) {
    out.push(line({ ...r, indent: 0 }, " · 删除于 " + new Date(r.at).toLocaleDateString("zh-CN")));
  }
  out.push("", "## 标题拆分前状态");
  if (!before.length)
    out.push("（无）");
  for (const r of before)
    out.push(line(r));
  out.push("", "## 设置");
  out.push("- 同步笔记：" + (settings.syncNote || DEFAULT_SYNC_NOTE));
  out.push("- 已删除项目保留天数：" + days);
  out.push("- 标题拆分为嵌套子项：" + (settings.expandHeadings ? "开" : "关"));
  out.push("");
  return out.join("\n");
}
function parseMirror(text) {
  const out = {
    pinned: [],
    current: [],
    archived: [],
    deleted: [],
    headingBefore: [],
    retentionDays: 30
  };
  const lines = String(text || "").split(/\r?\n/);
  let section = "";
  for (const raw of lines) {
    if (/^##\s+/.test(raw)) {
      section = raw.replace(/^##\s+/, "").trim();
      continue;
    }
    const idm = ID_MARK.exec(raw);
    if (!idm)
      continue;
    const wm = WIKI.exec(raw);
    const row = {
      id: idm[1],
      link: wm ? "[[" + wm[1] + "]]" : "",
      indent: Math.max(0, (raw.match(/^\s*/) || [""])[0].replace(/\t/g, "  ").length - 2),
      text: "",
      at: 0
    };
    if (section.indexOf("当前项目") >= 0)
      out.current.push(row);
    else if (section.indexOf("存档项目") >= 0)
      out.archived.push(row);
    else if (section.indexOf("已删除项目") >= 0)
      out.deleted.push(row);
    else if (section.indexOf("标题拆分前状态") >= 0)
      out.headingBefore.push(row);
  }
  const dm = /保留\s*(\d+)\s*天/.exec(String(text || ""));
  if (dm)
    out.retentionDays = Number(dm[1]);
  return out;
}
function findProject(list, id) {
  for (const it of list) {
    if (it.id === id)
      return it;
    const deep = findProject(it.children || [], id);
    if (deep)
      return deep;
  }
  return null;
}
function rebuildTree(rows2) {
  const root = [];
  const stack = [{ indent: -2, children: root }];
  for (const r of rows2) {
    while (stack.length > 1 && stack[stack.length - 1].indent >= r.indent)
      stack.pop();
    const item = {
      id: r.id,
      name: "",
      link: r.link,
      children: [],
      collapsed: false,
      auto: false
    };
    stack[stack.length - 1].children.push(item);
    stack.push({ indent: r.indent, children: item.children });
  }
  return root;
}
function applyMirror(settings, text) {
  const data = parseMirror(text);
  const changes = [];
  const apply = (rows2, trees) => {
    for (const r of rows2) {
      if (!r.link)
        continue;
      for (const tree of trees) {
        const hit = findProject(tree, r.id);
        if (hit && hit.link !== r.link) {
          hit.link = r.link;
          changes.push(r.id + ": " + r.link);
          break;
        }
      }
    }
  };
  apply(data.current, [settings.projects]);
  apply(data.archived, getArchived(settings));
  apply(data.deleted, getDeleted(settings).map((d) => [d.item]));
  if (!settings.headingBefore && data.headingBefore.length) {
    settings.headingBefore = rebuildTree(data.headingBefore);
    changes.push("标题拆分前状态已恢复");
  }
  if (data.retentionDays !== settings.deletedRetentionDays) {
    settings.deletedRetentionDays = data.retentionDays;
    changes.push("保留天数 " + data.retentionDays);
  }
  return changes;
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
async function syncFileFor(app, settings) {
  const picked = String(settings.syncNotePath || "").trim();
  if (picked) {
    const direct = app.vault.getAbstractFileByPath(picked);
    if (direct instanceof import_obsidian.TFile)
      return direct;
    const alt = app.vault.getAbstractFileByPath(picked.endsWith(".md") ? picked : picked + ".md");
    if (alt instanceof import_obsidian.TFile)
      return alt;
  }
  const name = normalizeNoteName(settings.syncNote || DEFAULT_SYNC_NOTE);
  if (!name)
    return null;
  const hits = app.vault.getMarkdownFiles().filter((f) => f.basename === name || f.path === name || f.path === name + ".md");
  if (hits.length > 1) {
    for (const f of hits) {
      try {
        const t = await app.vault.cachedRead(f);
        if (t.indexOf("tlp:id=") >= 0 || t.indexOf("# Task List Projector 设置同步") >= 0)
          return f;
      } catch (_e) {
      }
    }
    hits.sort((a, b) => a.path.length - b.path.length);
    return hits[0];
  }
  if (hits.length)
    return hits[0];
  const found = fileFor(app, name, "");
  return found && found.extension === "md" ? found : null;
}
function isSyncNotePath(path, settings) {
  const picked = String(settings.syncNotePath || "").trim();
  if (picked)
    return path === picked || path === picked.replace(/\.md$/i, "") + ".md";
  const name = normalizeNoteName(settings.syncNote || DEFAULT_SYNC_NOTE);
  if (!name || !/\.md$/i.test(path))
    return false;
  const base = path.split("/").pop() || path;
  return base === name + ".md" || path === name + ".md";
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
    const conv = (list, parent) => {
      const out = [];
      for (const t of list) {
        const node = {
          line: t.line,
          done: t.done,
          status: t.status,
          text: t.text,
          raw: lines[t.line] || "",
          notes: t.notes.slice(),
          noteLines: t.noteLines.slice(),
          children: [],
          parent
        };
        node.children = conv(t.children, node);
        if (mode === "exclude" && !t.text.trim()) {
          for (const child of node.children)
            out.push(child);
          continue;
        }
        out.push(node);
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
async function writeTaskLines(app, pv, edits) {
  if (!pv.file || !edits.length)
    return false;
  const nl = newlineOf(pv.text);
  const lines = pv.text.split(/\r?\n/);
  for (const e of edits) {
    if (lines[e.line] === void 0)
      return false;
    lines[e.line] = e.next;
  }
  const full = lines.join(nl);
  try {
    await app.vault.modify(pv.file, full);
  } catch (_e) {
    new import_obsidian.Notice("写回笔记失败：" + pv.file.basename);
    return false;
  }
  pv.text = full;
  clearDocCache(pv.file.path);
  return true;
}
function statusChar(done) {
  return done ? "x" : " ";
}
async function toggleTask(app, pv, task, done) {
  const re = /^(\s*-\s*\[)([ xX\/\-?>!])(\])/;
  const edits = [];
  const walk = (t) => {
    const raw = pv.text.split(/\r?\n/)[t.line];
    if (raw === void 0)
      return;
    const m = re.exec(raw);
    if (m)
      edits.push({ line: t.line, next: m[1] + statusChar(done) + m[3] + raw.slice(m[0].length) });
    t.children.forEach(walk);
  };
  walk(task);
  const chain = [];
  for (let p = task.parent; p; p = p.parent)
    chain.unshift(p);
  const reflect = (t) => {
    t.done = done;
    t.status = statusChar(done);
    t.children.forEach(reflect);
  };
  reflect(task);
  const before = chain.map((p) => p.done);
  refreshAncestors(chain);
  chain.forEach((p, i) => {
    if (p.done === before[i])
      return;
    const raw = pv.text.split(/\r?\n/)[p.line];
    if (raw === void 0)
      return;
    const m = re.exec(raw);
    if (m)
      edits.push({ line: p.line, next: m[1] + statusChar(p.done) + m[3] + raw.slice(m[0].length) });
    p.status = statusChar(p.done);
  });
  if (await writeTaskLines(app, pv, edits))
    return;
  reflect(task);
  chain.forEach((p, i) => {
    p.done = before[i];
    p.status = statusChar(before[i]);
  });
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
function locateTask(list, line2) {
  for (let i = 0; i < list.length; i += 1) {
    if (list[i].line === line2)
      return { arr: list, idx: i };
    const deep = locateTask(list[i].children, line2);
    if (deep)
      return deep;
  }
  return null;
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
  constructor(app, onPick, plain = false) {
    super(app);
    this.onPick = onPick;
    this.plain = plain;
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
    const add = (label, link, target) => {
      const box = this.detailEl;
      const b = box.createEl("button", { cls: "tlb-picker-item", text: label });
      b.onclick = () => {
        this.onPick(link, target);
        this.close();
      };
    };
    add("整篇笔记", this.plain ? file.basename : "[[" + file.basename + "]]", file);
    if (this.plain)
      return;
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
      add("# " + h, "[[" + file.basename + "#" + h + "]]", file);
    for (const id of blocks.slice(0, 40))
      add("^" + id, "[[" + file.basename + "#^" + id + "]]", file);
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
    this.stats = /* @__PURE__ */ new Map();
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
  async previewFor(item) {
    let pv = this.previews.get(item.id);
    if (!pv || pv.link !== item.link) {
      pv = await loadPreview(this.app, item.link, "", getEmptyTaskMode(this.plugin.settings));
      this.previews.set(item.id, pv);
    }
    return pv;
  }
  async collectStats() {
    const taskKeys = /* @__PURE__ */ new Map();
    const walk = async (list) => {
      for (const item of list) {
        await walk(item.children || []);
        const pv = await this.previewFor(item);
        const own = /* @__PURE__ */ new Map();
        const prefix = pv.file ? pv.file.path : "link:" + pv.link;
        const add = (tasks) => {
          for (const task of tasks) {
            const key = prefix + "#" + task.line;
            if (!own.has(key))
              own.set(key, task.done);
            add(task.children);
          }
        };
        add(pv.tasks);
        for (const child of item.children || []) {
          const sub = taskKeys.get(child.id);
          if (!sub)
            continue;
          for (const [key, done2] of sub)
            if (!own.has(key))
              own.set(key, done2);
        }
        taskKeys.set(item.id, own);
        let done = 0;
        for (const value of own.values())
          if (value)
            done += 1;
        this.stats.set(item.id, { done, total: own.size });
      }
    };
    await walk(this.plugin.settings.projects);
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
    await this.collectStats();
    await this.drawPinned(tbody);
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
          const tg = numBox.createEl("button", { cls: "tlb-toggle", text: item.collapsed ? "▸" : "▾" });
          tg.onclick = async (e) => {
            e.stopPropagation();
            toggleCollapsed(this.plugin.settings, item.id);
            await this.plugin.save();
            await this.render();
          };
        } else {
          numBox.createEl("span", { cls: "tlb-toggle-ph" });
        }
        numBox.createEl("span", { cls: "tlb-num", text: compactNumber(num) });
        const nameTd = row.createEl("td", { cls: "tlb-c-name" });
        const linkEl = nameTd.createEl("a", { cls: "internal-link tlb-name", text: displayName(item) });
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
        const del = ops.createEl("button", { cls: "tlb-op tlb-op-danger", text: "×", title: "删除（移入已删除项目）" });
        del.onclick = async (e) => {
          e.stopPropagation();
          if (!window.confirm("删除「" + displayName(item) + "」及其所有子项目？项目会进入「已删除项目」备份。"))
            return;
          trashProject(this.plugin.settings, item.id, Date.now());
          await this.plugin.save();
          await this.render();
        };
        row.oncontextmenu = (e) => {
          e.preventDefault();
          e.stopPropagation();
          const menu = new import_obsidian.Menu(this.app);
          menu.addItem((mi) => mi.setTitle("存档该项目").setIcon("archive").onClick(() => void this.archiveProject(item.id)));
          menu.showAtMouseEvent(e);
        };
        const pv = await this.previewFor(item);
        const stat = this.stats.get(item.id) || countPreview(pv);
        const value = pct(stat.done, stat.total);
        const isOpen = this.expanded.has(item.id);
        const countTd = row.createEl("td", { cls: "tlb-c-count tlb-clickable", text: stat.done + "/" + stat.total });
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
          await dropProject(e.dataTransfer ? e.dataTransfer.getData("text/plain") : "", item.id);
        };
        attachTouchDrag(rowGrip, row, "tr.tlb-row", "tlb-drop-target", () => item.id, (node) => node.dataset.id || "", dropProject);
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
  async drawPinned(tbody) {
    const refs = getPinned(this.plugin.settings);
    if (!refs.length)
      return;
    const entries = [];
    for (const ref of refs) {
      let pv = this.previews.get(ref.projectId);
      if (!pv) {
        const owner = findItem(this.plugin.settings, ref.projectId);
        if (!owner)
          continue;
        pv = await loadPreview(this.app, owner.link, "", getEmptyTaskMode(this.plugin.settings));
        this.previews.set(ref.projectId, pv);
      }
      const hit = locateTask(pv.tasks, ref.line);
      if (hit)
        entries.push({ ref, pv, task: hit.arr[hit.idx] });
    }
    let done = 0;
    for (const e of entries)
      if (e.task.done)
        done += 1;
    const row = tbody.createEl("tr", { cls: "tlb-row tlb-pinned-row" });
    row.dataset.id = "__pinned__";
    const numTd = row.createEl("td", { cls: "tlb-c-num" });
    const box = numTd.createDiv({ cls: "tlb-num-box" });
    box.createEl("span", { cls: "tlb-toggle-ph" });
    box.createEl("span", { cls: "tlb-num", text: "★" });
    const nameTd = row.createEl("td", { cls: "tlb-c-name" });
    nameTd.createEl("span", { cls: "tlb-name", text: "置顶汇总" });
    nameTd.createEl("span", { cls: "tlb-hint", text: "（Ctrl+点击任务跳回原项目）" });
    const stat = done + "/" + entries.length;
    const value = pct(done, entries.length);
    const countTd = row.createEl("td", { cls: "tlb-c-count tlb-clickable", text: stat });
    countTd.onclick = () => this.toggleExpand("__pinned__");
    const barTd = row.createEl("td", { cls: "tlb-c-bar tlb-clickable" });
    barTd.onclick = () => this.toggleExpand("__pinned__");
    const track = barTd.createDiv({ cls: "tlb-capsule" }).createDiv({ cls: "tlb-track" });
    track.createDiv({ cls: "tlb-seg tlb-done" }).style.width = value + "%";
    track.createDiv({ cls: "tlb-seg tlb-todo" }).style.width = 100 - value + "%";
    barTd.createEl("span", { cls: "tlb-pct", text: value + "%" });
    if (!this.expanded.has("__pinned__"))
      return;
    const paneRow = tbody.createEl("tr", { cls: "tlb-preview-row" });
    const cell = paneRow.createEl("td", { cls: "tlb-preview-cell" });
    cell.setAttribute("colspan", "4");
    const listEl = cell.createDiv({ cls: "tlb-task-list" });
    if (!entries.length) {
      listEl.createDiv({ cls: "tlb-hint", text: "置顶项已失效（原任务或项目已删除）。" });
      return;
    }
    for (const e of entries) {
      const line2 = listEl.createDiv({ cls: "tlb-task-row tlb-pinned-task" });
      line2.dataset.line = String(e.task.line);
      const cb = line2.createEl("input", { type: "checkbox" });
      cb.checked = e.task.done;
      cb.onclick = async (ev) => {
        ev.stopPropagation();
        await toggleTask(this.app, e.pv, e.task, cb.checked);
        await this.render();
      };
      line2.createEl("span", { cls: "tlb-task-text", text: e.task.text || "（空清单项）" });
      const owner = findItem(this.plugin.settings, e.ref.projectId);
      line2.createEl("span", { cls: "tlb-hint", text: "← " + (owner ? displayName(owner) : "原项目") });
      const jump = line2.createEl("button", { cls: "tlb-task-op", text: "↗", title: "跳回原项目并定位该任务（或 Ctrl+点击本行）" });
      jump.onclick = (ev) => {
        ev.stopPropagation();
        void this.jumpToPinned(e.ref);
      };
      line2.onclick = (ev) => {
        if (ev.ctrlKey || ev.metaKey) {
          ev.preventDefault();
          void this.jumpToPinned(e.ref);
        }
      };
    }
  }
  async jumpToPinned(ref) {
    const owner = findItem(this.plugin.settings, ref.projectId);
    if (!owner) {
      new import_obsidian.Notice("原项目已被删除");
      return;
    }
    this.expanded.add(ref.projectId);
    await this.render();
    const rows2 = Array.from(this.contentEl.querySelectorAll("tr.tlb-preview-row .tlb-task-row"));
    const target = rows2.find((r) => {
      const pv = this.previews.get(ref.projectId);
      if (!pv)
        return false;
      return r.dataset.line === String(ref.line);
    });
    if (target) {
      target.addClass("tlb-task-flash");
      if (typeof target.scrollIntoView === "function")
        target.scrollIntoView({ block: "center" });
      const doc = target.ownerDocument;
      const win = doc.defaultView;
      if (win && typeof win.setTimeout === "function") {
        win.setTimeout(() => target.removeClass("tlb-task-flash"), 1800);
      }
    } else {
      new import_obsidian.Notice("已展开原项目；该任务行可能已被移动或删除");
    }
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
            notes: [],
            noteLines: [],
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
      const line2 = list.createDiv({ cls: "tlb-task-row" });
      line2.dataset.line = String(t.line);
      const grip = line2.createEl("span", { cls: "tlb-grip tlb-task-grip", text: "⠿" });
      grip.setAttribute("title", "拖动调整执行顺序（只改本看板，不动原笔记）");
      line2.setAttribute("draggable", "true");
      const dropTask = async (fromStr, toStr) => {
        const from = Number(fromStr);
        const target = Number(toStr);
        if (!Number.isFinite(from) || !Number.isFinite(target) || from === target)
          return;
        const idx = flat.findIndex((f) => f.task.line === from);
        const to = flat.findIndex((f) => f.task.line === target);
        if (idx < 0 || to < 0)
          return;
        const parentOf = (no2) => {
          const bits = no2.split(".");
          bits.pop();
          return bits.join(".");
        };
        if (parentOf(flat[idx].no) !== parentOf(flat[to].no)) {
          new import_obsidian.Notice("任务只能在同级之间调整顺序，不能跨级移动。");
          return;
        }
        const [moved] = flat.splice(idx, 1);
        flat.splice(to, 0, moved);
        await persistOrder();
        await this.render();
      };
      line2.ondragstart = (e) => {
        if (touchDragActive) {
          if (typeof e.preventDefault === "function")
            e.preventDefault();
          return;
        }
        if (e.dataTransfer)
          e.dataTransfer.setData("text/plain", String(t.line));
        line2.addClass("tlb-task-dragging");
      };
      line2.ondragend = () => line2.removeClass("tlb-task-dragging");
      line2.ondragover = (e) => {
        e.preventDefault();
        line2.addClass("tlb-task-drop-target");
      };
      line2.ondragleave = () => line2.removeClass("tlb-task-drop-target");
      line2.ondrop = async (e) => {
        e.preventDefault();
        line2.removeClass("tlb-task-drop-target");
        await dropTask(e.dataTransfer ? e.dataTransfer.getData("text/plain") : "", String(t.line));
      };
      attachTouchDrag(grip, line2, ".tlb-task-row", "tlb-task-drop-target", () => String(t.line), (el) => el.dataset.line || "", dropTask);
      line2.createEl("span", { cls: "tlb-task-num", text: compactNumber(no) });
      const cb = line2.createEl("input", { type: "checkbox" });
      cb.checked = t.done;
      cb.onclick = async (e) => {
        e.stopPropagation();
        await toggleTask(this.app, pv, t, cb.checked);
        await this.render();
      };
      const isEmpty = !t.text.trim();
      const text = line2.createEl("span", { cls: "tlb-task-text" + (isEmpty ? " tlb-task-empty" : "") });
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
      line2.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const menu = new import_obsidian.Menu(this.app);
        menu.addItem((item) => item.setTitle("插入任务（同级）").setIcon("plus").onClick(() => void this.insertTask(pv, t, false, id)));
        menu.addItem((item) => item.setTitle("插入子任务（下一级）").setIcon("indent").onClick(() => void this.insertTask(pv, t, true, id)));
        const pinned = isPinned(this.plugin.settings, id, t.line);
        menu.addItem((item) => item.setTitle(pinned ? "取消置顶（移出汇总）" : "置顶到汇总").setIcon(pinned ? "x" : "pin").onClick(() => {
          if (pinned)
            unpinTask(this.plugin.settings, id, t.line);
          else
            pinTask(this.plugin.settings, id, t.line, t.text);
          void this.plugin.save().then(() => this.render());
        }));
        menu.showAtMouseEvent(e);
      };
      const jump = line2.createEl("button", { cls: "tlb-task-op tlb-task-jump", text: "↗", title: "跳到源笔记该任务行" });
      jump.onclick = (e) => {
        e.stopPropagation();
        void this.jumpToTask(pv, t);
      };
    }
  }
  async archiveProject(id) {
    if (!archiveProject(this.plugin.settings, id))
      return;
    this.previews.delete(id);
    await this.plugin.save();
    await this.render();
    new import_obsidian.Notice("项目已存档，可在设置页恢复。");
  }
  editProject(id, parentId) {
    const hit = id ? findItem(this.plugin.settings, id) : null;
    new ProjectModal(this.app, id ? "编辑项目" : parentId ? "添加子项目" : "添加项目", hit ? { name: hit.name, link: hit.link } : { name: "", link: "" }, (data) => void applyProjectLinks(this.plugin, this.app, id, parentId, data).then(() => this.render())).open();
  }
};
async function expandHeadingsFor(app, settings, item) {
  if (!getExpandHeadings(settings))
    return;
  const sub = parseLink(item.link);
  if (!sub || !sub.path || sub.heading || sub.block)
    return;
  const file = fileFor(app, sub.path, "");
  if (!file)
    return;
  let text = "";
  try {
    text = await app.vault.cachedRead(file);
  } catch (_e) {
    return;
  }
  const tree = pruneEmptyHeadings(text, headingTree(text, file.basename));
  const build = (nodes) => nodes.map((n) => {
    const child = newProject(n.title, n.link, true);
    child.children = build(n.children);
    return child;
  });
  setAutoChildren(item, build(tree));
}
async function applyProjectLinks(plugin, app, id, parentId, data) {
  const settings = plugin.settings;
  if (id)
    updateProject(settings, id, data);
  const item = id ? findItem(settings, id) : addProject(settings, data, parentId);
  if (!item)
    return;
  const links = parseLinks(data.link);
  if (links.length > 1) {
    item.link = "";
    item.children = item.children.filter((c) => !c.auto);
    for (const link of links) {
      const child = newProject("", link, true);
      item.children.push(child);
      await expandHeadingsFor(app, settings, child);
    }
  } else {
    await expandHeadingsFor(app, settings, item);
  }
  await plugin.save();
}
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
    new import_obsidian.Setting(containerEl).setName("标题拆分为嵌套子项").setDesc("开启后：关联整篇笔记的项目/子项，会按笔记里的 Markdown 标题层级自动生成子项（# → 第一级子项，## → 其子项，依此类推）。清单任务在各子项内排序，不跨级；整项顺序仍可在项目列表里拖动。").addToggle((t) => {
      t.setValue(getExpandHeadings(this.plugin.settings));
      t.onChange(async (v) => {
        const s2 = this.plugin.settings;
        if (v && !s2.expandHeadings)
          snapshotBeforeHeadings(s2);
        s2.expandHeadings = v;
        if (v) {
          const walk = async (list2) => {
            for (const it of list2) {
              await expandHeadingsFor(this.app, s2, it);
              await walk(it.children);
            }
          };
          await walk(s2.projects);
        } else if (!restoreBeforeHeadings(s2)) {
          collapseAutoChildren(s2);
        }
        await this.plugin.save();
        await this.plugin.refreshViews();
        this.display();
      });
      return t;
    });
    new import_obsidian.Setting(containerEl).addButton((b) => b.setButtonText("＋ 添加项目").setCta().onClick(() => {
      new ProjectModal(this.app, "添加项目", { name: "", link: "" }, (data) => {
        void applyProjectLinks(this.plugin, this.app, null, null, data).then(() => this.display());
      }).open();
    }));
    const list = containerEl.createDiv({ cls: "tlb-settings-list" });
    const draw = (items, depth, prefix) => {
      for (let i = 0; i < items.length; i += 1) {
        const it = items[i];
        const num = partNo(prefix, i);
        const row = list.createDiv({ cls: "tlb-settings-row" });
        row.style.paddingLeft = 8 + depth * 18 + "px";
        row.createEl("span", { cls: "tlb-num", text: compactNumber(num) + "." });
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
          new ProjectModal(this.app, "添加子项目", { name: "", link: "" }, (data) => {
            void applyProjectLinks(this.plugin, this.app, null, it.id, data).then(() => this.display());
          }).open();
        };
        const edit = row.createEl("button", { text: "✎", title: "编辑" });
        edit.onclick = () => {
          new ProjectModal(this.app, "编辑项目", { name: it.name, link: it.link }, (data) => {
            void applyProjectLinks(this.plugin, this.app, it.id, null, data).then(() => this.display());
          }).open();
        };
        const arc = row.createEl("button", { text: "存档", title: "存档（可从下方恢复）" });
        arc.onclick = async () => {
          archiveProject(this.plugin.settings, it.id);
          await this.plugin.save();
          this.display();
          await this.plugin.refreshViews();
        };
        const del = row.createEl("button", { text: "×", title: "删除（移入已删除项目）" });
        del.onclick = async () => {
          if (!window.confirm("删除「" + displayName(it) + "」及其所有子项目？项目会进入「已删除项目」备份。"))
            return;
          trashProject(this.plugin.settings, it.id, Date.now());
          await this.plugin.save();
          this.display();
          await this.plugin.refreshViews();
        };
        draw(it.children, depth + 1, num);
      }
    };
    draw(this.plugin.settings.projects, 0, "");
    containerEl.createEl("h3", { text: "备份与同步" });
    const s = this.plugin.settings;
    new import_obsidian.Setting(containerEl).setName("设置同步笔记").setDesc("输入笔记关键词后回车即关联（只显示笔记名，不用 [[ ]] 和 .md），也可点 🔍 选取精确笔记；data.json 会镜像到这篇 md，笔记里改 [[笔记名]] 后保存会自动反向更新项目链接。").addText((t) => {
      t.setValue(normalizeNoteName(s.syncNote || DEFAULT_SYNC_NOTE));
      t.setPlaceholder("输入笔记关键词，回车关联");
      const input = t.inputEl;
      const box = input.parentElement || input;
      const suggest = box.createDiv({ cls: "tlb-picker-suggest tlb-sync-suggest" });
      suggest.style.display = "none";
      let hits = [];
      const apply = (file) => {
        s.syncNote = file.basename;
        s.syncNotePath = file.path;
        t.setValue(file.basename);
        suggest.empty();
        suggest.style.display = "none";
        void this.plugin.save().then(() => new import_obsidian.Notice("同步笔记已关联：" + file.path));
      };
      const search = () => {
        suggest.empty();
        const q = normalizeNoteName(input.value).toLowerCase();
        hits = this.app.vault.getMarkdownFiles().filter((f) => !q || f.basename.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)).sort((a, b) => a.path.length - b.path.length).slice(0, 8);
        for (const f of hits) {
          const b = suggest.createEl("button", { cls: "tlb-picker-item", text: f.basename });
          b.title = f.path;
          b.onclick = () => apply(f);
        }
        suggest.style.display = hits.length ? "block" : "none";
      };
      t.onChange((v) => {
        const name = normalizeNoteName(v);
        s.syncNote = name;
        const stillThere = !!s.syncNotePath && this.app.vault.getMarkdownFiles().some((f) => f.basename === name && f.path === s.syncNotePath);
        if (!stillThere)
          s.syncNotePath = "";
        search();
        void this.plugin.saveData(s);
      });
      input.addEventListener("keydown", (e) => {
        if (e.key !== "Enter")
          return;
        e.preventDefault();
        if (hits.length)
          apply(hits[0]);
      });
      return t;
    }).addButton((b) => b.setButtonText("🔍 搜索笔记").onClick(() => {
      new NotePickerModal(this.app, (name, file) => {
        s.syncNote = name;
        s.syncNotePath = file.path;
        void this.plugin.save().then(() => {
          new import_obsidian.Notice("同步笔记已关联：" + file.path);
          this.display();
        });
      }, true).open();
    }));
    new import_obsidian.Setting(containerEl).setName("已删除项目保留天数").setDesc("点 × 删除的项目会保留在 md 镜像里，超过天数后自动清理；0 = 永久保留。").addText((t) => {
      t.setValue(String(typeof s.deletedRetentionDays === "number" ? s.deletedRetentionDays : 30));
      t.onChange(async (v) => {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0)
          return;
        s.deletedRetentionDays = Math.floor(n);
        await this.plugin.save();
      });
      return t;
    });
    new import_obsidian.Setting(containerEl).setName("同步笔记操作").setDesc("立即写入：data.json → md；从笔记恢复：手动改过 md 后点此写回 data.json。").addButton((b) => b.setButtonText("立即写入同步笔记").onClick(async () => {
      await this.plugin.writeMirror();
    })).addButton((b) => b.setButtonText("从笔记恢复").setCta().onClick(async () => {
      const n = await this.plugin.syncFromMirror(true);
      new import_obsidian.Notice(n ? "已从同步笔记更新 " + n + " 处" : "同步笔记与当前设置一致");
      this.display();
    }));
    const dump = (title, list2, restore) => {
      containerEl.createEl("h4", { text: title + "（" + list2.length + "）" });
      const box = containerEl.createDiv({ cls: "tlb-settings-list" });
      if (!list2.length)
        box.createEl("div", { cls: "tlb-hint", text: "（无）" });
      for (const it of list2) {
        const row = box.createDiv({ cls: "tlb-settings-row" });
        row.createEl("span", { cls: "tlb-settings-name", text: displayName(it) });
        row.createEl("span", { cls: "tlb-settings-link", text: it.link || "手工行" });
        const btn = row.createEl("button", { text: "恢复到项目列表" });
        btn.onclick = async () => {
          if (restore(it.id)) {
            await this.plugin.save();
            this.display();
            await this.plugin.refreshViews();
          }
        };
      }
    };
    dump("存档项目", getArchived(s), (id) => restoreArchived(s, id));
    const deleted = getDeleted(s);
    containerEl.createEl("h4", { text: "已删除项目（" + deleted.length + "，保留 " + (typeof s.deletedRetentionDays === "number" ? s.deletedRetentionDays : 30) + " 天）" });
    const delBox = containerEl.createDiv({ cls: "tlb-settings-list" });
    if (!deleted.length)
      delBox.createEl("div", { cls: "tlb-hint", text: "（无）" });
    for (const d of deleted) {
      const row = delBox.createDiv({ cls: "tlb-settings-row" });
      row.createEl("span", { cls: "tlb-settings-link", text: new Date(d.at).toLocaleDateString("zh-CN") });
      row.createEl("span", { cls: "tlb-settings-name", text: displayName(d.item) });
      row.createEl("span", { cls: "tlb-settings-link", text: d.item.link || "手工行" });
      const btn = row.createEl("button", { text: "恢复" });
      btn.onclick = async () => {
        if (restoreDeleted(s, d.item.id)) {
          await this.plugin.save();
          this.display();
          await this.plugin.refreshViews();
        }
      };
    }
  }
};
var TaskListPlugin = class extends import_obsidian.Plugin {
  constructor() {
    super(...arguments);
    this.settings = makeSettings();
    this.timer = null;
    this.mirrorWriting = false;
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
    const dropped = pruneDeleted(this.settings);
    if (dropped)
      void this.saveData(this.settings);
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (!(file instanceof import_obsidian.TFile) || file.extension !== "md")
        return;
      if (isSyncNotePath(file.path, this.settings) && !this.mirrorWriting) {
        if (this.timer !== null)
          window.clearTimeout(this.timer);
        this.timer = window.setTimeout(() => {
          this.timer = null;
          void this.syncFromMirror();
        }, 500);
        return;
      }
      this.scheduleRefresh(file.path);
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (!(file instanceof import_obsidian.TFile) || file.extension !== "md")
        return;
      const wasSync = isSyncNotePath(oldPath, this.settings);
      if (wasSync) {
        this.settings.syncNote = file.basename;
        this.settings.syncNotePath = file.path;
        void this.saveData(this.settings);
      }
      if (!renameLinkedNotes(this.settings, oldPath, file.path) && !wasSync)
        return;
      void this.save().then(() => this.refreshViews());
    }));
  }
  onunload() {
    if (this.timer !== null)
      window.clearTimeout(this.timer);
  }
  async save() {
    await this.saveData(this.settings);
    await this.writeMirror();
  }
  async writeMirror() {
    const name = normalizeNoteName(this.settings.syncNote || DEFAULT_SYNC_NOTE);
    if (!name) {
      new import_obsidian.Notice("同步笔记名不能为空");
      return false;
    }
    const text = serializeMirror(this.settings);
    this.mirrorWriting = true;
    try {
      let file = await syncFileFor(this.app, this.settings);
      if (!file) {
        file = await this.app.vault.create(name + ".md", text);
      } else {
        const old = await this.app.vault.cachedRead(file);
        const full = preserveFrontmatter(old, text);
        if (old !== full)
          await this.app.vault.modify(file, full);
      }
      this.settings.syncNote = file.basename;
      this.settings.syncNotePath = file.path;
      this.settings.syncAt = Date.now();
      await this.saveData(this.settings);
      new import_obsidian.Notice("已写入同步笔记：" + file.path);
      return true;
    } catch (e) {
      new import_obsidian.Notice("写入同步笔记失败：" + (e instanceof Error ? e.message : String(e)));
      return false;
    } finally {
      this.mirrorWriting = false;
    }
  }
  async syncFromMirror(interactive = false) {
    const file = await syncFileFor(this.app, this.settings);
    if (!(file instanceof import_obsidian.TFile)) {
      if (interactive)
        new import_obsidian.Notice("找不到同步笔记：" + normalizeNoteName(this.settings.syncNote || DEFAULT_SYNC_NOTE));
      return 0;
    }
    if (this.settings.syncNotePath !== file.path) {
      this.settings.syncNotePath = file.path;
      this.settings.syncNote = file.basename;
      await this.saveData(this.settings);
    }
    let text = "";
    try {
      text = await this.app.vault.cachedRead(file);
    } catch (_e) {
      return 0;
    }
    const changes = applyMirror(this.settings, text);
    if (!changes.length)
      return 0;
    this.mirrorWriting = true;
    try {
      await this.saveData(this.settings);
    } finally {
      this.mirrorWriting = false;
    }
    await this.refreshViews();
    if (interactive)
      new import_obsidian.Notice("已同步 " + changes.length + " 处：" + changes.slice(0, 3).join("；"));
    return changes.length;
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

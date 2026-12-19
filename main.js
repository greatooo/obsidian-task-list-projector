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
  NotePickerModal: () => NotePickerModal,
  clearDocCache: () => clearDocCache,
  default: () => TaskListPlugin,
  matchSearchQuery: () => matchSearchQuery,
  parseSearchQuery: () => parseSearchQuery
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
function countTasks(items) {
  let total = 0;
  let done = 0;
  const walk = (list) => {
    for (const t of list) {
      total += 1;
      if (t.done)
        done += 1;
      walk(t.children);
    }
  };
  walk(items);
  return { total, done };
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
  const sectionHasTask = (head) => {
    let stop = n;
    for (const o of heads) {
      if (o.line > head.line && o.level <= head.level) {
        stop = o.line;
        break;
      }
    }
    for (let i = head.line + 1; i < stop; i += 1) {
      if (/^\s*[-*+]\s+\[[ xX\/\-?>!]\]/.test(lines[i]))
        return true;
    }
    return false;
  };
  const h = hits.find(sectionHasTask) || hits[0];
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
function taskHeadingTree(text, noteName, excludeEmpty = false) {
  const lines = String(text != null ? text : "").split(/\r?\n/);
  const taskLine = /^\s*[-*+]\s+\[[ xX\/\-?>!]\]/;
  const countsAsTask = (raw) => {
    if (!taskLine.test(raw))
      return false;
    if (!excludeEmpty)
      return true;
    const m = /^\s*[-*+]\s+\[[ xX\/\-?>!]\]\s*(.*)$/.exec(raw);
    return !!(m && m[1].trim());
  };
  const nextHeading = (idx) => {
    for (let j = idx + 1; j < lines.length; j += 1) {
      if (/^#{1,6}\s+/.test(lines[j]))
        return j;
    }
    return lines.length;
  };
  const walk = (nodes) => {
    const out = [];
    for (const n of nodes) {
      const kids = walk(n.children || []);
      const end = nextHeading(n.line);
      let direct = false;
      for (let j = n.line + 1; j < end; j += 1) {
        if (countsAsTask(lines[j])) {
          direct = true;
          break;
        }
      }
      if (direct)
        out.push({ ...n, children: kids });
      else
        out.push(...kids);
    }
    return out;
  };
  return walk(headingTree(text, noteName));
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
function noteLinePrefix(raw) {
  const m = /^(\s*(?:>\s?)?)/.exec(String(raw != null ? raw : ""));
  return m ? m[1] : "";
}
function noteFallbackPrefix(taskRaw) {
  const lead = /^(\s*)/.exec(String(taskRaw != null ? taskRaw : ""));
  const indent = lead ? lead[1] : "";
  const unit = indent.indexOf("	") >= 0 ? "	" : "  ";
  return indent + unit + "> ";
}
function applyNoteLines(text, taskLine, noteLines, newNotes, fallbackPrefix) {
  const nl = text.indexOf("\r\n") >= 0 ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const sorted = (Array.isArray(noteLines) ? noteLines : []).filter((n) => Number.isInteger(n) && n >= 0 && n < lines.length).sort((a, b) => a - b);
  const fresh = (Array.isArray(newNotes) ? newNotes : []).map((s) => String(s != null ? s : ""));
  if (fresh.length === 0) {
    const remove = new Set(sorted);
    const region = [];
    let hasNote = sorted.length > 0;
    for (let i = Math.min(taskLine + 1, lines.length); i < lines.length; i += 1) {
      const l = lines[i];
      if (remove.has(i)) {
        region.push(i);
        continue;
      }
      if (/^\s*>\s*$/.test(l)) {
        region.push(i);
        hasNote = true;
        continue;
      }
      if (l.trim() === "") {
        region.push(i);
        continue;
      }
      break;
    }
    if (hasNote) {
      for (let i = region.length - 1; i >= 0; i -= 1)
        lines.splice(region[i], 1);
    }
    return { text: lines.join(nl), lines: [] };
  }
  const common = Math.min(sorted.length, fresh.length);
  const prefixes = [];
  for (let i = 0; i < fresh.length; i += 1) {
    if (i < sorted.length) {
      prefixes.push(noteLinePrefix(lines[sorted[i]]));
    } else if (sorted.length > 0) {
      prefixes.push(noteLinePrefix(lines[sorted[sorted.length - 1]]));
    } else {
      prefixes.push(fallbackPrefix);
    }
  }
  for (let i = common - 1; i >= 0; i -= 1) {
    lines[sorted[i]] = prefixes[i] + fresh[i];
  }
  for (let i = sorted.length - 1; i >= common; i -= 1) {
    lines.splice(sorted[i], 1);
  }
  const extra = fresh.slice(common);
  if (extra.length) {
    const at = common > 0 ? sorted[common - 1] + 1 : Math.min(taskLine + 1, lines.length);
    const block = extra.map((s, i) => prefixes[common + i] + s);
    for (let i = block.length - 1; i >= 0; i -= 1)
      lines.splice(at, 0, block[i]);
  }
  const start = common > 0 ? sorted[0] : Math.min(taskLine + 1, lines.length);
  const outLines = [];
  for (let i = 0; i < fresh.length; i += 1)
    outLines.push(start + i);
  if (fresh.length > 0) {
    const end = start + fresh.length - 1;
    if (end + 1 < lines.length && lines[end + 1].trim() !== "")
      lines.splice(end + 1, 0, "");
  }
  return { text: lines.join(nl), lines: outLines };
}
function normalizeNoteMatchText(raw) {
  let s = String(raw != null ? raw : "").replace(/\r/g, "");
  for (let i = 0; i < 6; i += 1) {
    const next = s.replace(/^\s*(?:[-*+]\s+|>\s?|\d+[.)]\s+|\[[ xX]\]\s*)/, "");
    if (next === s)
      break;
    s = next;
  }
  s = s.replace(/\^[\w-]+\s*$/, "");
  s = s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2");
  s = s.replace(/\[\[([^\]]+)\]\]/g, "$1");
  s = s.replace(/[*_`~]/g, "");
  return s.trim();
}
function matchNoteLineByText(lines, clicked, near) {
  const needle = normalizeNoteMatchText(clicked);
  if (!needle)
    return null;
  const norm = (Array.isArray(lines) ? lines : []).map((s) => normalizeNoteMatchText(s));
  const hit = (i) => {
    const n = norm[i];
    if (!n)
      return false;
    if (n === needle)
      return true;
    if (needle.length < 2 || n.length < 2)
      return false;
    return needle.startsWith(n) || n.startsWith(needle);
  };
  if (typeof near === "number" && Number.isFinite(near) && near >= 0) {
    const at = Math.floor(near);
    for (let d = 0; d <= 3; d += 1) {
      for (const i of d === 0 ? [at] : [at - d, at + d]) {
        if (i >= 0 && i < norm.length && hit(i))
          return i;
      }
    }
  }
  for (let i = 0; i < norm.length; i += 1)
    if (hit(i))
      return i;
  return null;
}
function bestTextMatch(candidates, clicked) {
  const needle = normalizeNoteMatchText(clicked);
  if (!needle)
    return null;
  const norm = (Array.isArray(candidates) ? candidates : []).map((s) => normalizeNoteMatchText(s));
  let best = null;
  let bestScore = -1;
  for (let i = 0; i < norm.length; i += 1) {
    const n = norm[i];
    if (!n)
      continue;
    let score = 0;
    if (n === needle)
      score = 1e3;
    else if (n.startsWith(needle) || needle.startsWith(n))
      score = 500 + Math.min(n.length, needle.length);
    else {
      let k = 0;
      while (k < n.length && k < needle.length && n[k] === needle[k])
        k += 1;
      if (k >= 2)
        score = k;
      const a = Array.from(needle).filter((c) => !/\s/.test(c));
      const b = Array.from(n).filter((c) => !/\s/.test(c));
      const pool = /* @__PURE__ */ new Map();
      for (const c of b)
        pool.set(c, (pool.get(c) || 0) + 1);
      let same = 0;
      for (const c of a) {
        const left = pool.get(c) || 0;
        if (left > 0) {
          same += 1;
          pool.set(c, left - 1);
        }
      }
      const ratio = a.length ? same / a.length : 0;
      if (ratio >= 0.5)
        score = Math.max(score, Math.floor(ratio * 100));
    }
    if (score > 0 && score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}
function toExportRows(tasks, map) {
  const walk = (list) => (Array.isArray(list) ? list : []).map((t) => ({
    ...map(t),
    children: walk(Array.isArray(t.children) ? t.children : [])
  }));
  return walk(tasks);
}
function exportHeadingLink(link, title) {
  const raw = String(link || "").trim();
  if (!raw)
    return "";
  const inner = raw.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].trim();
  if (!inner)
    return "";
  const targetName = inner.includes("#") ? inner.slice(inner.indexOf("#") + 1).replace(/^\^/, "").trim() : "";
  const display = String(title || "").trim();
  if (display && targetName && display === targetName)
    return "[[" + inner + "]]";
  return "[[" + inner + "|" + display + "]]";
}
function exportHeadingText(title) {
  return String(title || "").replace(/[\r\n]+/g, " ").replace(/^\s*#+\s*/, "").replace(/%%[\s\S]*?%%/g, "").trim();
}
function serializeExportNote(root, eol = "\n") {
  const safeTitle = exportHeadingText(root.title) || "导出项目";
  const lines = [];
  const drawTask = (t, indent) => {
    const link = String(t.link || "").trim();
    lines.push(indent + "- " + (link || exportHeadingText(t.text) || "（任务）"));
    for (const n of Array.isArray(t.notes) ? t.notes : []) {
      const note = String(n || "").replace(/[\r\n]+/g, " ").trim();
      if (note)
        lines.push(indent + "	> " + note);
    }
    for (const c of Array.isArray(t.children) ? t.children : [])
      drawTask(c, indent + "	");
  };
  const headingLink = exportHeadingLink(root.link, safeTitle);
  const hashes = "#".repeat(Math.max(1, Math.min(3, root.level)));
  lines.push(hashes + " " + (headingLink || safeTitle));
  if (!root.byTitle) {
    for (const t of root.tasks || [])
      drawTask(t, "");
  }
  const drawChildren = (kids, level, indent) => {
    for (const c of kids || []) {
      const title = exportHeadingText(c.title) || "（子项目）";
      const link = exportHeadingLink(c.link, title);
      const lv = c.level || level;
      if (lv <= 3) {
        if (lines.length && lines[lines.length - 1] !== "")
          lines.push("");
        lines.push("#".repeat(lv) + " " + (link || title));
        if (!c.byTitle) {
          for (const t of c.tasks || [])
            drawTask(t, indent);
        }
        drawChildren(c.children || [], lv + 1, indent);
      } else {
        lines.push(indent + "- " + (link || title));
        if (!c.byTitle) {
          for (const t of c.tasks || [])
            drawTask(t, indent + "	");
        }
        drawChildren(c.children || [], lv + 1, indent + "	");
      }
    }
  };
  drawChildren(root.children || [], Math.max(2, root.level + 1), "");
  while (lines.length && lines[lines.length - 1] === "")
    lines.pop();
  return lines.join(eol) + eol;
}
function isWholeTaskList(text, start, end) {
  var _a;
  const lines = String(text != null ? text : "").split(/\r?\n/);
  let sawTask = false;
  for (let i = Math.max(0, Math.floor(start)); i < Math.min(lines.length, Math.floor(end)); i += 1) {
    const l = lines[i];
    if (!l || !l.trim())
      continue;
    if (/^\s*[-*+]\s+\[[ xX\/\-?>!]\]/.test(l)) {
      sawTask = true;
      continue;
    }
    if (/^\s*(?:>\s?)/.test(l))
      continue;
    const lead = ((_a = /^(\s*)/.exec(l)) == null ? void 0 : _a[1]) || "";
    if (lead.length >= 2 || lead.indexOf("	") >= 0)
      continue;
    return false;
  }
  return sawTask;
}

// model.ts
var DEFAULT_BAR_DONE = "#6BBDB3";
var DEFAULT_BAR_TODO = "#FD77F2";
var DEFAULT_FONT_SIZE = 14;
function getFontSize(s) {
  const n = s.fontSize;
  return typeof n === "number" && Number.isFinite(n) ? Math.max(12, Math.min(24, Math.round(n))) : DEFAULT_FONT_SIZE;
}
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
    hideCompleted: false,
    fabPos: null,
    expandHeadings: false,
    pinned: [],
    headingBefore: null,
    archived: [],
    deleted: [],
    deletedRetentionDays: 30,
    syncNote: "Task List Projector设置同步",
    syncNotePath: "",
    syncAt: 0,
    syncEnabled: true,
    syncMinutes: 30,
    exclusiveExpand: false,
    noAggregateChildren: false,
    deleteChildrenOnLinkRemove: false,
    hideDeleted: true,
    deletedAuto: {},
    refLinks: [],
    barColorDone: DEFAULT_BAR_DONE,
    barColorTodo: DEFAULT_BAR_TODO,
    fontSize: DEFAULT_FONT_SIZE,
    linkNoteTask: false,
    noteHintRead: false,
    noteHoverPreview: false,
    toolbarIconOnly: false
  };
}
function getLinkNoteTask(s) {
  return s.linkNoteTask === true;
}
function getNoteHoverPreview(s) {
  return s.noteHoverPreview === true;
}
function getToolbarIconOnly(s) {
  return s.toolbarIconOnly === true;
}
function getNoteHintRead(s) {
  return s.noteHintRead === true;
}
function parseBarRgb(raw) {
  const s = String(raw == null ? "" : raw).trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(s);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4)
      h = h.split("").map((c) => c + c).join("");
    if (h.length >= 6) {
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})/i.exec(s);
  if (rgb) {
    const v = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    if (v.every((n) => n >= 0 && n <= 255))
      return v;
  }
  return null;
}
function normalizeBarColor(raw, fallback) {
  const v = parseBarRgb(raw);
  return v ? "#" + v.map((n) => n.toString(16).padStart(2, "0")).join("").toUpperCase() : fallback;
}
function getBarColorDone(s) {
  return normalizeBarColor(s.barColorDone, DEFAULT_BAR_DONE);
}
function getBarColorTodo(s) {
  return normalizeBarColor(s.barColorTodo, DEFAULT_BAR_TODO);
}
function barTones(hex) {
  const rgb = parseBarRgb(hex) || parseBarRgb(DEFAULT_BAR_DONE) || [107, 189, 179];
  const toHex = (v) => "#" + v.map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0")).join("").toUpperCase();
  return {
    base: toHex(rgb),
    light: toHex(rgb.map((c) => c * 0.58 + 255 * 0.42)),
    dark: toHex(rgb.map((c) => c * 0.8))
  };
}
function getEmptyTaskMode(s) {
  return s.emptyTaskMode === "exclude" ? "exclude" : "include";
}
function getSortDoneLast(s) {
  return s.sortDoneLast === true;
}
function getHideCompleted(s) {
  return s.hideCompleted === true;
}
function getFabPos(s) {
  const p = s.fabPos;
  return p && Number.isFinite(p.left) && Number.isFinite(p.top) ? { left: p.left, top: p.top } : null;
}
function setFabPos(s, left, top) {
  if (Number.isFinite(left) && Number.isFinite(top))
    s.fabPos = { left: Math.round(left), top: Math.round(top) };
}
function getExpandHeadings(s) {
  return s.expandHeadings === true;
}
function getPinned(s) {
  return Array.isArray(s.pinned) ? s.pinned : [];
}
function getExclusiveExpand(s) {
  return s.exclusiveExpand === true;
}
function getNoAggregateChildren(s) {
  return s.noAggregateChildren === true;
}
function getDeleteChildrenOnLinkRemove(s) {
  return s.deleteChildrenOnLinkRemove === true;
}
function getHideDeleted(s) {
  return s.hideDeleted !== false;
}
function noteTargetOf(link) {
  const m = /\[\[([^\]]+)\]\]/.exec(String(link || ""));
  const inner = m ? m[1] : String(link || "");
  const noAlias = inner.split("|")[0];
  const noSub = noAlias.split("#")[0].trim();
  return stripMd(noSub);
}
function noteTargetsOf(link) {
  const out = /* @__PURE__ */ new Set();
  const re = /\[\[([^\]]+)\]\]/g;
  let m;
  const s = String(link || "");
  while ((m = re.exec(s)) !== null) {
    const t = noteTargetOf("[[" + m[1] + "]]");
    if (t)
      out.add(t);
  }
  return out;
}
function deletedAutoMap(s) {
  if (!s.deletedAuto || typeof s.deletedAuto !== "object")
    s.deletedAuto = {};
  return s.deletedAuto;
}
function rememberAutoDeletion(s, rootId, chain) {
  if (!rootId || !chain.length)
    return false;
  const key = chain.join("|");
  const map = deletedAutoMap(s);
  const list = map[rootId] || (map[rootId] = []);
  if (list.indexOf(key) >= 0)
    return false;
  list.push(key);
  return true;
}
function forgetAutoDeletion(s, rootId, chain) {
  if (!rootId || !chain.length)
    return false;
  const key = chain.join("|");
  const map = deletedAutoMap(s);
  const list = map[rootId];
  if (!list)
    return false;
  const at = list.indexOf(key);
  if (at < 0)
    return false;
  list.splice(at, 1);
  if (!list.length)
    delete map[rootId];
  return true;
}
function isAutoDeleted(s, rootId, chain) {
  const list = s.deletedAuto && s.deletedAuto[rootId];
  if (!list || !list.length)
    return false;
  return list.indexOf(chain.join("|")) >= 0;
}
function getRefLinks(s) {
  return Array.isArray(s.refLinks) ? s.refLinks : [];
}
function addRefLink(s, anchor, link, text) {
  if (!anchor || !String(link || "").trim())
    return null;
  if (!s.refLinks)
    s.refLinks = [];
  const ref = { id: makeId(), anchor, link: String(link).trim(), text: String(text || "") };
  s.refLinks.push(ref);
  return ref;
}
function removeRefLink(s, id) {
  if (!s.refLinks)
    return false;
  const before = s.refLinks.length;
  s.refLinks = s.refLinks.filter((r) => r.id !== id);
  return s.refLinks.length !== before;
}
function pruneRefLinks(s, alive) {
  if (!s.refLinks)
    return 0;
  const keep = s.refLinks.filter((r) => {
    const pid = String(r.anchor || "").split(":")[0];
    return alive(pid);
  });
  const dropped = s.refLinks.length - keep.length;
  s.refLinks = keep;
  return dropped;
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
  const rawFont = raw.fontSize;
  out.fontSize = typeof rawFont === "number" && Number.isFinite(rawFont) ? Math.max(12, Math.min(24, Math.round(rawFont))) : DEFAULT_FONT_SIZE;
  out.sortDoneLast = raw.sortDoneLast === true;
  out.hideCompleted = raw.hideCompleted === true;
  const rawFab = raw.fabPos;
  out.fabPos = rawFab && typeof rawFab === "object" && Number.isFinite(rawFab.left) && Number.isFinite(rawFab.top) ? { left: rawFab.left, top: rawFab.top } : null;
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
  const en = raw.syncEnabled;
  out.syncEnabled = typeof en === "boolean" ? en : true;
  const mins = raw.syncMinutes;
  out.syncMinutes = typeof mins === "number" && Number.isFinite(mins) && mins >= 1 ? Math.floor(mins) : 30;
  const exclusive = raw.exclusiveExpand;
  out.exclusiveExpand = exclusive === true;
  const noAgg = raw.noAggregateChildren;
  out.noAggregateChildren = noAgg === true;
  const delOnRemove = raw.deleteChildrenOnLinkRemove;
  out.deleteChildrenOnLinkRemove = delOnRemove === true;
  const hideDel = raw.hideDeleted;
  out.hideDeleted = hideDel !== false;
  const rawDeletedAuto = raw.deletedAuto;
  if (rawDeletedAuto && typeof rawDeletedAuto === "object") {
    for (const [key, value] of Object.entries(rawDeletedAuto)) {
      if (Array.isArray(value)) {
        out.deletedAuto[key] = value.filter((v) => typeof v === "string" && v.trim());
      }
    }
  }
  const rawRefLinks = raw.refLinks;
  if (Array.isArray(rawRefLinks)) {
    for (const v of rawRefLinks) {
      if (!v || typeof v !== "object")
        continue;
      const o = v;
      if (!o.anchor || !o.link)
        continue;
      out.refLinks.push({
        id: typeof o.id === "string" && o.id ? o.id : makeId(),
        anchor: String(o.anchor),
        link: String(o.link),
        text: typeof o.text === "string" ? o.text : ""
      });
    }
  }
  out.barColorDone = normalizeBarColor(raw.barColorDone, DEFAULT_BAR_DONE);
  out.barColorTodo = normalizeBarColor(raw.barColorTodo, DEFAULT_BAR_TODO);
  const rawPinned = raw.pinned;
  if (Array.isArray(rawPinned)) {
    const seen = /* @__PURE__ */ new Set();
    for (const v of rawPinned) {
      if (!v || typeof v !== "object")
        continue;
      const o = v;
      const pid = typeof o.projectId === "string" ? o.projectId : "";
      const kind = o.kind === "project" ? "project" : "task";
      const rawLine = typeof o.line === "number" && Number.isFinite(o.line) ? Math.floor(o.line) : -1;
      const line2 = kind === "project" ? -1 : rawLine;
      if (!pid || kind === "task" && line2 < 0)
        continue;
      const id = typeof o.id === "string" && o.id && !seen.has(o.id) ? o.id : makeId();
      seen.add(id);
      const ref = { id, projectId: pid, line: line2, text: typeof o.text === "string" ? o.text : "" };
      if (kind === "project")
        ref.kind = kind;
      if (kind === "task") {
        const anchor = typeof o.anchor === "string" ? o.anchor : "";
        if (anchor)
          ref.anchor = anchor;
      }
      out.pinned.push(ref);
    }
  }
  const linkNote = raw.linkNoteTask;
  out.linkNoteTask = linkNote === true;
  out.noteHintRead = raw.noteHintRead === true;
  out.noteHoverPreview = raw.noteHoverPreview === true;
  out.toolbarIconOnly = raw.toolbarIconOnly === true;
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
  settings.pinned.push({ id: makeId(), projectId, line: line2, text: String(text || ""), anchor: String(text || "") });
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
  return getPinned(settings).some((p) => p.kind !== "project" && p.projectId === projectId && p.line === line2);
}
function pinProject(settings, projectId, text) {
  if (!projectId)
    return false;
  if (!settings.pinned)
    settings.pinned = [];
  if (settings.pinned.some((p) => p.kind === "project" && p.projectId === projectId))
    return false;
  settings.pinned.push({ id: makeId(), projectId, line: -1, text: String(text || ""), kind: "project" });
  return true;
}
function unpinProject(settings, projectId) {
  if (!settings.pinned)
    return false;
  const before = settings.pinned.length;
  settings.pinned = settings.pinned.filter((p) => !(p.kind === "project" && p.projectId === projectId));
  return settings.pinned.length !== before;
}
function relocatePinned(settings, exists, taskLines) {
  let fixed = 0;
  for (const p of getPinned(settings)) {
    if (p.kind === "project" || !p.anchor)
      continue;
    if (exists(p.projectId, p.line))
      continue;
    const candidates = taskLines(p.projectId);
    const want = p.anchor.trim();
    const hit = candidates.find((c) => c.text.trim() === want) || candidates.find((c) => c.text.trim() === want.replace(/^[-*+]\s+\[[ xX\/?>!-]\]\s*/, "").trim());
    if (!hit)
      continue;
    p.line = hit.line;
    p.text = hit.text;
    fixed += 1;
  }
  return fixed;
}
function unpinById(settings, id) {
  if (!settings.pinned)
    return false;
  const before = settings.pinned.length;
  settings.pinned = settings.pinned.filter((p) => p.id !== id);
  return settings.pinned.length !== before;
}
function isProjectPinned(settings, projectId) {
  return getPinned(settings).some((p) => p.kind === "project" && p.projectId === projectId);
}
function reorderPinned(settings, fromId, toId) {
  if (!fromId || fromId === toId)
    return false;
  const list = getPinned(settings);
  const from = list.findIndex((p) => p.id === fromId);
  const to = list.findIndex((p) => p.id === toId);
  if (from < 0 || to < 0)
    return false;
  const [moved] = list.splice(from, 1);
  list.splice(to, 0, moved);
  settings.pinned = list;
  return true;
}
function setAutoChildren(item, children) {
  const manual = item.children.filter((c) => !c.auto);
  item.children = children.concat(manual);
  item.collapsed = false;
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
function migrateNoteChildren(settings) {
  const re = /\[\[([^\]]+)\]\]/g;
  let changed = 0;
  for (const top of settings.projects) {
    const links = [];
    let m;
    while ((m = re.exec(String(top.link || ""))) !== null) {
      const inner = m[1].split("|")[0].trim();
      if (inner)
        links.push("[[" + inner + "]]");
    }
    if (!links.length)
      continue;
    for (const link of links) {
      const target = link.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].split("#")[0].trim().replace(/\.md$/i, "");
      const exists = (top.children || []).some((c) => {
        if (!c.auto || !c.link)
          return false;
        const t = c.link.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].split("#")[0].trim().replace(/\.md$/i, "");
        return t === target;
      });
      if (exists)
        continue;
      top.children.push(newProject("", link, true));
      changed += 1;
    }
  }
  return changed;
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
    pinId: p.id,
    link: "",
    indent: 0,
    text: p.text || "",
    at: p.line,
    isProject: p.kind === "project"
  }));
  const days = typeof settings.deletedRetentionDays === "number" ? settings.deletedRetentionDays : 30;
  const out = [
    "# Task List Projector 设置同步",
    "",
    "> 本笔记由插件自动写入，仅作备份：手动改这里不会写回 data.json。笔记/子项目改名由插件监听 Obsidian rename 事件自动维护关联；`<!-- tlp:id=... -->` 是匹配用的身份标记，请勿删除。",
    "",
    "## 置顶项目"
  ];
  if (!pinned.length)
    out.push("（无）");
  for (const p of pinned) {
    out.push("- 原项目 `" + p.id + "` · " + (p.isProject ? "子项目" : "行 " + (p.at + 1)) + " · " + (p.text || "（任务文本缺失）") + " <!-- tlp:id=" + (p.pinId || p.id) + " -->");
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
  out.push("- 非展即收：" + (settings.exclusiveExpand ? "开" : "关"));
  out.push("- 父级不汇总全部子任务：" + (settings.noAggregateChildren ? "开" : "关"));
  out.push("- 删除关联笔记双链后对应子项目删除：" + (settings.deleteChildrenOnLinkRemove ? "开" : "关"));
  out.push("- 已删除任务不再显示：" + (settings.hideDeleted !== false ? "开" : "关"));
  out.push("- 自动排序：未完成优先：" + (settings.sortDoneLast ? "开" : "关") + (settings.hideCompleted ? "（被隐藏已完成任务停用）" : ""));
  out.push("- 隐藏已完成任务：" + (settings.hideCompleted ? "开" : "关"));
  out.push("- 看板字体大小：" + (typeof settings.fontSize === "number" ? settings.fontSize : 14) + "px");
  out.push("- 已完成颜色：" + getBarColorDone(settings));
  out.push("- 未完成颜色：" + getBarColorTodo(settings));
  out.push("");
  return out.join("\n");
}

// main.ts
var VIEW_TYPE = "tasklist-projector-view";
var CACHE_MS = 3e4;
function docBody() {
  return globalThis.document.body;
}
function byData(root, selector, key, value) {
  const list = Array.from(root.querySelectorAll(selector));
  return list.find((el) => el.dataset[key] === String(value)) || null;
}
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
var MANUAL_EMPTY = /* @__PURE__ */ new Map();
function rememberManualEmpty(path, line2) {
  let set = MANUAL_EMPTY.get(path);
  if (!set) {
    set = /* @__PURE__ */ new Set();
    MANUAL_EMPTY.set(path, set);
  }
  set.add(line2);
}
function hasRealChildren(item) {
  const ownTargets = noteTargetsOf(item.link);
  return (item.children || []).some((c) => {
    if (!c.auto)
      return true;
    const sub = parseLink(c.link);
    if (!(sub && sub.path && !sub.heading && !sub.block))
      return true;
    return !ownTargets.has(noteTargetOf(c.link));
  });
}
function parseSearchQuery(query) {
  const raw = String(query || "");
  const excludes = [];
  const collect = (words) => {
    const and = [];
    for (const w of words) {
      if (w.startsWith("-") && w.length > 1)
        excludes.push(w.slice(1).toLowerCase());
      else if (w)
        and.push(w.toLowerCase());
    }
    return and;
  };
  const groups = [];
  for (const part of raw.split(/\s+OR\s+/)) {
    const g = collect(part.trim().split(/\s+/));
    if (g.length || !groups.length && part.trim().startsWith("-"))
      groups.push(g);
  }
  if (!groups.length && !excludes.length)
    return null;
  return { groups, excludes };
}
function matchSearchQuery(hayLower, parsed) {
  for (const ex of parsed.excludes) {
    if (hayLower.includes(ex))
      return false;
  }
  if (!parsed.groups.length)
    return true;
  return parsed.groups.some((g) => g.every((w) => hayLower.includes(w)));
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
    const manual = MANUAL_EMPTY.get(file.path);
    if (manual) {
      const bareTask = /^\s*[-*+]\s+\[[ xX\/\-?>!]\]\s*$/;
      for (const ln of Array.from(manual)) {
        if (ln < 0 || ln >= lines.length || !bareTask.test(lines[ln]))
          manual.delete(ln);
      }
      if (!manual.size)
        MANUAL_EMPTY.delete(file.path);
    }
    const isManualEmpty = (ln) => !!(manual && manual.has(ln));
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
        if (mode === "exclude" && !t.text.trim() && !isManualEmpty(t.line)) {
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
  constructor(app, onPick, plain = false, boardSearch) {
    super(app);
    this.onPick = onPick;
    this.plain = plain;
    this.boardSearch = boardSearch;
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
      text: "输入 [[笔记名、完整 [[笔记#标题]] / [[笔记#^块ID]]，或直接输入关键词（同时搜索看板项目/任务）。"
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
  findNote(name) {
    const want = name.toLowerCase();
    const all = this.app.vault.getMarkdownFiles();
    return all.find((f) => f.basename === name) || all.find((f) => f.basename.toLowerCase() === want) || all.find((f) => f.path.toLowerCase() === want || f.path.toLowerCase() === want + ".md") || all.find((f) => f.path.toLowerCase().endsWith("/" + want + ".md")) || null;
  }
  async search() {
    if (!this.listEl)
      return;
    this.listEl.empty();
    if (this.detailEl)
      this.detailEl.empty();
    const raw = this.query.trim();
    const full = /^\[\[([^\[\]#|]+)(?:#([^\[\]#|]+))?\]\]?$/.exec(raw);
    if (full) {
      const name = full[1].trim();
      const target = full[2] ? full[2].trim() : "";
      const file = this.findNote(name);
      if (!file) {
        this.listEl.createDiv({ cls: "tlb-hint", text: "未找到笔记「" + name + "」，以下是名称相近的笔记：" });
        const q2 = name.toLowerCase();
        const near = this.app.vault.getMarkdownFiles().filter((f) => f.basename.toLowerCase().includes(q2) || f.path.toLowerCase().includes(q2)).slice(0, 40);
        if (!near.length) {
          this.listEl.createDiv({ cls: "tlb-hint", text: "没有匹配的笔记。" });
          return;
        }
        for (const f of near) {
          const b = this.listEl.createEl("button", { cls: "tlb-picker-item", text: f.basename });
          b.title = f.path;
          b.onclick = () => void this.showDetail(f);
        }
        return;
      }
      this.listEl.createDiv({ cls: "tlb-hint", text: "已定位笔记：" + file.path });
      await this.showDetail(file, target);
      return;
    }
    const q = raw.replace(/^\[\[/, "").replace(/\]\]$/, "").toLowerCase();
    const all = this.app.vault.getMarkdownFiles();
    const hits = (q ? all.filter((f) => f.basename.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)) : all).slice(0, 40);
    if (!hits.length) {
      this.listEl.createDiv({ cls: "tlb-hint", text: "没有匹配的笔记。" });
    } else {
      const head = this.listEl.createDiv({ cls: "tlb-hint", text: "库内笔记" });
      head.style.marginTop = "0";
      for (const f of hits) {
        const b = this.listEl.createEl("button", { cls: "tlb-picker-item", text: f.basename });
        b.title = f.path;
        b.onclick = () => void this.showDetail(f);
      }
    }
    if (this.boardSearch && q) {
      let board = [];
      try {
        board = await this.boardSearch(raw);
      } catch (_e) {
        board = [];
      }
      if (board.length) {
        this.listEl.createDiv({ cls: "tlb-hint", text: "看板项目/任务（点击挂为跳转链接）" });
        for (const h of board) {
          const b = this.listEl.createEl("button", { cls: "tlb-picker-item", text: (h.link.indexOf("line=") >= 0 ? "☑ " : "◈ ") + h.label });
          b.title = h.detail;
          b.onclick = () => {
            this.onPick(h.link, null, h.text);
            this.close();
          };
        }
      }
    }
  }
  async showDetail(file, wantTarget = "") {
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
    if (wantTarget) {
      let text2 = "";
      try {
        text2 = await this.app.vault.cachedRead(file);
      } catch (_e) {
      }
      const heads2 = [];
      const blocks2 = [];
      for (const l of text2.split(/\r?\n/)) {
        const hm = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(l);
        if (hm) {
          const hname = headingName(hm[1]);
          if (hname && heads2.indexOf(hname) < 0)
            heads2.push(hname);
        }
        const bm = /\s\^([A-Za-z0-9_-]+)\s*$/.exec(l);
        if (bm && blocks2.indexOf(bm[1]) < 0)
          blocks2.push(bm[1]);
      }
      const isBlock = wantTarget.charAt(0) === "^";
      const blockId = isBlock ? wantTarget.slice(1) : "";
      const valid = isBlock ? blocks2.indexOf(blockId) >= 0 : heads2.indexOf(wantTarget) >= 0;
      const box = this.detailEl;
      const direct = box.createEl("button", {
        cls: "tlb-picker-item tlb-picker-direct",
        text: valid ? "添加 [[" + file.basename + "#" + wantTarget + "]]" : "未找到该" + (isBlock ? "块 ID" : "标题") + "：" + wantTarget
      });
      if (valid) {
        direct.title = "添加为关联行";
        direct.onclick = () => {
          this.onPick("[[" + file.basename + "#" + wantTarget + "]]", file);
          this.close();
        };
      } else {
        direct.disabled = true;
        direct.title = "在 " + file.basename + " 中没有这个" + (isBlock ? "块 ID" : "标题") + "，可从下方列表另选。";
      }
    }
    add("整篇笔记", this.plain ? file.basename : "[[" + file.basename + "]]", file);
    if (this.plain)
      return;
    if (wantTarget)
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
var ExportTargetModal = class extends import_obsidian.Modal {
  constructor(app, titleText, onPick) {
    super(app);
    this.titleText = titleText;
    this.onPick = onPick;
    this.query = "";
    this.listEl = null;
    this.input = null;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: this.titleText });
    contentEl.createDiv({
      cls: "tlb-hint",
      text: "输入关键词匹配现有笔记，或直接输入新笔记名（可含 子文件夹/名称）新建。回车选中第一项。"
    });
    const row = contentEl.createDiv({ cls: "tlb-form-row" });
    this.input = row.createEl("input", { type: "text", placeholder: "笔记名或关键词" });
    this.input.oninput = () => {
      this.query = this.input ? this.input.value : "";
      this.search();
    };
    this.input.onkeydown = (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        const first = this.listEl ? this.listEl.querySelector("button.tlb-picker-item") : null;
        if (first)
          first.click();
      }
    };
    this.listEl = contentEl.createDiv({ cls: "tlb-picker-list" });
    this.search();
  }
  search() {
    if (!this.listEl)
      return;
    this.listEl.empty();
    const raw = this.query.trim().replace(/^\[\[/, "").replace(/\]\]$/, "");
    const exact = raw ? this.app.vault.getMarkdownFiles().find((f) => f.basename === raw || f.path === raw || f.path === raw + ".md") : null;
    if (exact) {
      const b = this.listEl.createEl("button", { cls: "tlb-picker-item", text: "追加到「" + exact.basename + "」" });
      b.title = exact.path;
      b.onclick = () => {
        this.onPick(exact, exact.basename);
        this.close();
      };
    } else if (raw) {
      const b = this.listEl.createEl("button", { cls: "tlb-picker-item", text: "＋ 新建笔记「" + raw + "」" });
      b.onclick = () => {
        this.onPick(null, raw);
        this.close();
      };
    }
    const q = raw.toLowerCase();
    const all = this.app.vault.getMarkdownFiles();
    const hits = (q ? all.filter((f) => f.basename.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)) : all).slice(0, 30);
    for (const f of hits) {
      if (exact && f.path === exact.path)
        continue;
      const b = this.listEl.createEl("button", { cls: "tlb-picker-item", text: f.basename });
      b.title = f.path;
      b.onclick = () => {
        this.onPick(f, f.basename);
        this.close();
      };
    }
    if (!exact && !raw && !hits.length) {
      this.listEl.createDiv({ cls: "tlb-hint", text: "输入笔记名或关键词。" });
    }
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
function trimTrailingEmptyNotes(lines) {
  var _a;
  const out = (Array.isArray(lines) ? lines : []).slice();
  while (out.length && String((_a = out[out.length - 1]) != null ? _a : "").trim() === "")
    out.pop();
  return out;
}
var TaskNoteModal = class extends import_obsidian.Modal {
  constructor(app, plugin, heading, lines, onSave, startInEdit = false) {
    super(app);
    this.plugin = plugin;
    this.heading = heading;
    this.lines = lines;
    this.onSave = onSave;
    this.startInEdit = startInEdit;
    this.editing = false;
    this.lastSaved = null;
    this.area = null;
    this.lines = trimTrailingEmptyNotes(Array.isArray(lines) ? lines : []);
    this.editing = this.startInEdit || !this.lines.some((l) => String(l != null ? l : "").trim() !== "");
    this.lastSaved = this.editing ? "" : this.lines.join("\n");
    this.hintExpanded = !getNoteHintRead(this.plugin.settings);
  }
  onOpen() {
    this.render();
  }
  render() {
    const el = this.contentEl;
    el.empty();
    el.addClass("tlb-note-modal");
    el.createEl("h2", { text: this.heading || "任务备注" });
    const hintWrap = el.createDiv({ cls: "tlb-hint-toggle" });
    const head = hintWrap.createDiv({ cls: "tlb-hint-head" });
    const arrow = head.createSpan({ cls: "tlb-hint-arrow", text: this.hintExpanded ? "▾" : "▸" });
    head.createSpan({ cls: "tlb-hint-title", text: "操作说明" });
    const hintBody = hintWrap.createDiv({ cls: "tlb-hint-body" });
    const hint = hintBody.createDiv({ cls: "tlb-hint", text: "双击备注或点「编辑」进入编辑；编辑时自动保存，Esc / Ctrl+Enter 保存并关闭。" });
    if (!this.hintExpanded)
      hintBody.style.display = "none";
    head.onclick = () => {
      const show = hintBody.style.display === "none";
      hintBody.style.display = show ? "" : "none";
      arrow.textContent = show ? "▾" : "▸";
      if (!show && !getNoteHintRead(this.plugin.settings)) {
        this.plugin.settings.noteHintRead = true;
        void this.plugin.save();
      }
    };
    if (!this.editing) {
      const box = el.createDiv({ cls: "tlb-note-box" });
      if (!this.lines.length) {
        box.createDiv({ cls: "tlb-hint", text: "（还没有备注，点「编辑」添加）" });
      } else {
        for (const line2 of this.lines)
          box.createDiv({ cls: "tlb-note-line", text: line2 });
      }
      box.ondblclick = () => this.beginEdit();
      const bar2 = el.createDiv({ cls: "tlb-modal-btns" });
      const edit = bar2.createEl("button", { text: "编辑" });
      edit.onclick = () => this.beginEdit();
      const close = bar2.createEl("button", { text: "关闭" });
      close.onclick = () => this.close();
      return;
    }
    const area = el.createEl("textarea", { cls: "tlb-note-area" });
    area.value = this.lines.join("\n");
    area.rows = Math.max(4, Math.min(20, this.lines.length + 2));
    this.area = area;
    const state = el.createDiv({ cls: "tlb-hint", text: "编辑中…（自动保存）" });
    area.oninput = () => {
      this.lines = trimTrailingEmptyNotes(String(area.value || "").split(/\r?\n/));
      state.textContent = "已修改，自动保存中…";
      void this.save(true).then(() => {
        state.textContent = "已自动保存";
      });
    };
    area.onkeydown = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        void this.saveAndClose();
      } else if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        void this.saveAndClose();
      }
    };
    const bar = el.createDiv({ cls: "tlb-modal-btns" });
    const done = bar.createEl("button", { text: "完成" });
    done.onclick = () => void this.saveAndClose();
    area.focus();
  }
  beginEdit() {
    this.editing = true;
    this.render();
  }
  async save(silent) {
    const snapshot = this.lines.join("\n");
    if (this.lastSaved === snapshot)
      return;
    try {
      await this.onSave(this.lines.slice());
      this.lastSaved = snapshot;
    } catch (_e) {
      if (!silent)
        new import_obsidian.Notice("备注保存失败");
    }
  }
  async saveAndClose() {
    if (this.area) {
      this.lines = trimTrailingEmptyNotes(String(this.area.value || "").split(/\r?\n/));
    }
    const snapshot = this.lines.join("\n");
    if (snapshot === this.lastSaved && snapshot !== "") {
      this.close();
      return;
    }
    try {
      await this.onSave(this.lines.slice());
    } catch (_e) {
      new import_obsidian.Notice("备注保存失败");
    }
    this.lastSaved = snapshot;
    this.close();
  }
  onClose() {
    this.contentEl.empty();
  }
};
function applyBarColors(root, settings) {
  const done = getBarColorDone(settings);
  const todo = getBarColorTodo(settings);
  const d = barTones(done);
  const t = barTones(todo);
  root.style.setProperty("--tlb-done", done);
  root.style.setProperty("--tlb-todo", todo);
  root.style.setProperty("--tlb-done-lt", d.light);
  root.style.setProperty("--tlb-done-dk", d.dark);
  root.style.setProperty("--tlb-todo-lt", t.light);
  root.style.setProperty("--tlb-todo-dk", t.dark);
}
var BoardView = class extends import_obsidian.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.previews = /* @__PURE__ */ new Map();
    this.stats = /* @__PURE__ */ new Map();
    this.expanded = /* @__PURE__ */ new Set();
    this.searchText = "";
    this.searchPage = 0;
    this.searchHits = [];
    this.pendingEdit = null;
    this.revealLine = null;
    this.revealTimer = null;
    this.notePop = null;
    this.notePopTimer = null;
    this.noteCtrlHeld = false;
    this.noteHoverRef = null;
    this.notePopTask = null;
    this.notePopHovered = false;
    this.noteRows = /* @__PURE__ */ new WeakMap();
    this.notePopAnchor = null;
    this.lastBoardCopy = null;
    this.lastFocus = null;
    this.navPushHold = false;
  }
  onClose() {
    this.hideNotePopover();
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
    this.registerDomEvent(window, "keydown", (e) => {
      if (!e.ctrlKey && !e.metaKey)
        return;
      if (this.noteCtrlHeld)
        return;
      this.noteCtrlHeld = true;
      const h = this.noteHoverRef;
      if (h && !h.line.isConnected) {
        this.noteHoverRef = null;
        return;
      }
      if (h && this.notePopTask !== h.task)
        this.showNotePopover(h.line, h.pv, h.task);
    });
    this.registerDomEvent(window, "keyup", (e) => {
      if (e.ctrlKey || e.metaKey)
        return;
      this.noteCtrlHeld = false;
      if (this.notePop && !this.notePopHovered)
        this.scheduleHideNotePopover();
    });
    this.registerDomEvent(window, "blur", () => {
      this.noteCtrlHeld = false;
      this.hideNotePopover();
    });
    this.registerDomEvent(window, "pointerover", (e) => this.onNotePointer(e, "over"));
    this.registerDomEvent(window, "pointermove", (e) => this.onNotePointer(e, "move"));
    this.registerDomEvent(window, "pointerdown", (e) => this.onNotePointer(e, "down"));
    this.registerDomEvent(window, "pointerout", (e) => this.onNotePointer(e, "out"));
    this.registerDomEvent(window, "scroll", () => this.positionNotePopover(), true);
    this.registerDomEvent(window, "resize", () => this.positionNotePopover());
    await this.render();
  }
  noteRowFrom(e) {
    const target = e.target;
    if (!target || typeof target.closest !== "function")
      return null;
    const row = target.closest("[data-tlb-note-row]");
    if (!row)
      return null;
    const ref = this.noteRows.get(row);
    return ref ? { line: row, pv: ref.pv, task: ref.task } : null;
  }
  onNotePointer(e, kind) {
    const row = this.noteRowFrom(e);
    if (kind === "out") {
      if (!row)
        return;
      const rt = e.relatedTarget;
      if (rt && row.line.contains(rt))
        return;
      if (this.noteHoverRef && this.noteHoverRef.line === row.line)
        this.noteHoverRef = null;
      if (this.notePop && rt && this.notePop.contains(rt)) {
        this.cancelHideNotePopover();
        return;
      }
      if (this.notePopHovered)
        return;
      this.scheduleHideNotePopover();
      return;
    }
    if (!row)
      return;
    this.noteHoverRef = row;
    if (!(e.ctrlKey || e.metaKey || this.noteCtrlHeld))
      return;
    if (this.notePop && this.notePopTask === row.task) {
      this.cancelHideNotePopover();
      return;
    }
    this.showNotePopover(row.line, row.pv, row.task);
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
    var _a;
    if (String(link).indexOf("obsidian://tlp-jump?") === 0) {
      try {
        const u = new URL(String(link));
        const pid = u.searchParams.get("project") || "";
        const lineN = Number((_a = u.searchParams.get("line")) != null ? _a : "-1");
        await this.focusFromLink(pid, Number.isFinite(lineN) ? lineN : -1, u.searchParams.get("name") || "");
      } catch (_e) {
        new import_obsidian.Notice("看板跳转链接无法解析：" + link);
      }
      return;
    }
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
    this.hideNotePopover();
    this.noteHoverRef = null;
    el.empty();
    el.addClass("tlb-view");
    applyBarColors(el, this.plugin.settings);
    el.style.setProperty("--tlb-font-size", getFontSize(this.plugin.settings) + "px");
    const bar = el.createDiv({ cls: "tlb-toolbar" });
    const iconOnly = getToolbarIconOnly(this.plugin.settings);
    const mkBtn = (icon, label, extraCls = "") => {
      const b = bar.createEl("button", { cls: "tlb-btn" + (extraCls ? " " + extraCls : "") });
      if (iconOnly) {
        b.addClass("tlb-btn-icon");
        (0, import_obsidian.setIcon)(b, icon);
      } else
        b.textContent = label;
      return b;
    };
    const add = mkBtn("plus", "＋ 添加项目");
    add.title = "添加项目";
    add.onclick = () => this.editProject(null, null);
    const refresh = mkBtn("refresh-cw", "↻ 刷新");
    refresh.title = "重读笔记并按标题派生规则合并子项目（只增改、不复活已删除项），完成后全部折叠";
    refresh.onclick = async () => {
      clearDocCache();
      this.previews.clear();
      await this.plugin.rederiveHeadingTrees();
      for (const v of this.plugin.boardViews())
        v.collapseAll();
      await this.plugin.save();
      await this.render();
    };
    const settings = mkBtn("settings", "设置");
    settings.title = "打开插件设置";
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
    const totalLabel = bar.createEl("span", { cls: "tlb-count", text: "共 " + total + " 项" });
    totalLabel.title = "项目树中的项目/子项目总数（不是搜索结果数；搜索结果条显示在工具栏下方，删除关键词后即隐藏）";
    const fold = mkBtn("chevrons-down-up", "⇱ 折叠全部", "tlb-fold-btn");
    fold.title = "一键折叠全部项目和任务（可绑定快捷键：折叠/展开全部项目和任务）";
    fold.onclick = () => void this.plugin.toggleAllPanels();
    const linkBtn = mkBtn("link", "关联", "tlb-link-btn");
    const paintLinkBtn = () => {
      const on = getLinkNoteTask(this.plugin.settings);
      linkBtn.classList.toggle("tlb-link-on", on);
      linkBtn.classList.toggle("tlb-link-off", !on);
      if (iconOnly)
        (0, import_obsidian.setIcon)(linkBtn, on ? "link" : "link-off");
      linkBtn.title = on ? "任务笔记与任务项关联：已开启——分屏时点击笔记里的任务行，看板自动定位高亮。点击关闭" : "任务笔记与任务项关联：已关闭。点击开启";
    };
    paintLinkBtn();
    linkBtn.onclick = () => {
      this.plugin.settings.linkNoteTask = !getLinkNoteTask(this.plugin.settings);
      void this.plugin.save().then(paintLinkBtn);
    };
    const search = bar.createEl("input", { cls: "tlb-search", type: "search" });
    search.placeholder = "搜索项目 / 任务 / 备注（空格=并且，OR=或者，-排除）";
    search.title = "多关键词搜索（0.3.8，与 Ob 原生一致）：空格分隔=并且（如「会议 工作」）；大写 OR=或者（如「会议 OR 工作」）；-前缀=排除（如「会议 -工作」）。范围：项目名、关联笔记、任务文本与备注行；点结果定位跳转";
    search.value = this.searchText;
    const onSearchInput = () => {
      this.searchText = search.value || "";
      this.searchPage = 0;
      void this.runSearch(this.searchText);
    };
    search.oninput = onSearchInput;
    search.onsearch = onSearchInput;
    const clearBtn = bar.createEl("button", {
      cls: "tlb-op tlb-search-clear",
      text: "×",
      title: "清空搜索关键词并隐藏搜索结果"
    });
    clearBtn.onclick = () => {
      search.value = "";
      this.searchText = "";
      this.searchPage = 0;
      void this.runSearch("");
    };
    if (!this.searchText.trim())
      clearBtn.addClass("tlb-search-clear-off");
    const searchResults = el.createDiv({ cls: "tlb-search-results" });
    if (!this.searchText.trim())
      searchResults.addClass("tlb-search-hidden");
    const table = el.createEl("table", { cls: "tlb-table" });
    const thead = table.createEl("thead");
    const hr = thead.createEl("tr");
    hr.createEl("th", { cls: "tlb-c-num", text: "" });
    hr.createEl("th", { cls: "tlb-c-name", text: "项目" });
    hr.createEl("th", { cls: "tlb-c-count", text: "完成/总数" });
    hr.createEl("th", { cls: "tlb-c-bar", text: "进度" });
    const tbody = table.createEl("tbody");
    await this.collectStats();
    if (pruneRefLinks(this.plugin.settings, (pid) => !!findItem(this.plugin.settings, pid))) {
      await this.plugin.save();
    }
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
            if (item.collapsed)
              this.collapsePreviousExpand(item.id);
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
        const pinnedProject = isProjectPinned(this.plugin.settings, item.id);
        const pinProjectBtn = ops.createEl("button", {
          cls: "tlb-op",
          text: pinnedProject ? "★" : "☆",
          title: pinnedProject ? "从置顶汇总移除该子项目" : "把该子项目加入置顶汇总"
        });
        pinProjectBtn.onclick = async (e) => {
          e.stopPropagation();
          if (pinnedProject)
            unpinProject(this.plugin.settings, item.id);
          else
            pinProject(this.plugin.settings, item.id, displayName(item));
          await this.plugin.save();
          await this.render();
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
          this.plugin.rememberAutoDeletionFor(item);
          trashProject(this.plugin.settings, item.id, Date.now());
          await this.plugin.save();
          await this.render();
        };
        row.oncontextmenu = (e) => {
          e.preventDefault();
          e.stopPropagation();
          const menu = new import_obsidian.Menu(this.app);
          menu.addItem((mi) => mi.setTitle("存档该项目").setIcon("archive").onClick(() => void this.archiveProject(item.id)));
          menu.addItem((mi) => mi.setTitle("项目导出到笔记…").setIcon("file-output").onClick(() => void this.exportProject(item)));
          const isPinnedProject = isProjectPinned(this.plugin.settings, item.id);
          menu.addItem((mi) => mi.setTitle(isPinnedProject ? "取消置顶（移出汇总）" : "置顶该子项目到汇总").setIcon(isPinnedProject ? "x" : "pin").onClick(() => {
            if (isPinnedProject)
              unpinProject(this.plugin.settings, item.id);
            else
              pinProject(this.plugin.settings, item.id, displayName(item));
            void this.plugin.save().then(() => this.render());
          }));
          menu.addItem((mi) => mi.setTitle("折叠全部项目和任务").setIcon("chevrons-down-up").onClick(() => void this.plugin.toggleAllPanels()));
          const copyName = displayName(item) || "项目";
          this.addRefMenuItems(menu, item.id, { link: this.boardUri(item.id, -1, copyName), text: copyName }, "项目");
          menu.showAtMouseEvent(e);
        };
        const pv = await this.previewFor(item);
        const stat = this.stats.get(item.id) || countPreview(pv);
        const value = pct(stat.done, stat.total);
        const isOpen = this.expanded.has(item.id);
        const groupOnly = depth === 0 && !item.link && stat.total === 0;
        const countTd = row.createEl("td", {
          cls: groupOnly ? "tlb-c-count" : "tlb-c-count tlb-clickable",
          text: groupOnly ? "—" : stat.done + "/" + stat.total
        });
        const expandFromStats = (e) => {
          e.stopPropagation();
          if (hasRealChildren(item)) {
            if (item.collapsed) {
              this.collapsePreviousExpand(item.id);
              toggleCollapsed(this.plugin.settings, item.id);
              void this.plugin.save().then(() => this.render());
            } else {
              this.collapseSubtree(item);
              void this.plugin.save().then(() => this.render());
            }
          } else {
            this.toggleExpand(item.id);
          }
        };
        const statsTitle = item.children.length ? item.collapsed ? getNoAggregateChildren(this.plugin.settings) ? "点击展开下一级子项目" : "点击展开子项目与父级汇总清单" : getNoAggregateChildren(this.plugin.settings) ? "点击折叠收起子项目" : "点击折叠收起子项目与汇总清单" : "点击展开任务";
        if (!groupOnly) {
          countTd.title = statsTitle;
          countTd.onclick = expandFromStats;
        }
        const barTd = row.createEl("td", { cls: groupOnly ? "tlb-c-bar" : "tlb-c-bar tlb-clickable" });
        if (groupOnly) {
          barTd.createEl("span", { cls: "tlb-pct", text: "—" });
        } else {
          barTd.title = statsTitle;
          barTd.onclick = expandFromStats;
          const capsule = barTd.createDiv({ cls: "tlb-capsule" });
          const track = capsule.createDiv({ cls: "tlb-track" });
          track.createDiv({ cls: "tlb-seg tlb-done" }).style.width = value + "%";
          track.createDiv({ cls: "tlb-seg tlb-todo" }).style.width = 100 - value + "%";
          barTd.createEl("span", { cls: "tlb-pct", text: value + "%" });
        }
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
        if (!item.collapsed)
          this.drawRefRows(tbody, item.id, depth + 1);
        if (hasRealChildren(item)) {
          const revealForced = !!(this.revealLine && this.revealLine.id === item.id);
          const showMerged = getNoAggregateChildren(this.plugin.settings) ? isOpen && revealForced : !item.collapsed || isOpen || revealForced;
          if (showMerged) {
            const sources = await this.collectAggregateSources(item);
            this.drawPreview(tbody, item.id, pv, sources);
          }
        } else if (isOpen) {
          this.drawPreview(tbody, item.id, pv);
        }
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
    const host = this.containerEl;
    const staleFab = host.querySelector("button.tlb-fab");
    if (staleFab)
      staleFab.remove();
    const fab = host.createEl("button", {
      cls: "tlb-fab",
      title: "折叠圆：一键折叠全部项目和任务（全部折叠时再点则全部展开）。悬停横向展开，右侧圆＝返回看板顶部。按住可拖动调整位置（自动记忆）"
    });
    fab.createEl("span", { cls: "tlb-fab-node tlb-fab-fold", text: this.plugin.collapseFabText });
    fab.createEl("span", { cls: "tlb-fab-waist" });
    fab.createEl("span", { cls: "tlb-fab-node tlb-fab-top", text: "⤒", attr: { "aria-label": "返回顶部" } });
    if (!host.style.position || host.style.position === "static")
      host.style.position = "relative";
    fab.style.touchAction = "none";
    const applyFabPos = (left, top) => {
      const hw = host.clientWidth;
      const hh = host.clientHeight;
      const fw = fab.offsetWidth;
      const fh = fab.offsetHeight;
      let l = left;
      let t = top;
      if (hw > 0 && hh > 0 && fw > 0 && fh > 0) {
        l = Math.max(4, Math.min(l, hw - fw - 4));
        t = Math.max(4, Math.min(t, hh - fh - 4));
      }
      fab.style.left = l + "px";
      fab.style.top = t + "px";
      fab.style.right = "auto";
      fab.style.bottom = "auto";
      fabCurX = l;
      fabCurY = t;
    };
    const savedFab = getFabPos(this.plugin.settings);
    let fabCurX = 0;
    let fabCurY = 0;
    if (savedFab)
      applyFabPos(savedFab.left, savedFab.top);
    let fabDragMoved = false;
    let fabSuppressClick = false;
    let fabDragging = false;
    let fabStartX = 0;
    let fabStartY = 0;
    let fabBaseX = 0;
    let fabBaseY = 0;
    fab.onclick = (ev) => {
      if (fabSuppressClick) {
        fabSuppressClick = false;
        return;
      }
      const t = ev ? ev.target : null;
      if (t && typeof t.closest === "function" && t.closest(".tlb-fab-top")) {
        this.scrollToBoardTop();
        return;
      }
      void this.plugin.toggleAllPanels();
    };
    fab.onpointerdown = (ev) => {
      if (ev.button !== 0)
        return;
      fabDragging = true;
      fabDragMoved = false;
      fabStartX = ev.clientX;
      fabStartY = ev.clientY;
      const fr = fab.getBoundingClientRect();
      const hr2 = host.getBoundingClientRect();
      fabBaseX = fr.left - hr2.left;
      fabBaseY = fr.top - hr2.top;
      try {
        fab.setPointerCapture(ev.pointerId);
      } catch (_e) {
      }
    };
    fab.onpointermove = (ev) => {
      if (!fabDragging)
        return;
      const dx = ev.clientX - fabStartX;
      const dy = ev.clientY - fabStartY;
      if (!fabDragMoved && Math.abs(dx) + Math.abs(dy) < 6)
        return;
      fabDragMoved = true;
      applyFabPos(fabBaseX + dx, fabBaseY + dy);
      if (typeof ev.preventDefault === "function")
        ev.preventDefault();
    };
    const endFabDrag = async () => {
      if (!fabDragging)
        return;
      fabDragging = false;
      if (!fabDragMoved)
        return;
      fabDragMoved = false;
      fabSuppressClick = true;
      setFabPos(this.plugin.settings, fabCurX, fabCurY);
      await this.plugin.save();
    };
    fab.onpointerup = () => {
      void endFabDrag();
    };
    fab.onpointercancel = () => {
      fabDragging = false;
    };
    this.pendingEdit = null;
    if (this.searchText.trim())
      void this.runSearch(this.searchText);
  }
  async runSearch(query) {
    const box = this.contentEl.querySelector(".tlb-search-results");
    if (!box)
      return;
    box.empty();
    const q = String(query || "").trim().toLowerCase();
    const parsedQ = parseSearchQuery(String(query || ""));
    const hayMatch = (hay) => parsedQ ? matchSearchQuery(hay.toLowerCase(), parsedQ) : hay.toLowerCase().includes(q);
    const clearBtn = this.contentEl.querySelector("button.tlb-search-clear");
    if (clearBtn) {
      if (q)
        clearBtn.removeClass("tlb-search-clear-off");
      else
        clearBtn.addClass("tlb-search-clear-off");
    }
    if (!q || !parsedQ) {
      box.addClass("tlb-search-hidden");
      this.searchPage = 0;
      this.searchHits = [];
      return;
    }
    this.searchHits = await this.collectSearchHits(query);
    if (!this.searchHits.length) {
      box.removeClass("tlb-search-hidden");
      box.createDiv({ cls: "tlb-hint", text: "没有匹配项：" + query });
      return;
    }
    this.renderSearchPage(box, query);
  }
  async collectSearchHits(query) {
    const parsedQ = parseSearchQuery(String(query || ""));
    const q = String(query || "").trim().toLowerCase();
    const hayMatch = (hay) => parsedQ ? matchSearchQuery(hay.toLowerCase(), parsedQ) : hay.toLowerCase().includes(q);
    const hits = [];
    const seenTasks = /* @__PURE__ */ new Set();
    const walk = async (list) => {
      for (const item of list) {
        const name = displayName(item);
        const noteText = (item.link || "").replace(/\[\[|\]\]/g, "");
        if (hayMatch(name + " " + noteText)) {
          hits.push({ kind: "project", label: name || "手工行", detail: noteText || "无关联笔记", projectId: item.id, line: -1, task: null, notePath: "" });
        }
        const pv = await this.previewFor(item);
        if (pv.file) {
          const flat = [];
          flattenTasks(pv.tasks, "", flat);
          for (const f of flat) {
            const notes = (f.task.notes || []).join(" ");
            const hay = f.task.text + " " + notes + " " + pv.file.basename;
            if (hayMatch(hay)) {
              const key = (pv.file ? pv.file.path : "link:" + item.link) + "#" + f.task.line + "#" + f.task.text;
              if (seenTasks.has(key))
                continue;
              seenTasks.add(key);
              hits.push({
                kind: "task",
                label: f.task.text || "（空清单项）",
                detail: name + " · 第 " + (f.task.line + 1) + " 行" + (notes ? " · 备注：" + notes.slice(0, 40) : ""),
                projectId: item.id,
                line: f.task.line,
                task: f.task,
                notePath: pv.file ? pv.file.path : ""
              });
            }
          }
        }
        await walk(item.children || []);
      }
    };
    await walk(this.plugin.settings.projects);
    return hits;
  }
  renderSearchPage(box, query) {
    box.empty();
    box.removeClass("tlb-search-hidden");
    const hits = this.searchHits;
    const per = 5;
    const pages = Math.max(1, Math.ceil(hits.length / per));
    this.searchPage = Math.min(Math.max(0, this.searchPage), pages - 1);
    const from = this.searchPage * per;
    const slice = hits.slice(from, from + per);
    const head = box.createDiv({ cls: "tlb-search-head" });
    head.createSpan({ text: "找到 " + hits.length + " 项 · 第 " + (this.searchPage + 1) + "/" + pages + " 页" });
    const pager = head.createSpan({ cls: "tlb-search-pager" });
    const prev = pager.createEl("button", { cls: "tlb-op", text: "← 上一页" });
    prev.disabled = this.searchPage <= 0;
    prev.onclick = () => {
      this.searchPage -= 1;
      this.renderSearchPage(box, query);
    };
    const next = pager.createEl("button", { cls: "tlb-op", text: "下一页 →" });
    next.disabled = this.searchPage >= pages - 1;
    next.onclick = () => {
      this.searchPage += 1;
      this.renderSearchPage(box, query);
    };
    head.title = query;
    for (const hit of slice) {
      const row = box.createDiv({ cls: "tlb-search-hit" });
      const btn = row.createEl("button", { cls: "tlb-search-jump", text: (hit.kind === "project" ? "◈ " : "☑ ") + hit.label });
      btn.title = "点击定位到看板位置：" + hit.detail;
      btn.onclick = () => {
        void this.focusSearchHitFromResults(hit);
      };
      row.createSpan({ cls: "tlb-hint", text: hit.detail });
      if (hit.kind === "task" && hit.task) {
        const pv = this.previews.get(hit.projectId);
        if (pv) {
          const src = row.createEl("button", { cls: "tlb-op", text: "↗源笔记", title: "打开源笔记并定位该任务行" });
          src.onclick = () => void this.jumpToTask(pv, hit.task);
          this.bindNoteHover(row, pv, hit.task);
        }
      }
    }
  }
  async focusSearchHit(hit) {
    const text = hit.task ? hit.task.text : "";
    if (hit.notePath && await this.revealNoteLine(hit.notePath, hit.line, text))
      return;
    await this.focusTask(hit.projectId, hit.line, text);
  }
  async focusSearchHitFromResults(hit) {
    const q = String(this.searchText || "").trim();
    if (!q) {
      if (hit.kind === "project")
        await this.focusProject(hit.projectId);
      else
        await this.focusSearchHit(hit);
      return;
    }
    this.pushSearchNav(q, this.searchPage);
    this.navPushHold = true;
    try {
      if (hit.kind === "project")
        await this.focusProject(hit.projectId);
      else
        await this.focusSearchHit(hit);
    } finally {
      this.navPushHold = false;
    }
  }
  pushSearchNav(query, page) {
    const h = this.plugin.navHistory;
    const last = h[h.length - 1];
    if (last && last.kind === "search" && last.query === query && last.page === page)
      return;
    h.push({ kind: "search", query, page });
    if (h.length > 50)
      h.splice(0, h.length - 50);
  }
  async focusProject(id) {
    const from = this.lastFocus;
    if (from && !this.navPushHold && !(from.projectId === id && from.line === -1))
      this.pushBoardNav(from);
    const changed = this.expandAncestors(id);
    if (changed)
      await this.plugin.save();
    await this.render();
    const target = byData(this.contentEl, "tr.tlb-row", "id", id);
    if (!target) {
      new import_obsidian.Notice("未找到该项目行");
      return;
    }
    target.addClass("tlb-task-flash");
    if (typeof target.scrollIntoView === "function")
      target.scrollIntoView({ block: "center" });
    this.flashOff(target);
    const it = findItem(this.plugin.settings, id);
    this.lastFocus = { projectId: id, line: -1, name: it ? displayName(it) : "" };
  }
  async focusTask(id, line2, text) {
    const from = this.lastFocus;
    if (from && !this.navPushHold && !(from.projectId === id && from.line === line2))
      this.pushBoardNav(from);
    let changed = this.expandAncestors(id);
    const self = findItem(this.plugin.settings, id);
    if (self && self.collapsed) {
      self.collapsed = false;
      changed = true;
    }
    this.openPreview(id);
    if (changed)
      await this.plugin.save();
    this.revealLine = { id, line: line2, text: String(text || "").trim() };
    this.armReveal();
    await this.render();
    let target = byData(this.contentEl, '.tlb-task-row[data-project="' + id + '"]', "line", line2);
    if (!target) {
      const rows2 = Array.from(this.contentEl.querySelectorAll(".tlb-task-row"));
      target = rows2.find((el) => el.dataset.line === String(line2)) || null;
      const wantText = this.revealLine ? this.revealLine.text : "";
      if (!target && wantText) {
        target = rows2.find((el) => (el.dataset.taskText || "") === wantText) || null;
      }
    }
    if (!target) {
      const projRow = byData(this.contentEl, "tr.tlb-row", "id", id);
      if (projRow) {
        projRow.addClass("tlb-task-flash");
        if (typeof projRow.scrollIntoView === "function")
          projRow.scrollIntoView({ block: "center" });
        this.flashOff(projRow);
      }
      this.lastFocus = { projectId: id, line: -1, name: String(text || "") };
      new import_obsidian.Notice("已展开项目；该任务行可能已被移动或删除");
      return;
    }
    target.addClass("tlb-task-flash");
    if (typeof target.scrollIntoView === "function")
      target.scrollIntoView({ block: "center" });
    this.flashOff(target);
    this.lastFocus = { projectId: id, line: line2, name: String(text || "") };
  }
  armReveal() {
    const win = this.contentEl.ownerDocument.defaultView;
    if (this.revealTimer !== null && win && typeof win.clearTimeout === "function") {
      win.clearTimeout(this.revealTimer);
    }
    this.revealTimer = null;
    if (win && typeof win.setTimeout === "function") {
      this.revealTimer = win.setTimeout(() => {
        this.revealLine = null;
        this.revealTimer = null;
      }, 2200);
    } else {
      this.revealLine = null;
    }
  }
  flashOff(target) {
    const doc = target.ownerDocument;
    const win = doc.defaultView;
    if (win && typeof win.setTimeout === "function") {
      win.setTimeout(() => target.removeClass("tlb-task-flash"), 1800);
    }
  }
  async revealNoteLine(path, line2, text) {
    const at = Math.floor(Number(line2) || 0);
    const wanted = path ? fileFor(this.app, path, "") : null;
    if (path && !wanted)
      return false;
    if (wanted)
      this.invalidatePreviewsForNote(wanted.path);
    let best = null;
    const consider = (item, tasks, depth) => {
      const specific = String(item.link || "").indexOf("#") >= 0;
      for (const t of tasks) {
        const score = t.line === at ? 0 : t.noteLines.indexOf(at) >= 0 ? 1 : 2 + Math.abs(t.line - at);
        if (score >= 2 && text && Math.abs(t.line - at) > 15 && bestTextMatch([t.text], text) === null)
          continue;
        const cur = best;
        if (!cur || score < cur.score || score === cur.score && specific && depth > cur.depth) {
          best = { id: item.id, line: t.line, score, depth };
        }
        consider(item, t.children || [], depth);
      }
    };
    const walk = async (list, depth) => {
      for (const item of list) {
        if (item.link) {
          const pv = await this.previewFor(item);
          if (pv.file && (!wanted || pv.file.path === wanted.path))
            consider(item, pv.tasks, depth);
        }
        await walk(item.children || [], depth + 1);
      }
    };
    await walk(this.plugin.settings.projects, 0);
    const hit = best;
    if (!hit)
      return false;
    await this.focusTask(hit.id, hit.line, text);
    return true;
  }
  async revealNoteText(clicked, path) {
    if (!clicked || !String(clicked).trim())
      return false;
    const wanted = path ? fileFor(this.app, path, "") : null;
    if (wanted)
      this.invalidatePreviewsForNote(wanted.path);
    let best = null;
    const consider = (item, tasks, foreign) => {
      const texts = tasks.map((t) => t.text);
      const idx = bestTextMatch(texts, clicked);
      if (idx !== null && idx >= 0 && idx < tasks.length) {
        const t = tasks[idx];
        const score = Math.abs(t.text.length - String(clicked).length) + (foreign ? 5e3 : 0);
        const cur = best;
        if (!cur || score < cur.score)
          best = { id: item.id, line: t.line, text: t.text, score };
      }
      for (const t of tasks)
        consider(item, t.children || [], foreign);
    };
    const walk = async (list) => {
      for (const item of list) {
        const pv = await this.previewFor(item);
        const foreign = !!(wanted && pv.file && pv.file.path !== wanted.path);
        consider(item, pv.tasks, foreign);
        await walk(item.children || []);
      }
    };
    await walk(this.plugin.settings.projects);
    const hit = best;
    if (!hit)
      return false;
    await this.focusTask(hit.id, hit.line, hit.text);
    return true;
  }
  expandAncestors(id) {
    let changed = false;
    let parent = findParentId(this.plugin.settings, id);
    const guard = /* @__PURE__ */ new Set();
    while (parent && !guard.has(parent)) {
      guard.add(parent);
      const owner = findItem(this.plugin.settings, parent);
      if (!owner)
        break;
      if (owner.collapsed) {
        owner.collapsed = false;
        changed = true;
      }
      parent = findParentId(this.plugin.settings, parent);
    }
    return changed;
  }
  collapseAll() {
    this.expanded.clear();
    const walk = (list) => {
      for (const it of list) {
        it.collapsed = true;
        walk(it.children || []);
      }
    };
    walk(this.plugin.settings.projects);
  }
  expandAll() {
    const walk = (list) => {
      for (const it of list) {
        it.collapsed = false;
        walk(it.children || []);
      }
    };
    walk(this.plugin.settings.projects);
  }
  collapseSubtree(root) {
    const fold = (it) => {
      it.collapsed = true;
      for (const c of it.children || [])
        fold(c);
    };
    const collectIds = (it, out) => {
      out.add(it.id);
      for (const c of it.children || [])
        collectIds(c, out);
    };
    const ids = /* @__PURE__ */ new Set();
    collectIds(root, ids);
    fold(root);
    for (const openId of Array.from(this.expanded)) {
      if (ids.has(openId))
        this.expanded.delete(openId);
    }
  }
  pushBoardNav(pos) {
    if (!pos || !pos.projectId)
      return;
    const h = this.plugin.navHistory;
    const last = h[h.length - 1];
    if (last && last.projectId === pos.projectId && last.line === pos.line)
      return;
    h.push({ kind: "board", projectId: pos.projectId, line: pos.line, name: pos.name || "" });
    if (h.length > 50)
      h.splice(0, h.length - 50);
  }
  boardPosFromAnchor(anchor) {
    const i = String(anchor).indexOf(":");
    const pid = i >= 0 ? anchor.slice(0, i) : anchor;
    const lineN = i >= 0 ? Number(anchor.slice(i + 1)) : -1;
    const item = findItem(this.plugin.settings, pid);
    if (!item)
      return null;
    return { projectId: pid, line: Number.isFinite(lineN) ? lineN : -1, name: displayName(item) };
  }
  async jumpRefFrom(ref) {
    if (String(ref.link).indexOf("obsidian://tlp-jump?") === 0) {
      this.pushBoardNav(this.boardPosFromAnchor(ref.anchor));
      this.navPushHold = true;
      try {
        await this.jumpTo(ref.link);
      } finally {
        this.navPushHold = false;
      }
      return;
    }
    void this.jumpTo(ref.link);
  }
  async goBack() {
    const entry = this.plugin.navHistory.pop();
    if (!entry) {
      new import_obsidian.Notice("没有可返回的前一位置");
      return;
    }
    if (entry.kind === "search") {
      if (this.lastFocus)
        this.pushBoardNav(this.lastFocus);
      this.searchText = entry.query;
      this.searchPage = Math.max(0, entry.page || 0);
      await this.render();
      return;
    }
    if (entry.kind === "board") {
      await this.focusFromLink(entry.projectId, entry.line, entry.name);
      return;
    }
    await this.goBack();
  }
  async copyText(text, label) {
    try {
      const nav = navigator;
      if (nav.clipboard && typeof nav.clipboard.writeText === "function") {
        await nav.clipboard.writeText(text);
      } else {
        const doc = this.contentEl.ownerDocument;
        const ta = doc.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        doc.body.appendChild(ta);
        ta.select();
        doc.execCommand("copy");
        ta.remove();
      }
      new import_obsidian.Notice("已复制" + label + "：" + text);
    } catch (_e) {
      new import_obsidian.Notice("复制失败，请手动复制：" + text);
    }
  }
  taskLink(pv, t) {
    if (!pv.file)
      return null;
    const blockM = /\s\^([A-Za-z0-9_-]+)\s*$/.exec(String(t.raw || ""));
    if (blockM)
      return "[[" + pv.file.basename + "#^" + blockM[1] + "]]";
    const lines = String(pv.text || "").split(/\r?\n/);
    for (let i = Math.min(t.line - 1, lines.length - 1); i >= 0; i -= 1) {
      const hm = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(lines[i] || "");
      if (hm)
        return "[[" + pv.file.basename + "#" + headingName(hm[1]) + "]]";
    }
    return "[[" + pv.file.basename + "]]";
  }
  exportRowOf(pv, t) {
    const blockM = /\s\^([A-Za-z0-9_-]+)\s*$/.exec(String(t.raw || ""));
    let link = "";
    if (blockM && pv.file) {
      link = "[[" + pv.file.basename + "#^" + blockM[1] + "]]";
    } else {
      const tl = this.taskLink(pv, t);
      const alias = String(t.text || "").trim();
      if (tl)
        link = alias ? tl.replace(/\]\]$/, "|" + alias + "]]") : tl;
    }
    return { link, text: t.text, notes: t.notes.slice(), children: [] };
  }
  async collectExportSection(item, level) {
    const pv = await this.previewFor(item);
    const sub = parseLink(item.link || "");
    const childResults = [];
    for (const c of item.children || []) {
      childResults.push(await this.collectExportSection(c, level + 1));
    }
    const collectLines = (rows2, out) => {
      for (const t of rows2) {
        out.add(t.line);
        collectLines(t.children, out);
      }
    };
    const ownLines = /* @__PURE__ */ new Set();
    collectLines(pv.tasks, ownLines);
    const excluded = /* @__PURE__ */ new Set();
    for (const cr of childResults) {
      for (const l of cr.lines)
        excluded.add(l);
    }
    const ownTasks = pv.tasks.filter((t) => !excluded.has(t.line));
    let byTitle = false;
    if (sub && sub.path && (sub.heading || sub.block) && !item.children.length && pv.file && ownTasks.length) {
      const r = resolveRange(pv.text, sub);
      if (r.ok)
        byTitle = isWholeTaskList(pv.text, r.range.start, r.range.end);
    }
    const section = {
      level,
      title: displayName(item) || (pv.file ? pv.file.basename : "") || "（未命名）",
      link: item.link || "",
      byTitle,
      tasks: byTitle ? [] : toExportRows(ownTasks, (t) => this.exportRowOf(pv, t)),
      children: childResults.map((c) => c.section)
    };
    const exposed = /* @__PURE__ */ new Set();
    for (const l of ownLines)
      exposed.add(l);
    for (const cr of childResults) {
      for (const l of cr.lines)
        exposed.add(l);
    }
    return { section, lines: exposed };
  }
  async exportProject(item) {
    const result = await this.collectExportSection(item, 1);
    this.promptExportTarget(result.section);
  }
  exportTask(pv, t, ownerId) {
    const owner = findItem(this.plugin.settings, ownerId);
    const root = {
      level: 1,
      title: owner ? displayName(owner) : pv.file ? pv.file.basename : "任务",
      link: owner ? owner.link : "",
      byTitle: false,
      tasks: [],
      children: [{
        level: 2,
        title: t.text || "任务",
        link: "",
        byTitle: false,
        tasks: [this.exportRowOf(pv, t)],
        children: []
      }]
    };
    this.promptExportTarget(root);
  }
  promptExportTarget(root) {
    new ExportTargetModal(this.app, "项目导出到笔记", (file, name) => {
      void this.writeExportNote(file, name, root);
    }).open();
  }
  cleanExportSegment(s) {
    return String(s || "").replace(/[\\:*?"<>|#^]+/g, " ").replace(/\s+/g, " ").trim();
  }
  async createExportNote(name, root) {
    const parts = String(name || "").split("/").map((s) => this.cleanExportSegment(s)).filter(Boolean);
    const base = parts.pop() || "导出项目";
    let folderPath = parts.join("/");
    if (!parts.length) {
      const active = this.app.workspace.getActiveFile();
      folderPath = active && active.parent ? active.parent.path : "";
    }
    if (folderPath && !(this.app.vault.getAbstractFileByPath(folderPath) instanceof import_obsidian.TFolder)) {
      let acc = "";
      for (const seg of folderPath.split("/")) {
        acc = acc ? acc + "/" + seg : seg;
        if (!(this.app.vault.getAbstractFileByPath(acc) instanceof import_obsidian.TFolder)) {
          try {
            await this.app.vault.createFolder(acc);
          } catch (_e) {
          }
        }
      }
    }
    const stem = (folderPath ? folderPath + "/" : "") + base;
    const path = this.app.vault.getAvailablePath(stem, "md");
    return await this.app.vault.create(path, serializeExportNote(root, "\n"));
  }
  async writeExportNote(file, name, root) {
    try {
      if (!file)
        file = await this.createExportNote(name, root);
      if (!file)
        return;
      await this.app.vault.process(file, (text) => {
        const eol = text.includes("\r\n") ? "\r\n" : "\n";
        const block = serializeExportNote(root, eol);
        const base = String(text || "").replace(/\s+$/, "");
        return (base ? base + eol + eol : "") + block;
      });
      new import_obsidian.Notice("已导出到 " + file.path);
    } catch (e) {
      new import_obsidian.Notice("导出失败：" + (e instanceof Error ? e.message : String(e)));
    }
  }
  attachRef(anchor) {
    const last = this.lastBoardCopy;
    if (last && last.link) {
      this.lastBoardCopy = null;
      if (!addRefLink(this.plugin.settings, anchor, last.link, last.text || ""))
        return;
      this.revealRefAnchor(anchor);
      void this.plugin.save().then(() => this.render());
      new import_obsidian.Notice("已挂接刚复制的链接：" + (last.text || last.link));
      return;
    }
    new NotePickerModal(this.app, (link, _file, text) => {
      if (!addRefLink(this.plugin.settings, anchor, link, text || ""))
        return;
      this.revealRefAnchor(anchor);
      void this.plugin.save().then(() => this.render());
    }, false, (q) => this.boardLinkHits(q)).open();
  }
  revealRefAnchor(anchor) {
    const i = String(anchor).indexOf(":");
    const pid = i >= 0 ? anchor.slice(0, i) : anchor;
    const item = findItem(this.plugin.settings, pid);
    if (!item)
      return;
    if (item.collapsed)
      item.collapsed = false;
    if (i >= 0)
      this.openPreview(pid);
  }
  boardUri(projectId, line2, name) {
    const parts = ["project=" + encodeURIComponent(projectId)];
    if (line2 >= 0)
      parts.push("line=" + String(line2));
    parts.push("name=" + encodeURIComponent(name || ""));
    return "obsidian://tlp-jump?" + parts.join("&");
  }
  async boardLinkHits(query) {
    const raw = await this.collectSearchHits(query);
    return raw.map((h) => ({
      label: h.label,
      detail: h.detail,
      link: this.boardUri(h.projectId, h.kind === "task" ? h.line : -1, h.label),
      text: h.label
    }));
  }
  addRefMenuItems(menu, anchor, copySource, copyLabel) {
    menu.addItem((mi) => mi.setTitle("关联任务或项目…").setIcon("link").onClick(() => this.attachRef(anchor)));
    menu.addItem((mi) => mi.setTitle("复制当前" + copyLabel + "链接").setIcon("copy").onClick(() => {
      if (!copySource || !copySource.link) {
        new import_obsidian.Notice("这一行没有可复制的链接");
        return;
      }
      this.lastBoardCopy = { link: copySource.link, text: copySource.text };
      void this.copyText(copySource.link, copyLabel);
    }));
    menu.addItem((mi) => mi.setTitle("返回前一位置").setIcon("undo-2").onClick(() => void this.goBack()));
  }
  drawRefRows(tbody, anchor, depth) {
    const refs = getRefLinks(this.plugin.settings).filter((r) => r.anchor === anchor);
    for (const ref of refs) {
      const row = tbody.createEl("tr", { cls: "tlb-row tlb-child tlb-ref-row" });
      row.dataset.ref = ref.id;
      row.style.setProperty("--tlb-depth", String(depth));
      const numTd = row.createEl("td", { cls: "tlb-c-num" });
      const box = numTd.createDiv({ cls: "tlb-num-box" });
      box.createEl("span", { cls: "tlb-toggle-ph" });
      box.createEl("span", { cls: "tlb-num", text: "🔗" });
      const nameTd = row.createEl("td", { cls: "tlb-c-name" });
      const nameEl = nameTd.createEl("a", { cls: "internal-link tlb-name", text: ref.text || ref.link });
      nameEl.title = ref.link + "（Ctrl+点击跳转；不可编辑，右键可删除）";
      nameEl.onclick = (e) => {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey)
          void this.jumpRefFrom(ref);
      };
      row.createEl("td", { cls: "tlb-c-count" }).createSpan({ cls: "tlb-hint", text: "关联" });
      row.createEl("td", { cls: "tlb-c-bar" }).createEl("span", { cls: "tlb-pct", text: "—" });
      row.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const menu = new import_obsidian.Menu(this.app);
        menu.addItem((mi) => mi.setTitle("删除该关联").setIcon("x").onClick(() => {
          removeRefLink(this.plugin.settings, ref.id);
          void this.plugin.save().then(() => this.render());
        }));
        menu.addItem((mi) => mi.setTitle("返回前一位置").setIcon("undo-2").onClick(() => void this.goBack()));
        menu.showAtMouseEvent(e);
      };
    }
  }
  hasOpenPanels() {
    return this.expanded.size > 0;
  }
  async drawPinned(tbody) {
    const relocated = relocatePinned(this.plugin.settings, (pid, line2) => {
      const pv = this.previews.get(pid);
      return !!pv && !!locateTask(pv.tasks, line2);
    }, (pid) => {
      const pv = this.previews.get(pid);
      if (!pv)
        return [];
      const out = [];
      const walk = (list) => {
        for (const t of list) {
          out.push({ line: t.line, text: t.text });
          walk(t.children);
        }
      };
      walk(pv.tasks);
      return out;
    });
    if (relocated)
      void this.plugin.save();
    const refs = getPinned(this.plugin.settings);
    if (!refs.length)
      return;
    const entries = [];
    for (const ref of refs) {
      if (ref.kind === "project") {
        const owner = findItem(this.plugin.settings, ref.projectId);
        if (!owner) {
          entries.push({ ref, kind: "stale", why: "子项目已不存在" });
          continue;
        }
        const stat2 = this.stats.get(owner.id) || { done: 0, total: 0 };
        entries.push({ ref, kind: "project", owner, done: stat2.done, total: stat2.total });
        continue;
      }
      let pv = this.previews.get(ref.projectId);
      if (!pv) {
        const owner = findItem(this.plugin.settings, ref.projectId);
        if (!owner) {
          entries.push({ ref, kind: "stale", why: "原项目已删除" });
          continue;
        }
        pv = await loadPreview(this.app, owner.link, "", getEmptyTaskMode(this.plugin.settings));
        this.previews.set(ref.projectId, pv);
      }
      const hit = locateTask(pv.tasks, ref.line);
      if (hit)
        entries.push({ ref, kind: "task", pv, task: hit.arr[hit.idx] });
      else
        entries.push({ ref, kind: "stale", why: "任务行已不存在" });
    }
    let done = 0;
    let total = 0;
    for (const e of entries) {
      if (e.kind === "task") {
        total += 1;
        if (e.task.done)
          done += 1;
      } else if (e.kind === "project") {
        total += e.total;
        done += e.done;
      }
    }
    const row = tbody.createEl("tr", { cls: "tlb-row tlb-pinned-row" });
    row.dataset.id = "__pinned__";
    const numTd = row.createEl("td", { cls: "tlb-c-num" });
    const box = numTd.createDiv({ cls: "tlb-num-box" });
    box.createEl("span", { cls: "tlb-toggle-ph" });
    box.createEl("span", { cls: "tlb-num", text: "★" });
    const nameTd = row.createEl("td", { cls: "tlb-c-name" });
    nameTd.createEl("span", { cls: "tlb-name", text: "置顶汇总" });
    nameTd.createEl("span", { cls: "tlb-hint", text: "（拖动 ⠿ 调整优先级；Ctrl+点击任务跳回原项目）" });
    const stat = done + "/" + total;
    const value = pct(done, total);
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
    const dropPinned = async (from, to) => {
      if (!from || from === to)
        return;
      if (reorderPinned(this.plugin.settings, from, to)) {
        await this.plugin.save();
        await this.render();
      }
    };
    for (const e of entries) {
      const line2 = listEl.createDiv({ cls: "tlb-task-row tlb-pinned-task" });
      line2.dataset.line = String(e.ref.line);
      const grip = line2.createEl("span", { cls: "tlb-grip tlb-task-grip", text: "⠿" });
      grip.title = "拖动调整置顶优先级（不改原任务/项目位置）";
      line2.setAttribute("draggable", "true");
      line2.ondragstart = (ev) => {
        if (touchDragActive) {
          if (typeof ev.preventDefault === "function")
            ev.preventDefault();
          return;
        }
        if (ev.dataTransfer)
          ev.dataTransfer.setData("text/plain", e.ref.id);
        line2.addClass("tlb-task-dragging");
      };
      line2.ondragend = () => line2.removeClass("tlb-task-dragging");
      line2.ondragover = (ev) => {
        ev.preventDefault();
        line2.addClass("tlb-task-drop-target");
      };
      line2.ondragleave = () => line2.removeClass("tlb-task-drop-target");
      line2.ondrop = (ev) => {
        ev.preventDefault();
        line2.removeClass("tlb-task-drop-target");
        void dropPinned(ev.dataTransfer ? ev.dataTransfer.getData("text/plain") : "", e.ref.id);
      };
      attachTouchDrag(grip, line2, ".tlb-task-row", "tlb-task-drop-target", () => e.ref.id, (node) => node.dataset.pin || "", dropPinned);
      line2.dataset.pin = e.ref.id;
      if (e.kind === "task") {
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
      } else if (e.kind === "project") {
        line2.createEl("span", { cls: "tlb-task-text", text: "◈ " + displayName(e.owner) });
        line2.createEl("span", { cls: "tlb-hint", text: "← 子项目 · " + e.done + "/" + e.total });
      } else {
        line2.createEl("span", { cls: "tlb-task-text", text: "（已失效）" + (e.ref.text || "") });
        line2.createEl("span", { cls: "tlb-hint", text: e.why + " · 点 × 移除" });
      }
      const unpin = line2.createEl("button", { cls: "tlb-op", text: "×", title: "从置顶汇总移除" });
      unpin.onclick = (ev) => {
        ev.stopPropagation();
        unpinById(this.plugin.settings, e.ref.id);
        void this.plugin.save().then(() => this.render());
      };
      const jump = line2.createEl("button", { cls: "tlb-task-op", text: "↗", title: "跳回原位置并定位（或 Ctrl+点击本行）" });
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
      line2.oncontextmenu = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const menu = new import_obsidian.Menu(this.app);
        menu.addItem((mi) => mi.setTitle("取消置顶（移出汇总）").setIcon("x").onClick(() => {
          unpinById(this.plugin.settings, e.ref.id);
          void this.plugin.save().then(() => this.render());
        }));
        menu.addItem((mi) => mi.setTitle("折叠全部项目和任务").setIcon("chevrons-down-up").onClick(() => void this.plugin.toggleAllPanels()));
        menu.showAtMouseEvent(ev);
      };
    }
  }
  scrollToBoardTop() {
    const el = this.contentEl;
    const targets = [el];
    if (el.parentElement)
      targets.push(el.parentElement);
    for (const c of targets) {
      try {
        const api = c;
        if (typeof api.scrollTo === "function")
          api.scrollTo({ top: 0, behavior: "smooth" });
        else
          api.scrollTop = 0;
      } catch (_e) {
        try {
          c.scrollTop = 0;
        } catch (_e2) {
        }
      }
    }
  }
  async focusFromLink(projectId, line2, name) {
    if (!projectId) {
      new import_obsidian.Notice("链接缺少项目参数");
      return;
    }
    if (!findItem(this.plugin.settings, projectId)) {
      new import_obsidian.Notice("链接指向的项目或任务已不存在" + (name ? "：" + name : ""));
      return;
    }
    if (line2 >= 0)
      await this.focusTask(projectId, line2, name);
    else
      await this.focusProject(projectId);
  }
  async jumpToPinned(ref) {
    const owner = findItem(this.plugin.settings, ref.projectId);
    if (!owner) {
      new import_obsidian.Notice("原项目已被删除");
      return;
    }
    if (ref.kind === "project") {
      const changed = this.expandAncestors(ref.projectId);
      if (changed)
        await this.plugin.save();
      await this.focusProject(ref.projectId);
      return;
    }
    await this.focusTask(ref.projectId, ref.line, ref.anchor || ref.text);
  }
  openPreview(id) {
    this.collapsePreviousExpand(id);
    this.expanded.add(id);
  }
  collapsePreviousExpand(nextId) {
    if (!getExclusiveExpand(this.plugin.settings))
      return;
    const collectIds = (it, out) => {
      out.add(it.id);
      for (const c of it.children || [])
        collectIds(c, out);
    };
    const foldTree = (it) => {
      it.collapsed = true;
      for (const c of it.children || [])
        foldTree(c);
    };
    const next = findItem(this.plugin.settings, nextId);
    if (next) {
      const parentId = findParentId(this.plugin.settings, next.id);
      const parent = parentId ? findItem(this.plugin.settings, parentId) : null;
      const siblings = parent ? parent.children || [] : this.plugin.settings.projects;
      const closed = /* @__PURE__ */ new Set();
      for (const s of siblings) {
        if (s.id === next.id)
          continue;
        foldTree(s);
        collectIds(s, closed);
      }
      for (const openId of Array.from(this.expanded)) {
        if (openId === nextId)
          continue;
        this.expanded.delete(openId);
      }
    } else {
      this.expanded.clear();
    }
  }
  clearPreviews() {
    this.previews.clear();
  }
  invalidatePreviewsForNote(path) {
    clearDocCache(path);
    for (const [id, pv] of this.previews) {
      if (pv.file && pv.file.path === path)
        this.previews.delete(id);
    }
  }
  toggleExpand(id) {
    if (this.expanded.has(id))
      this.expanded.delete(id);
    else
      this.openPreview(id);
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
  hideNotePopover() {
    if (this.notePopTimer !== null) {
      const w = this.contentEl.ownerDocument.defaultView;
      if (w && typeof w.clearTimeout === "function")
        w.clearTimeout(this.notePopTimer);
      this.notePopTimer = null;
    }
    if (this.notePop) {
      this.notePop.remove();
      this.notePop = null;
    }
    this.notePopTask = null;
    this.notePopHovered = false;
    this.notePopAnchor = null;
  }
  scheduleHideNotePopover() {
    if (this.notePopTimer !== null)
      return;
    const w = this.contentEl.ownerDocument.defaultView;
    if (!w || typeof w.setTimeout !== "function") {
      this.hideNotePopover();
      return;
    }
    this.notePopTimer = w.setTimeout(() => {
      this.notePopTimer = null;
      this.hideNotePopover();
    }, 120);
  }
  cancelHideNotePopover() {
    if (this.notePopTimer !== null) {
      const w = this.contentEl.ownerDocument.defaultView;
      if (w && typeof w.clearTimeout === "function")
        w.clearTimeout(this.notePopTimer);
      this.notePopTimer = null;
    }
  }
  showNotePopover(line2, pv, task) {
    if (!line2.isConnected)
      return;
    this.hideNotePopover();
    const notes = task.notes || [];
    const doc = this.contentEl.ownerDocument;
    const pop = doc.createElement("div");
    pop.className = "tlb-note-popover";
    pop.createDiv({ cls: "tlb-note-pop-head", text: (task.text || "（空清单项）").slice(0, 40) });
    const body = pop.createDiv({ cls: "tlb-note-pop-body" });
    if (notes.length) {
      for (const n of notes)
        body.createDiv({ cls: "tlb-note-line", text: String(n != null ? n : "") });
      body.createDiv({ cls: "tlb-hint", text: "双击进入备注编辑" });
    } else {
      body.createDiv({ cls: "tlb-hint", text: "（暂无备注）双击可添加" });
    }
    pop.ondblclick = (e) => {
      e.stopPropagation();
      this.hideNotePopover();
      this.openTaskNote(pv, task, true);
    };
    pop.onpointerenter = () => {
      this.notePopHovered = true;
      this.cancelHideNotePopover();
    };
    pop.onpointerleave = () => {
      this.notePopHovered = false;
      this.scheduleHideNotePopover();
    };
    this.notePop = pop;
    this.notePopTask = task;
    this.notePopAnchor = line2;
    doc.body.appendChild(pop);
    this.positionNotePopover();
  }
  positionNotePopover() {
    const pop = this.notePop;
    const anchor = this.notePopAnchor;
    if (!pop || !anchor)
      return;
    if (!anchor.isConnected) {
      this.hideNotePopover();
      return;
    }
    const w = this.contentEl.ownerDocument.defaultView;
    const vw = w ? w.innerWidth : 0;
    const vh = w ? w.innerHeight : 0;
    const ar = anchor.getBoundingClientRect();
    const pr = this.contentEl.getBoundingClientRect();
    if (ar.height > 0 && pr.height > 0 && (ar.bottom <= pr.top || ar.top >= pr.bottom)) {
      this.hideNotePopover();
      return;
    }
    const margin = 8;
    const gap = 4;
    const pw = pop.offsetWidth || 320;
    const ph = pop.offsetHeight || 0;
    if (vw > 0 && vh > 0) {
      let left = Math.min(Math.max(ar.left, margin), Math.max(margin, vw - pw - margin));
      let top = ar.bottom + gap;
      const fitsBelow = top + ph <= vh - margin;
      const fitsAbove = ar.top - gap - ph >= margin;
      if (!fitsBelow && fitsAbove)
        top = ar.top - gap - ph;
      else if (!fitsBelow && !fitsAbove) {
        top = ar.top - ph / 2 >= margin ? Math.max(margin, ar.top - ph / 2) : margin;
      }
      top = Math.max(margin, Math.min(top, Math.max(margin, vh - ph - margin)));
      pop.style.left = Math.round(left) + "px";
      pop.style.top = Math.round(top) + "px";
    } else {
      pop.style.left = "0px";
      pop.style.top = "0px";
    }
  }
  bindNoteHover(el, pv, task) {
    if (!import_obsidian.Platform.isDesktop || !getNoteHoverPreview(this.plugin.settings))
      return;
    el.dataset.tlbNoteRow = "1";
    this.noteRows.set(el, { pv, task });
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
  openTaskNote(pv, task, startInEdit = false) {
    if (!pv.file) {
      new import_obsidian.Notice("该任务没有关联笔记，无法编辑备注");
      return;
    }
    new TaskNoteModal(this.app, this.plugin, task.text || "（空清单项）", task.notes.slice(), async (lines) => {
      const raw = pv.text.split(/\r?\n/)[task.line] || "";
      const applied = applyNoteLines(pv.text, task.line, task.noteLines, lines, noteFallbackPrefix(raw));
      if (applied.text === pv.text)
        return;
      try {
        await this.app.vault.modify(pv.file, applied.text);
      } catch (_e) {
        new import_obsidian.Notice("写回笔记失败：" + pv.file.basename);
        return;
      }
      pv.text = applied.text;
      task.noteLines = applied.lines;
      task.notes = lines.slice();
      clearDocCache(pv.file.path);
      await this.plugin.refreshViews();
    }, startInEdit).open();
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
    const isNoteLine = (s) => !!s && /^\s*>/.test(s);
    if (asChild) {
      newIndent = indent + unit;
      while (at < lines.length && isNoteLine(lines[at]))
        at += 1;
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
    let insertAt = at;
    if (at > 0 && isNoteLine(full[at - 1])) {
      if (full[at] !== void 0 && full[at].trim() === "") {
        insertAt = at + 1;
      } else {
        full.splice(at, 0, "");
        insertAt = at + 1;
      }
    }
    full.splice(insertAt, 0, newIndent + "- [ ] ");
    if (pv.file)
      rememberManualEmpty(pv.file.path, insertAt);
    try {
      await this.app.vault.modify(pv.file, full.join(nl));
    } catch (_e) {
      new import_obsidian.Notice("写回笔记失败：" + pv.file.basename);
      return;
    }
    pv.text = full.join(nl);
    clearDocCache(pv.file.path);
    this.pendingEdit = { id, line: insertAt };
    this.previews.clear();
    await this.plugin.refreshViews();
  }
  async collectAggregateSources(root) {
    const out = [];
    const walk = async (item) => {
      const pv = await this.previewFor(item);
      if (pv.file && pv.tasks.length) {
        out.push({ ownerId: item.id, ownerName: displayName(item) || pv.file.basename, pv });
      }
      for (const child of item.children || [])
        await walk(child);
    };
    await walk(root);
    return out;
  }
  drawPreview(tbody, id, pv, sources) {
    const paneRow = tbody.createEl("tr", { cls: "tlb-preview-row" });
    const cell = paneRow.createEl("td", { cls: "tlb-preview-cell" });
    cell.setAttribute("colspan", "4");
    const box = cell.createDiv({ cls: "tlb-preview" });
    const head = box.createDiv({ cls: "tlb-preview-head" });
    const paintHead = (done, total) => {
      head.empty();
      const v = pct(done, total);
      head.createEl("span", { cls: "tlb-preview-stat", text: done + "/" + total });
      const capsule = head.createDiv({ cls: "tlb-capsule" });
      const track = capsule.createDiv({ cls: "tlb-track" });
      track.createDiv({ cls: "tlb-seg tlb-done" }).style.width = v + "%";
      track.createDiv({ cls: "tlb-seg tlb-todo" }).style.width = 100 - v + "%";
      head.createEl("span", { cls: "tlb-pct", text: v + "%" });
      const src = head.createEl("span", { cls: "tlb-preview-src", text: pv.file ? pv.file.basename : "无关联笔记" });
      src.title = pv.file ? pv.file.path : "";
      const close = head.createEl("button", { cls: "tlb-op", text: "收起", title: "收起" });
      close.onclick = () => this.toggleExpand(id);
    };
    const hasAggregate = !!(sources && sources.some((src) => src.pv.tasks.length));
    if (!pv.tasks.length && !hasAggregate) {
      paintHead(0, 0);
      box.createDiv({
        cls: "tlb-hint",
        text: pv.file ? "该范围内没有清单任务。" : "找不到关联笔记，或该行为手工行。"
      });
      return;
    }
    const list = box.createDiv({ cls: "tlb-task-list" });
    const flat = [];
    flattenTasks(pv.tasks, "", flat);
    const owned = flat.map((f) => ({ ...f, ownerId: id, ownerName: pv.file ? pv.file.basename : "", ownerPv: pv }));
    if (sources && sources.length) {
      const keyOf = (o) => (o.ownerPv.file ? o.ownerPv.file.path : "link:" + o.ownerPv.link) + "#" + o.task.line;
      const seen = new Set(owned.map(keyOf));
      for (const src of sources) {
        if (src.ownerId === id)
          continue;
        const sub = [];
        flattenTasks(src.pv.tasks, "", sub);
        for (const f of sub) {
          const o = { ...f, ownerId: src.ownerId, ownerName: src.ownerName, ownerPv: src.pv };
          const k = keyOf(o);
          if (seen.has(k))
            continue;
          seen.add(k);
          owned.push(o);
        }
      }
    }
    const flatOwned = owned;
    const totalDone = owned.reduce((n, o) => n + (o.task.done ? 1 : 0), 0);
    paintHead(totalDone, owned.length);
    const pe = this.pendingEdit;
    if (pe && pe.id === id && pv.file && !flat.some((f) => f.task.line === pe.line)) {
      const raw = pv.text.split(/\r?\n/)[pe.line] || "";
      const m = /^\s*-\s*\[([ xX\/\-?>!])\]\s*(.*)$/.exec(raw);
      if (m) {
        owned.push({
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
          no: String(owned.length + 1),
          ownerId: id,
          ownerName: pv.file ? pv.file.basename : "",
          ownerPv: pv
        });
      }
    }
    const ranks = /* @__PURE__ */ new Map();
    for (const o of owned) {
      if (ranks.has(o.ownerId))
        continue;
      const rank = /* @__PURE__ */ new Map();
      getTaskOrder(this.plugin.settings, o.ownerId).forEach((ln, i) => rank.set(ln, i));
      ranks.set(o.ownerId, rank);
    }
    if ([...ranks.values()].some((r) => r.size)) {
      const ownerIndex = /* @__PURE__ */ new Map();
      for (const o of owned)
        if (!ownerIndex.has(o.ownerId))
          ownerIndex.set(o.ownerId, ownerIndex.size);
      owned.sort((a, b) => {
        const oa = ownerIndex.get(a.ownerId);
        const ob = ownerIndex.get(b.ownerId);
        if (oa !== ob)
          return oa - ob;
        const ra0 = ranks.get(a.ownerId);
        const rb0 = ranks.get(b.ownerId);
        const ra = ra0.has(a.task.line) ? ra0.get(a.task.line) : Number.MAX_SAFE_INTEGER;
        const rb = rb0.has(b.task.line) ? rb0.get(b.task.line) : Number.MAX_SAFE_INTEGER;
        return ra - rb;
      });
    }
    if (getSortDoneLast(this.plugin.settings)) {
      owned.sort((a, b) => Number(a.task.done) - Number(b.task.done));
    }
    const hideDone = getHideCompleted(this.plugin.settings);
    const visibleCount = hideDone ? owned.filter((o) => !o.task.done).length : owned.length;
    if (hideDone && owned.length > 0 && visibleCount === 0) {
      list.createDiv({ cls: "tlb-hint", text: "全部任务已完成（已隐藏）。" });
    }
    const persistOrder = async () => {
      const byOwner = /* @__PURE__ */ new Map();
      for (const o of owned) {
        const arr = byOwner.get(o.ownerId) || [];
        arr.push(o.task.line);
        byOwner.set(o.ownerId, arr);
      }
      for (const [oid, lines] of byOwner)
        setTaskOrder(this.plugin.settings, oid, lines);
      await this.plugin.save();
    };
    const parseDragTask = (raw) => {
      if (!raw)
        return null;
      const at = raw.indexOf(":");
      if (at < 0) {
        const n = Number(raw);
        return Number.isFinite(n) ? { owner: id, line: n } : null;
      }
      const owner = raw.slice(0, at);
      const line2 = Number(raw.slice(at + 1));
      return Number.isFinite(line2) ? { owner, line: line2 } : null;
    };
    for (const o of owned) {
      const { task: t, no, ownerId: oid, ownerPv: opv, ownerName: oname } = o;
      const revealed = !!(this.revealLine && this.revealLine.id === oid && this.revealLine.line === t.line);
      if (hideDone && t.done && !revealed)
        continue;
      const autoEdit = !!(pe && pe.id === oid && t.line === pe.line);
      if (autoEdit)
        this.pendingEdit = null;
      const line2 = list.createDiv({ cls: "tlb-task-row" });
      line2.dataset.line = String(t.line);
      line2.dataset.project = oid;
      line2.dataset.taskText = String(t.text || "");
      if (revealed) {
        line2.addClass("tlb-task-flash");
        this.flashOff(line2);
      }
      const ref = oid + ":" + t.line;
      const grip = line2.createEl("span", { cls: "tlb-grip tlb-task-grip", text: "⠿" });
      grip.setAttribute("title", "拖动调整执行顺序（只改本看板，不动原笔记）");
      line2.setAttribute("draggable", "true");
      const dropTask = async (fromStr, toStr) => {
        const from = parseDragTask(fromStr);
        const target = parseDragTask(toStr);
        if (!from || !target || !from.owner || !target.owner)
          return;
        if (from.owner !== target.owner) {
          new import_obsidian.Notice("汇总视图中只能在同一来源项目的任务之间调序。");
          return;
        }
        const idx = owned.findIndex((f) => f.ownerId === from.owner && f.task.line === from.line);
        const to = owned.findIndex((f) => f.ownerId === target.owner && f.task.line === target.line);
        if (idx < 0 || to < 0 || idx === to)
          return;
        const [moved] = owned.splice(idx, 1);
        owned.splice(to, 0, moved);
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
          e.dataTransfer.setData("text/plain", ref);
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
        await dropTask(e.dataTransfer ? e.dataTransfer.getData("text/plain") : "", ref);
      };
      attachTouchDrag(grip, line2, ".tlb-task-row", "tlb-task-drop-target", () => ref, (el) => {
        const node = el;
        return node.dataset.project ? node.dataset.project + ":" + (node.dataset.line || "") : node.dataset.line || "";
      }, dropTask);
      line2.createEl("span", { cls: "tlb-task-num", text: compactNumber(no) });
      const cb = line2.createEl("input", { type: "checkbox" });
      cb.checked = t.done;
      cb.onclick = async (e) => {
        e.stopPropagation();
        await toggleTask(this.app, opv, t, cb.checked);
        await this.render();
      };
      const isEmpty = !t.text.trim();
      const text = line2.createEl("span", { cls: "tlb-task-text" + (isEmpty ? " tlb-task-empty" : "") });
      renderRichText(text, t.text);
      if (oid !== id)
        line2.createEl("span", { cls: "tlb-task-source", text: "← " + oname });
      if (isEmpty) {
        text.createSpan({ cls: "tlb-task-empty-ph", text: "（空清单项，点击填写）" });
      }
      text.title = "点击编辑；Ctrl/Cmd+点击跳到源笔记该行（0.3.8）";
      text.onclick = (e) => {
        e.stopPropagation();
        if (e.ctrlKey || e.metaKey) {
          void this.jumpToTask(opv, t);
          return;
        }
        this.beginEdit(text, opv, t);
      };
      this.bindNoteHover(line2, opv, t);
      if (autoEdit)
        this.beginEdit(text, opv, t);
      line2.oncontextmenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const menu = new import_obsidian.Menu(this.app);
        menu.addItem((item) => item.setTitle("浏览备注").setIcon("menu").onClick(() => this.openTaskNote(opv, t)));
        menu.addItem((item) => item.setTitle("任务导出到笔记…").setIcon("file-output").onClick(() => this.exportTask(opv, t, oid)));
        menu.addItem((item) => item.setTitle("插入任务（同级）").setIcon("plus").onClick(() => void this.insertTask(opv, t, false, oid)));
        menu.addItem((item) => item.setTitle("插入子任务（下一级）").setIcon("indent").onClick(() => void this.insertTask(opv, t, true, oid)));
        const pinned = isPinned(this.plugin.settings, oid, t.line);
        menu.addItem((item) => item.setTitle(pinned ? "取消置顶（移出汇总）" : "置顶到汇总").setIcon(pinned ? "x" : "pin").onClick(() => {
          if (pinned)
            unpinTask(this.plugin.settings, oid, t.line);
          else
            pinTask(this.plugin.settings, oid, t.line, t.text);
          void this.plugin.save().then(() => this.render());
        }));
        menu.addItem((item2) => item2.setTitle("折叠全部项目和任务").setIcon("chevrons-down-up").onClick(() => void this.plugin.toggleAllPanels()));
        const taskCopyName = t.text || "任务";
        this.addRefMenuItems(menu, oid + ":" + t.line, { link: this.boardUri(oid, t.line, taskCopyName), text: taskCopyName }, "任务");
        menu.showAtMouseEvent(e);
      };
      const noteBtn = line2.createEl("button", {
        cls: "tlb-task-op tlb-task-note",
        text: "☰",
        title: "浏览/编辑任务备注（gogoga 格式）"
      });
      noteBtn.onclick = (e) => {
        e.stopPropagation();
        this.openTaskNote(opv, t);
      };
      const jump = line2.createEl("button", { cls: "tlb-task-op tlb-task-jump", text: "↗", title: "跳到源笔记该任务行" });
      jump.onclick = (e) => {
        e.stopPropagation();
        void this.jumpToTask(opv, t);
      };
      const taskRefs = getRefLinks(this.plugin.settings).filter((r) => r.anchor === oid + ":" + t.line);
      for (const ref2 of taskRefs) {
        const rline = list.createDiv({ cls: "tlb-task-row tlb-ref-task" });
        rline.dataset.ref = ref2.id;
        rline.createEl("span", { cls: "tlb-num", text: "🔗" });
        const rtext = rline.createEl("span", { cls: "tlb-task-text", text: ref2.text || ref2.link });
        rtext.title = ref2.link + "（Ctrl+点击跳转；不可编辑、不可勾选，右键可删除）";
        rline.onclick = (ev) => {
          if (ev.ctrlKey || ev.metaKey) {
            ev.preventDefault();
            void this.jumpTo(ref2.link);
          }
        };
        rline.oncontextmenu = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const menu = new import_obsidian.Menu(this.app);
          menu.addItem((mi) => mi.setTitle("删除该关联").setIcon("x").onClick(() => {
            removeRefLink(this.plugin.settings, ref2.id);
            void this.plugin.save().then(() => this.render());
          }));
          menu.addItem((mi) => mi.setTitle("返回前一位置").setIcon("undo-2").onClick(() => void this.goBack()));
          menu.showAtMouseEvent(ev);
        };
      }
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
  const tree = taskHeadingTree(text, file.basename, getEmptyTaskMode(settings) === "exclude");
  const build = (nodes) => nodes.map((n) => {
    const child = newProject(n.title, n.link, true);
    child.children = build(n.children);
    return child;
  });
  setAutoChildren(item, build(tree));
}
async function rederiveHeadingChildren(app, item, settings) {
  const sub = parseLink(item.link);
  if (!sub || !sub.path || sub.heading || sub.block)
    return false;
  const file = fileFor(app, sub.path, "");
  if (!file)
    return false;
  let text = "";
  try {
    text = await app.vault.cachedRead(file);
  } catch (_e) {
    return false;
  }
  const build = (nodes) => nodes.map((n) => {
    const child = newProject(n.title, n.link, true);
    child.children = build(n.children);
    return child;
  });
  const rootId = item.id;
  const hide = settings ? getHideDeleted(settings) : true;
  const pruneMemory = (nodes, chain) => {
    const out = [];
    for (const n of nodes) {
      const next = chain.concat([n.link]);
      if (hide && settings && isAutoDeleted(settings, rootId, next))
        continue;
      out.push({ ...n, children: pruneMemory(n.children, next) });
    }
    return out;
  };
  const fresh = pruneMemory(build(taskHeadingTree(text, file.basename, getEmptyTaskMode(settings) === "exclude")), []);
  const oldAuto = item.children.filter((c) => c.auto);
  const sameShape = (a, b) => a.length === b.length && a.every((x, i) => x.name === b[i].name && x.link === b[i].link && sameShape(x.children, b[i].children.filter((c) => c.auto)));
  if (sameShape(fresh, oldAuto))
    return false;
  const pool = /* @__PURE__ */ new Map();
  const collectPool = (list) => {
    for (const o of list) {
      if (o.auto) {
        const arr = pool.get(o.link) || [];
        arr.push(o);
        pool.set(o.link, arr);
      }
      collectPool(o.children.filter((c) => c.auto));
    }
  };
  collectPool(oldAuto);
  const merge = (freshNodes) => freshNodes.map((n) => {
    const arr = pool.get(n.link);
    const old = arr && arr.length ? arr.shift() : null;
    if (old) {
      const manual2 = old.children.filter((c) => !c.auto);
      old.children = merge(n.children).concat(manual2);
      return old;
    }
    const child = newProject(n.name, n.link, true);
    child.children = merge(n.children);
    return child;
  });
  const merged = merge(fresh);
  const manual = item.children.filter((c) => !c.auto);
  item.children = merged.concat(manual);
  return true;
}
function forgetDeletionFor(settings, item) {
  if (!item.link)
    return;
  const chain = [item.link];
  const guard = /* @__PURE__ */ new Set();
  let pid = findParentId(settings, item.id);
  let cur = pid ? findItem(settings, pid) : null;
  let rootId = null;
  while (cur && !guard.has(cur.id)) {
    guard.add(cur.id);
    const sub = cur.link ? parseLink(cur.link) : null;
    if (sub && sub.path && !sub.heading && !sub.block) {
      rootId = cur.id;
      break;
    }
    chain.unshift(cur.link);
    const npid = findParentId(settings, cur.id);
    cur = npid ? findItem(settings, npid) : null;
  }
  if (rootId)
    forgetAutoDeletion(settings, rootId, chain);
}
async function applyProjectLinks(plugin, app, id, parentId, data) {
  const settings = plugin.settings;
  const existed = id ? findItem(settings, id) : null;
  const oldLink = existed ? existed.link : "";
  if (id)
    updateProject(settings, id, data);
  const item = id ? findItem(settings, id) : addProject(settings, data, parentId);
  if (!item)
    return;
  if (existed && getDeleteChildrenOnLinkRemove(settings)) {
    const oldT = noteTargetsOf(oldLink);
    const newT = noteTargetsOf(item.link);
    for (const t of oldT) {
      if (newT.has(t))
        continue;
      item.children = item.children.filter((c) => !(c.auto && noteTargetOf(c.link) === t));
    }
  }
  const links = parseLinks(data.link);
  if (links.length > 1) {
    const expand = getExpandHeadings(settings);
    const kept = [];
    for (const link of links) {
      const target = noteTargetOf(link);
      const existing = item.children.find((c) => c.auto && noteTargetOf(c.link) === target);
      if (existing) {
        existing.link = link;
        if (expand)
          await rederiveHeadingChildren(app, existing, settings);
        kept.push(existing);
      } else {
        const child = newProject("", link, true);
        item.children.push(child);
        await expandHeadingsFor(app, settings, child);
        kept.push(child);
      }
    }
    const manual = item.children.filter((c) => !c.auto);
    item.children = kept.concat(manual);
  } else if (getExpandHeadings(settings)) {
    await rederiveHeadingChildren(app, item, settings);
  }
  forgetDeletionFor(settings, item);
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
    let fontSizeInput = null;
    let fontSizeSlider = null;
    const applyFontSize = async (raw) => {
      const n = Math.max(12, Math.min(24, Math.round(Number(raw) || 14)));
      this.plugin.settings.fontSize = n;
      if (fontSizeInput)
        fontSizeInput.value = String(n);
      if (fontSizeSlider)
        fontSizeSlider.value = String(n);
      await this.plugin.save();
      await this.plugin.refreshViews();
    };
    const fontSetting = new import_obsidian.Setting(containerEl).setName("看板字体大小").setDesc("拖动滑条或直接输入数字（12–24 px），两处同步；改完立即生效。");
    fontSetting.addSlider((s2) => {
      s2.setLimits(12, 24, 1);
      s2.setValue(getFontSize(this.plugin.settings));
      s2.setDynamicTooltip();
      s2.onChange((v) => void applyFontSize(v));
      fontSizeSlider = s2.sliderEl;
      return s2;
    });
    fontSetting.addText((t) => {
      t.setPlaceholder("14");
      t.setValue(String(getFontSize(this.plugin.settings)));
      t.onChange((v) => void applyFontSize(v));
      fontSizeInput = t.inputEl;
      return t;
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
    new import_obsidian.Setting(containerEl).setName("隐藏已完成任务").setDesc("开启后，项目列表与置顶汇总里已勾选完成的任务不再显示，仅显示未完成任务（统计数字与进度条仍按全部任务计算）。开启时「自动排序：未完成优先」不可设置。").addToggle((t) => {
      t.setValue(getHideCompleted(this.plugin.settings));
      t.onChange(async (v) => {
        this.plugin.settings.hideCompleted = v;
        await this.plugin.save();
        this.display();
        await this.plugin.refreshViews();
      });
      return t;
    });
    const sortToggleDisabled = getHideCompleted(this.plugin.settings);
    const sortSetting = new import_obsidian.Setting(containerEl).setName("自动排序：未完成优先" + (sortToggleDisabled ? "（已被「隐藏已完成任务」停用）" : "")).setDesc("开启后未完成的任务显示在上方，已完成的归集到下方；两组内保留手动拖拽的顺序。").addToggle((t) => {
      t.setValue(getSortDoneLast(this.plugin.settings));
      if (sortToggleDisabled)
        t.setDisabled(true);
      t.onChange(async (v) => {
        this.plugin.settings.sortDoneLast = v;
        await this.plugin.save();
        await this.plugin.refreshViews();
      });
      return t;
    });
    if (sortToggleDisabled) {
      const se = sortSetting.settingEl;
      if (se)
        se.addClass("tlb-setting-disabled");
    }
    new import_obsidian.Setting(containerEl).setName("已删除任务不再显示").setDesc("开启后，手动删除过的派生子项目/任务会被记住（按项目分别记忆），刷新、重启或开关其它选项都不会重新出现；在对应项目里重新手工添加同名关联后恢复。关闭则刷新/重启时会重新派生显示。").addToggle((t) => {
      t.setValue(getHideDeleted(this.plugin.settings));
      t.onChange(async (v) => {
        this.plugin.settings.hideDeleted = v;
        await this.plugin.save();
        await this.plugin.refreshViews();
      });
      return t;
    });
    new import_obsidian.Setting(containerEl).setName("进度条：已完成颜色").setDesc("进度条左侧已完成部分的主色；浅/深条纹按同色自动生成，改后立即生效。").addColorPicker((picker) => {
      picker.setValue(getBarColorDone(this.plugin.settings));
      picker.onChange(async (value) => {
        this.plugin.settings.barColorDone = normalizeBarColor(value, DEFAULT_BAR_DONE);
        await this.plugin.save();
        await this.plugin.refreshViews();
      });
      return picker;
    });
    new import_obsidian.Setting(containerEl).setName("进度条：未完成颜色").setDesc("进度条右侧未完成部分的主色；浅/深条纹按同色自动生成，改后立即生效。").addColorPicker((picker) => {
      picker.setValue(getBarColorTodo(this.plugin.settings));
      picker.onChange(async (value) => {
        this.plugin.settings.barColorTodo = normalizeBarColor(value, DEFAULT_BAR_TODO);
        await this.plugin.save();
        await this.plugin.refreshViews();
      });
      return picker;
    });
    new import_obsidian.Setting(containerEl).setName("标题拆分为嵌套子项").setDesc("开启后：关联整篇笔记的项目/子项，会按笔记里的 Markdown 标题层级自动生成子项（# → 第一级子项，## → 其子项，依此类推）。清单任务在各子项内排序，不跨级；整项顺序仍可在项目列表里拖动。").addToggle((t) => {
      t.setValue(getExpandHeadings(this.plugin.settings));
      t.onChange(async (v) => {
        const s2 = this.plugin.settings;
        s2.expandHeadings = v;
        if (v) {
          const walk = async (list2) => {
            for (const it of list2) {
              try {
                await rederiveHeadingChildren(this.app, it, s2);
              } catch (_e) {
              }
              await walk(it.children);
            }
          };
          await walk(s2.projects);
        } else {
          collapseAutoChildren(s2);
          migrateNoteChildren(s2);
          s2.headingBefore = null;
        }
        await this.plugin.save();
        await this.plugin.refreshViews();
        this.display();
      });
      return t;
    });
    new import_obsidian.Setting(containerEl).setName("删除关联笔记双链后对应子项目删除").setDesc("开启后，编辑项目把某个 [[笔记]] 关联移除（或清空）时，该笔记派生的自动子项目会一并删除；手工添加的子项目不受影响。关闭则只改链接、子项目保留。").addToggle((t) => {
      t.setValue(getDeleteChildrenOnLinkRemove(this.plugin.settings));
      t.onChange(async (v) => {
        this.plugin.settings.deleteChildrenOnLinkRemove = v;
        await this.plugin.save();
        await this.plugin.refreshViews();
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
          this.plugin.rememberAutoDeletionFor(it);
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
        if (!file)
          return;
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
    new import_obsidian.Setting(containerEl).setName("自动同步备份").setDesc("打开后，按下面的分钟间隔把 data.json 备份到设置同步笔记（data.json → md）。关闭则完全不自动写入；反向同步已移除，笔记改名由插件监听自动维护关联。").addToggle((t) => {
      t.setValue(s.syncEnabled !== false);
      t.onChange(async (v) => {
        s.syncEnabled = v;
        await this.plugin.save();
        this.plugin.restartSyncTimer();
      });
    });
    new import_obsidian.Setting(containerEl).setName("备份间隔（分钟）").setDesc("手写输入一个正整数，例如 30 表示每 30 分钟自动备份一次。改动立即生效，无需重启。").addText((t) => {
      t.setValue(String(typeof s.syncMinutes === "number" && s.syncMinutes >= 1 ? Math.floor(s.syncMinutes) : 30));
      t.setPlaceholder("30");
      t.onChange(async (v) => {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 1)
          return;
        s.syncMinutes = Math.floor(n);
        await this.plugin.save();
        this.plugin.restartSyncTimer();
      });
      return t;
    });
    new import_obsidian.Setting(containerEl).setName("立即备份一次").setDesc("不等定时器，立刻把当前 data.json 写入设置同步笔记。").addButton((b) => b.setButtonText("立即写入同步笔记").onClick(async () => {
      await this.plugin.writeMirror(true);
    }));
    new import_obsidian.Setting(containerEl).setName("父级不汇总全部子任务").setDesc("开启后，展开父项目不再显示所有子项目任务合并的汇总清单（汇总A），只显示下面的子项目，展开子项目才有任务列表。关闭则在展开父项目时把父与所有后代任务合并为一张清单（标注来源，同一笔记同一行只出现一次，勾选/编辑仍写回各自源笔记）。").addToggle((t) => {
      t.setValue(getNoAggregateChildren(this.plugin.settings));
      t.onChange(async (v) => {
        this.plugin.settings.noAggregateChildren = v;
        await this.plugin.save();
        await this.plugin.refreshViews();
      });
      return t;
    });
    new import_obsidian.Setting(containerEl).setName("非展即收（同时只展开一个项目）").setDesc("开启后，展开某个项目的任务面板时，其它已展开的项目与置顶汇总会自动收起；适合逐项推进。").addToggle((t) => {
      t.setValue(getExclusiveExpand(this.plugin.settings));
      t.onChange(async (v) => {
        this.plugin.settings.exclusiveExpand = v;
        await this.plugin.save();
        await this.plugin.refreshViews();
      });
      return t;
    });
    new import_obsidian.Setting(containerEl).setName("任务笔记与任务项关联").setDesc("开启后，在看板与源笔记左右分屏时，点击笔记里某个任务所在行，看板会自动展开并高亮对应任务。看板工具栏的「关联」按钮是同一开关的快捷切换（0.3.4 起）。").addToggle((t) => {
      t.setValue(getLinkNoteTask(this.plugin.settings));
      t.onChange(async (v) => {
        this.plugin.settings.linkNoteTask = v;
        await this.plugin.save();
        await this.plugin.refreshViews();
      });
      return t;
    });
    new import_obsidian.Setting(containerEl).setName("备注快速预览").setDesc("桌面端专用（0.3.8）：按住 Ctrl（或 Cmd）并把鼠标悬停在任务行上，弹出悬浮小窗显示该任务的备注内容；鼠标移入悬浮窗后双击即进入备注编辑状态。移动端不支持此操作，仍通过任务行的 ☰ 按钮预览/编辑备注。").addToggle((t) => {
      t.setValue(getNoteHoverPreview(this.plugin.settings));
      t.onChange(async (v) => {
        this.plugin.settings.noteHoverPreview = v;
        await this.plugin.save();
        await this.plugin.refreshViews();
      });
      return t;
    });
    new import_obsidian.Setting(containerEl).setName("顶部按钮图标显示").setDesc("开启后（0.3.8），看板顶部工具栏的「添加项目 / 刷新 / 设置 / 折叠全部 / 关联」按钮只显示图标不显示文字（悬停查看提示，「关联」开关用图标状态区分开/关），在手机等窄屏上节省显示空间。").addToggle((t) => {
      t.setValue(getToolbarIconOnly(this.plugin.settings));
      t.onChange(async (v) => {
        this.plugin.settings.toolbarIconOnly = v;
        await this.plugin.save();
        await this.plugin.refreshViews();
      });
      return t;
    });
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
    this.refreshScheduledAt = 0;
    this.syncTimer = null;
    this.navHistory = [];
    this.collapseFabText = "⇱";
    this.mirrorWriting = false;
  }
  async onload() {
    try {
      this.settings = normalizeSettings(await this.loadData());
    } catch (_e) {
      this.settings = makeSettings();
    }
    this.registerView(VIEW_TYPE, (leaf) => new BoardView(leaf, this));
    this.registerObsidianProtocolHandler("tlp-jump", (params) => void this.openBoardAndFocus(params));
    this.addCommand({
      id: "open",
      name: "打开任务看板（新标签页）",
      callback: () => {
        void this.openBoard();
      }
    });
    this.addCommand({
      id: "toggle-all-panels",
      name: "折叠/展开全部项目和任务",
      callback: () => {
        void this.toggleAllPanels();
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
    if (!getExpandHeadings(this.settings) && migrateNoteChildren(this.settings)) {
      void this.saveData(this.settings);
    }
    if (getExpandHeadings(this.settings)) {
      void this.rederiveHeadingTrees().then(async (changed) => {
        if (!changed)
          return;
        await this.saveData(this.settings);
        await this.refreshViews();
      });
    }
    const dropped = pruneDeleted(this.settings);
    if (dropped)
      void this.saveData(this.settings);
    this.restartSyncTimer();
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (!(file instanceof import_obsidian.TFile) || file.extension !== "md")
        return;
      if (isSyncNotePath(file.path, this.settings))
        return;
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
    this.registerDomEvent(docBody(), "click", (ev) => {
      if (!getLinkNoteTask(this.settings))
        return;
      void this.revealFromNoteClick(ev.target);
    });
  }
  async revealFromNoteClick(target) {
    if (!target || typeof target.closest !== "function")
      return false;
    const inEditor = !!target.closest(".cm-editor, .markdown-source-view");
    const inReading = !!target.closest(".markdown-reading-view, .markdown-preview-view");
    if (!inEditor && !inReading)
      return false;
    const ws = this.app.workspace;
    const leafEl = target.closest(".workspace-leaf");
    const leaves = typeof ws.getLeavesOfType === "function" ? ws.getLeavesOfType("markdown") || [] : [];
    const leaf = leaves.find((l) => l && l.containerEl === leafEl);
    let file = leaf && leaf.view && leaf.view.file || null;
    if (!file && typeof ws.getActiveFile === "function")
      file = ws.getActiveFile();
    if (!file || file.extension !== "md")
      return false;
    let near = null;
    let clicked = "";
    if (inEditor) {
      const view = typeof ws.getActiveViewOfType === "function" && import_obsidian.MarkdownView ? ws.getActiveViewOfType(import_obsidian.MarkdownView) : null;
      const editor = view && view.editor;
      if (editor && typeof editor.getCursor === "function") {
        const cursor = editor.getCursor("head");
        if (cursor && typeof cursor.line === "number")
          near = cursor.line;
      }
      const lineEl = target.closest(".cm-line");
      clicked = lineEl ? lineEl.textContent || "" : "";
    } else {
      const node = target.closest("li, p, h1, h2, h3, h4, h5, h6, .cm-line");
      clicked = node ? node.textContent || "" : target.textContent || "";
    }
    const path = file.path;
    const raw = await this.app.vault.cachedRead(file);
    const at = matchNoteLineByText(String(raw).split(/\r?\n/), clicked, near);
    let revealed = false;
    if (at !== null) {
      const results = await Promise.all(this.boardViews().map((v) => v.revealNoteLine(path, at, clicked)));
      revealed = results.some(Boolean);
    }
    if (!revealed && clicked) {
      const results = await Promise.all(this.boardViews().map((v) => v.revealNoteText(clicked, path)));
      revealed = results.some(Boolean);
    }
    return revealed;
  }
  async rederiveHeadingTrees() {
    let changed = false;
    if (!getExpandHeadings(this.settings))
      return changed;
    const walk = async (list) => {
      for (const it of list) {
        if (it.link) {
          try {
            changed = await rederiveHeadingChildren(this.app, it, this.settings) || changed;
          } catch (_e) {
          }
        }
        await walk(it.children || []);
      }
    };
    await walk(this.settings.projects);
    return changed;
  }
  async autoRederiveGrownNotes(path) {
    if (!getExpandHeadings(this.settings))
      return false;
    let changed = false;
    const walk = async (list) => {
      for (const it of list) {
        if (it.link) {
          const sub = parseLink(it.link);
          if (sub && sub.path && !sub.heading && !sub.block) {
            const file = fileFor(this.app, sub.path, "");
            if (file && file.path === path) {
              if (!(it.children || []).some((c) => c.auto)) {
                let text = "";
                try {
                  text = await this.app.vault.cachedRead(file);
                } catch (_e) {
                  text = "";
                }
                if (text) {
                  const lineCount = text.split(/\r?\n/).length;
                  const { total } = countTasks(tasksInRange(parseOutline(text).root, 0, lineCount));
                  if (total > 3) {
                    try {
                      changed = await rederiveHeadingChildren(this.app, it, this.settings) || changed;
                    } catch (_e) {
                    }
                  }
                }
              } else {
                try {
                  changed = await rederiveHeadingChildren(this.app, it, this.settings) || changed;
                } catch (_e) {
                }
              }
            }
          }
        }
        await walk(it.children || []);
      }
    };
    await walk(this.settings.projects);
    return changed;
  }
  rememberAutoDeletionFor(item) {
    if (!item.auto || !item.link)
      return;
    const chain = [item.link];
    const guard = /* @__PURE__ */ new Set();
    let pid = findParentId(this.settings, item.id);
    let cur = pid ? findItem(this.settings, pid) : null;
    let rootId = null;
    while (cur && !guard.has(cur.id)) {
      guard.add(cur.id);
      const sub = cur.link ? parseLink(cur.link) : null;
      if (sub && sub.path && !sub.heading && !sub.block) {
        rootId = cur.id;
        break;
      }
      chain.unshift(cur.link);
      const npid = findParentId(this.settings, cur.id);
      cur = npid ? findItem(this.settings, npid) : null;
    }
    if (rootId)
      rememberAutoDeletion(this.settings, rootId, chain);
  }
  restartSyncTimer() {
    if (this.syncTimer !== null) {
      window.clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.settings.syncEnabled === false)
      return;
    const mins = typeof this.settings.syncMinutes === "number" && this.settings.syncMinutes >= 1 ? Math.floor(this.settings.syncMinutes) : 30;
    this.syncTimer = window.setInterval(() => {
      void this.writeMirror(false);
    }, mins * 60 * 1e3);
  }
  boardViews() {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE) || [];
    return leaves.map((leaf) => leaf.view).filter((v) => v instanceof BoardView);
  }
  async toggleAllPanels() {
    const views = this.boardViews();
    let anyOpen = views.some((v) => v.hasOpenPanels());
    const walk = (list) => {
      for (const it of list) {
        if (!it.collapsed)
          anyOpen = true;
        walk(it.children || []);
      }
    };
    walk(this.settings.projects);
    if (anyOpen) {
      for (const v of views)
        v.collapseAll();
      this.collapseFabText = "⇲";
      new import_obsidian.Notice("已折叠全部项目和任务");
    } else {
      for (const v of views)
        v.expandAll();
      this.collapseFabText = "⇱";
      new import_obsidian.Notice("已展开全部项目");
    }
    await this.save();
    for (const v of views)
      await v.render();
  }
  onunload() {
    if (this.timer !== null)
      window.clearTimeout(this.timer);
    if (this.syncTimer !== null) {
      window.clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
  }
  async save() {
    await this.saveData(this.settings);
  }
  async writeMirror(interactive = true) {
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
      if (interactive)
        new import_obsidian.Notice("已写入同步笔记：" + file.path);
      return true;
    } catch (e) {
      new import_obsidian.Notice("写入同步笔记失败：" + (e instanceof Error ? e.message : String(e)));
      return false;
    } finally {
      this.mirrorWriting = false;
    }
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
    const now = Date.now();
    if (this.timer !== null && now - this.refreshScheduledAt >= 2e3) {
    } else if (this.timer !== null) {
      window.clearTimeout(this.timer);
    } else {
      this.refreshScheduledAt = now;
    }
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void (async () => {
        const grew = await this.autoRederiveGrownNotes(path);
        if (grew)
          await this.save();
        await this.refreshViews();
      })();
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
  async openBoardAndFocus(params) {
    const pid = String(params.project || "");
    const lineN = Number(params.line !== void 0 ? params.line : -1);
    const name = String(params.name || "");
    if (!pid) {
      new import_obsidian.Notice("看板跳转链接缺少项目参数");
      return;
    }
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0] || null;
    if (!leaf) {
      await this.openBoard();
      leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0] || null;
    }
    if (!leaf) {
      new import_obsidian.Notice("打不开任务看板");
      return;
    }
    this.app.workspace.revealLeaf(leaf);
    const view = leaf.view;
    if (view instanceof BoardView)
      await view.focusFromLink(pid, Number.isFinite(lineN) ? lineN : -1, name);
  }
};

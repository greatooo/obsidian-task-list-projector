/**
 * TaskList / core.ts  —  v0.0.1
 * ------------------------------------------------------------------
 * Pure logic only: no Obsidian / DOM imports, so the whole module can be
 * bundled for Node-side regression tests (see build.js + test_core.cjs).
 *
 *   outline   trimmed copy of 9go parser.ts (gogoga-mindmap convention)
 *   markers   gogoga `%%...%%` markers (same vocabulary as the plugin)
 *   dates     Tasks emoji / Dataview inline fields / CardBoard @tags
 *   tasks     collect task items from a heading range / block / whole note
 *   rows      one row per source: 12 columns, auto values + overrides
 *   config    board config (frontmatter `tasklist:` key) read / write
 *   version   +0.0.1 each release, decimal carry (0.0.9 -> 0.1.0)
 */

// ================================================================== //
// outline  (gogoga-mindmap convention, trimmed from 9go parser.ts)
// ================================================================== //

export interface OutlineNode {
  id: string;
  title: string;
  /** raw text after the bullet / heading marks */
  raw: string;
  level: number;
  /** 0-based line index in the FULL file (frontmatter included) */
  line: number;
  notes: string[];
  /** 0-based source line for each entry in `notes` (same order). */
  noteLines: number[];
  children: OutlineNode[];
  parent: OutlineNode | null;
}

export interface Outline {
  root: OutlineNode;
  fileTitle: string;
  headingCount: number;
  listCount: number;
}

/** Remove gogoga markers, block ids, wiki/markdown link syntax for display. */
export function cleanTitle(input: string): string {
  let s = String(input ?? "");
  s = s.replace(/%%[\s\S]*?%%/g, "");
  s = s.replace(/\s+\^[A-Za-z0-9_-]+\s*$/g, "");
  s = s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, (_m, _target, alias) => alias);
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_m, inner: string) => {
    const parts = inner.split("|")[0].split("#");
    const name = parts[0] || parts[1] || "";
    return (name.split("/").pop() || name).trim();
  });
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  s = s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/__([^_]+)__/g, "$1");
  s = s.replace(/`([^`]+)`/g, "$1");
  return s.replace(/\s+/g, " ").trim();
}

/** Strip callout prefixes and inline markers from a note line. */
export function cleanNote(input: string): string {
  let s = String(input ?? "");
  s = s.replace(/^\s*>\s?/, "");
  if (/^\s*\[!note\]/i.test(s)) return "";
  s = s.replace(/%%[\s\S]*?%%/g, "");
  s = s.replace(/\s+\^[A-Za-z0-9_-]+\s*$/g, "");
  s = s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, (_m, _t, a) => a);
  s = s.replace(/\[\[([^\]]+)\]\]/g, (_m, inner: string) => {
    const parts = inner.split("|")[0].split("#");
    const name = parts[0] || parts[1] || "";
    return name.split("/").pop() || name;
  });
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  return s.trim();
}

/** Leading whitespace -> logical indent units (Tab = 1, 2 spaces = 1). */
function indentOf(line: string): number {
  const m = /^([ \t]*)/.exec(line);
  if (!m) return 0;
  const ws = m[1];
  const tabs = (ws.match(/\t/g) || []).length;
  const spaces = (ws.match(/ /g) || []).length;
  return tabs + Math.floor(spaces / 2);
}

let seq = 0;
function newId(): string {
  seq += 1;
  return "n" + seq;
}

function makeNode(
  raw: string,
  level: number,
  line: number,
  parent: OutlineNode | null,
  titleOverride?: string
): OutlineNode {
  const node: OutlineNode = {
    id: newId(),
    title: titleOverride !== undefined ? titleOverride : cleanTitle(raw),
    raw,
    level,
    line,
    notes: [],
    noteLines: [],
    children: [],
    parent,
  };
  Object.defineProperty(node, "parent", {
    value: parent,
    enumerable: false,
    writable: true,
    configurable: true,
  });
  if (parent) parent.children.push(node);
  return node;
}

/** Number of lines the YAML frontmatter occupies (0 when there is none). */
export function frontmatterLineCount(lines: string[]): number {
  if (lines.length === 0 || lines[0].trim() !== "---") return 0;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trim() === "---" || lines[i].trim() === "...") return i + 1;
  }
  return 0;
}

export function parseOutline(text: string): Outline {
  seq = 0;
  const lines = text.split(/\r?\n/);
  const offset = frontmatterLineCount(lines);
  const fileTitle = "Untitled";
  const root = makeNode(fileTitle, 0, 0, null, fileTitle);
  let headingCount = 0;
  let listCount = 0;

  const headingStack: OutlineNode[] = [];
  const listStack: { indent: number; node: OutlineNode }[] = [];
  let lastNode: OutlineNode = root;
  let fence: string | null = null;

  for (let i = offset; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i;

    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const mark = fenceMatch[1][0];
      if (fence === null) fence = mark;
      else if (fence === mark) fence = null;
      continue;
    }
    if (fence !== null) continue;
    if (line.trim() === "") continue;
    if (/^\s*%%[\s\S]*%%\s*$/.test(line)) continue;

    const hm = /^(#{1,6})\s+(.*)$/.exec(line);
    if (hm) {
      const level = hm[1].length;
      const title = cleanTitle(hm[2]);
      let parent: OutlineNode = root;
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
      let parent: OutlineNode = root;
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

    // note line: gogoga convention, a paragraph after a node belongs to it
    const note = cleanNote(line);
    if (note.trim() !== "") {
      lastNode.notes.push(note);
      lastNode.noteLines.push(lineNo);
    }
  }

  return { root, fileTitle, headingCount, listCount };
}

/** Find a node by its absolute source line (root has line 0). */
export function findNodeByLine(root: OutlineNode, line: number): OutlineNode | null {
  if (root.line === line) return root;
  for (const c of root.children) {
    const hit = findNodeByLine(c, line);
    if (hit) return hit;
  }
  return null;
}

/** Deepest node whose line is at or before `line` (root as fallback). */
export function findNodeAtLine(root: OutlineNode, line: number): OutlineNode {
  const at = Math.max(0, Math.floor(Number(line) || 0));
  let best: OutlineNode = root;
  const walk = (n: OutlineNode): void => {
    if (n.line <= at && n.line >= best.line) best = n;
    for (const c of n.children) {
      if (c.line <= at) walk(c);
    }
  };
  walk(root);
  return best;
}

// ================================================================== //
// markers  (same vocabulary as gogoga-mindmap `%%...%%` comments)
//   one comment may hold several markers:  %%blue fold%%
//   callout "Text" / summary=2 "Text" / box "Title" carry a quoted text
// ================================================================== //

export interface TaskMarkers {
  color?: string;
  fold?: boolean;
  hide?: boolean;
  num?: boolean;
  width?: number;
  callout?: string;
  calloutColor?: string;
  summary?: string;
  box?: boolean;
  side?: "left" | "right";
}

export const COLOR_NAMES = [
  "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "gray",
];

const QUOTED_RE = /"[^"]*"/g;

function quotedText(inner: string, re: RegExp): string | undefined {
  const m = re.exec(inner);
  return m ? m[1].replace(/<br\s*\/?>/gi, " ") : undefined;
}

export function parseMarkers(raw: string): TaskMarkers {
  const m: TaskMarkers = {};
  const re = /%%([\s\S]*?)%%/g;
  let x: RegExpExecArray | null;
  while ((x = re.exec(raw)) !== null) {
    const inner = x[1].trim();
    const callout = quotedText(inner, /(?:^|\s)(?:callout|note)\s+"([^"]*)"/);
    if (callout !== undefined) m.callout = callout;
    const summary = quotedText(inner, /(?:^|\s)summary(?:=\d+)?\s+"([^"]*)"/);
    if (summary !== undefined) m.summary = summary;
    const tokens = inner.replace(QUOTED_RE, " ").split(/\s+/).filter(Boolean);
    for (const t of tokens) {
      if (COLOR_NAMES.indexOf(t) >= 0 || /^[0-9a-fA-F]{3,8}$/.test(t)) m.color = t;
      else if (t === "fold") m.fold = true;
      else if (t === "hide") m.hide = true;
      else if (t === "num") m.num = true;
      else if (t === "box" || /^box(=|$)/.test(t)) m.box = true;
      else if (t === "left" || t === "right") m.side = t;
      else if (/^w=(\d+)$/.test(t)) {
        const n = parseInt(t.slice(2), 10);
        if (Number.isFinite(n)) m.width = n;
      } else if (/^cc=/.test(t)) {
        m.calloutColor = t.slice(3);
      }
    }
  }
  return m;
}

// ================================================================== //
// dates  (Tasks emoji · Dataview inline fields · CardBoard @tags)
// ================================================================== //

export interface TaskDates {
  start?: string;
  scheduled?: string;
  due?: string;
  created?: string;
  done?: string;
}

function normDate(s: string): string {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (!m) return s;
  return m[1] + "-" + m[2].padStart(2, "0") + "-" + m[3].padStart(2, "0");
}

function pickDate(raw: string, res: RegExp[]): string | undefined {
  for (const re of res) {
    const m = re.exec(raw);
    if (m) return normDate(m[1]);
  }
  return undefined;
}

export function parseTaskDates(raw: string): TaskDates {
  return {
    start: pickDate(raw, [
      /🛫\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /\[(?:start|start_date|started)[^\]]*::\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /@(?:start|started)\((\d{4}-\d{1,2}-\d{1,2})/,
    ]),
    scheduled: pickDate(raw, [
      /⏳\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /\[(?:scheduled|schedule)[^\]]*::\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /@scheduled\((\d{4}-\d{1,2}-\d{1,2})/,
    ]),
    due: pickDate(raw, [
      /(?:📅|⏰)\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /\[(?:due|deadline|due_date|end)[^\]]*::\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /@(?:due|deadline)\((\d{4}-\d{1,2}-\d{1,2})/,
    ]),
    created: pickDate(raw, [
      /\[(?:created|date_created|created_date|date)[^\]]*::\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /@created\((\d{4}-\d{1,2}-\d{1,2})/,
    ]),
    done: pickDate(raw, [
      /✅\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /\[completion::\s*(\d{4}-\d{1,2}-\d{1,2})/,
      /@(?:done|completed)\((\d{4}-\d{1,2}-\d{1,2})/,
    ]),
  };
}

// ================================================================== //
// tasks
// ================================================================== //

export interface TaskItem {
  /** 0-based line index in the source file (frontmatter included) */
  line: number;
  done: boolean;
  /** raw status char inside the brackets */
  status: string;
  text: string;
  /** note lines under the task (gogoga convention) */
  notes: string[];
  /** 0-based source line for each entry in `notes` (same order). */
  noteLines: number[];
  markers: TaskMarkers;
  dates: TaskDates;
  children: TaskItem[];
}

/** `[ ]`, `[x]`, `[/]`, `[-]`, `[>]`, `[!]`, `[?]` right after the bullet */
const TASK_RE = /^\[([ xX\/\-?>!])\]\s*(.*)$/;

function toTask(node: OutlineNode): TaskItem | null {
  const m = TASK_RE.exec(node.raw);
  if (!m) return null;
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
    children: collectFrom(node.children),
  };
}

/**
 * Tasks among `nodes` and their descendants. A list item without a
 * checkbox is transparent: the tasks below it are lifted one level up.
 */
function collectFrom(nodes: OutlineNode[]): TaskItem[] {
  const out: TaskItem[] = [];
  for (const n of nodes) {
    const t = toTask(n);
    if (t) out.push(t);
    else out.push(...collectFrom(n.children));
  }
  return out;
}

function collectRange(node: OutlineNode, start: number, end: number): TaskItem[] {
  const out: TaskItem[] = [];
  for (const c of node.children) {
    if (c.line >= end) break;
    if (c.line >= start) out.push(...collectFrom([c]));
    else out.push(...collectRange(c, start, end));
  }
  return out;
}

/** Tasks inside a line range [start, end) of an outline. */
export function tasksInRange(root: OutlineNode, start: number, end: number): TaskItem[] {
  return collectRange(root, start, end);
}

/**
 * Tasks of a block: the node on the block line and all its descendants
 * (a task on the block line itself is counted). When the block id sits on
 * a paragraph / note line, only the tasks inside the block range count.
 */
export function tasksInBlock(root: OutlineNode, start: number, end: number): TaskItem[] {
  const node = findNodeByLine(root, start);
  if (node) return collectFrom([node]);
  const near = findNodeAtLine(root, start);
  const all = collectFrom(near.children);
  return all.filter((t) => t.line >= start && t.line < end);
}

/** Total / done counts over a nested task list (every item counts 1). */
export function countTasks(items: TaskItem[]): { total: number; done: number } {
  let total = 0;
  let done = 0;
  const walk = (list: TaskItem[]): void => {
    for (const t of list) {
      total += 1;
      if (t.done) done += 1;
      walk(t.children);
    }
  };
  walk(items);
  return { total, done };
}

export interface TaskDateRange {
  minStart?: string;
  maxDue?: string;
  maxDone?: string;
}

export function dateRangeOf(items: TaskItem[]): TaskDateRange {
  const out: TaskDateRange = {};
  const min = (a?: string, b?: string): string | undefined => (!a ? b : !b ? a : a < b ? a : b);
  const max = (a?: string, b?: string): string | undefined => (!a ? b : !b ? a : a > b ? a : b);
  const walk = (list: TaskItem[]): void => {
    for (const t of list) {
      out.minStart = min(out.minStart, t.dates.start || t.dates.scheduled || t.dates.created);
      out.maxDue = max(out.maxDue, t.dates.due);
      out.maxDone = max(out.maxDone, t.dates.done);
      walk(t.children);
    }
  };
  walk(items);
  return out;
}

// ================================================================== //
// link / range resolution
// ================================================================== //

export interface Subpath {
  /** note path as typed ("" = the board note itself) */
  path: string;
  heading?: string;
  block?: string;
  /** the link exactly as written in the config */
  link: string;
}

/**
 * `[[note#^id]]` / `note#heading` / `[[#heading]]` / `[text](note#heading)`
 * -> parts. Returns null for a malformed `#^` block link.
 */
export function parseLink(link: string): Subpath | null {
  const original = String(link ?? "").trim();
  if (!original) return { path: "", link: "" };
  if (/^self$/i.test(original)) return { path: "", link: "self" };
  let s = original;
  const md = /^\[\s*[^\]]*\]\(([^)]+)\)$/.exec(s);
  if (md) s = md[1].trim();
  if (s.startsWith("[[")) s = s.slice(2);
  const close = s.indexOf("]]");
  if (close >= 0) s = s.slice(0, close);
  if (s.includes("|")) s = s.split("|")[0].trim();
  const idx = s.indexOf("#");
  if (idx < 0) return { path: s.trim(), link: original };
  const path = s.slice(0, idx).trim();
  const sub = s.slice(idx + 1).trim();
  if (sub.startsWith("^")) {
    const id = sub.slice(1).trim();
    return id ? { path, block: id, link: original } : null;
  }
  return sub ? { path, heading: sub, link: original } : { path, link: original };
}

export type RangeError = "heading" | "block";

export interface SourceRange {
  kind: "note" | "heading" | "block";
  /** [start, end) as 0-based line indexes of the full file */
  start: number;
  end: number;
  level?: number;
  /** extra headings with the same name (the first one wins) */
  duplicates?: number;
}

export type RangeResult =
  | { ok: true; range: SourceRange }
  | { ok: false; error: RangeError };

/** Heading text as a link target: inline `%%…%%` markers and trailing `#`s removed. */
export function headingName(s: string): string {
  return s
    .replace(/%%[\s\S]*?%%/g, "")
    .replace(/\s+#+\s*$/, "")
    .trim();
}

/** Resolve a sub-path of a note to the line range it covers. */
export function resolveRange(text: string, sub: Subpath | null): RangeResult {
  const lines = text.split(/\r?\n/);
  const n = lines.length;
  if (!sub || (!sub.heading && !sub.block)) {
    return { ok: true, range: { kind: "note", start: 0, end: n } };
  }
  const heads: { line: number; level: number; text: string }[] = [];
  let blockLine = -1;
  let fence: string | null = null;
  for (let i = frontmatterLineCount(lines); i < n; i += 1) {
    const line = lines[i];
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (f) {
      const mark = f[1][0];
      if (fence === null) fence = mark;
      else if (fence === mark) fence = null;
      continue;
    }
    if (fence !== null) continue;
    if (sub.block) {
      const bm = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/.exec(line);
      if (bm && bm[1] === sub.block) {
        blockLine = i;
        break;
      }
      continue;
    }
    const hm = /^(#{1,6})\s+(.+)$/.exec(line);
    if (hm) heads.push({ line: i, level: hm[1].length, text: headingName(hm[2]) });
  }

  if (sub.block) {
    if (blockLine < 0) return { ok: false, error: "block" };
    const base = indentOf(lines[blockLine]);
    let end = blockLine + 1;
    while (end < n) {
      const l = lines[end];
      if (l.trim() === "" || /^\s/.test(l) || indentOf(l) > base) {
        end += 1;
        continue;
      }
      break;
    }
    while (end > blockLine + 1 && lines[end - 1].trim() === "") end -= 1;
    return { ok: true, range: { kind: "block", start: blockLine, end } };
  }

  // Both sides are normalised, so `[[note#Title %%fold%%]]` and `[[note#Title]]`
  // (what the add-source dialog writes) resolve to the same heading.
  const want = headingName(String(sub.heading));
  let hits = heads.filter((h) => h.text === want);
  if (!hits.length) hits = heads.filter((h) => h.text.toLowerCase() === want.toLowerCase());
  if (!hits.length) return { ok: false, error: "heading" };
  // 0.2.3: duplicate heading names (two "## 个人项目或任务") used to resolve
  // to the FIRST one even if it had no checklist, leaving a 0/0 child while
  // derivation had picked the populated one. Prefer the same-name heading
  // whose own section actually contains a checklist task.
  const sectionHasTask = (head: { line: number; level: number }): boolean => {
    let stop = n;
    for (const o of heads) {
      if (o.line > head.line && o.level <= head.level) { stop = o.line; break; }
    }
    for (let i = head.line + 1; i < stop; i += 1) {
      if (/^\s*[-*+]\s+\[[ xX\/\-?>!]\]/.test(lines[i])) return true;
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
      duplicates: hits.length - 1,
    },
  };
}

// ================================================================== //
// rows  —  one row per source, 12 columns
// ================================================================== //

export type Status = "none" | "todo" | "doing" | "done";

export const STATUS_LABELS: Record<Status, { zh: string; en: string }> = {
  none: { zh: "暂无任务", en: "No tasks" },
  todo: { zh: "未开始", en: "Not started" },
  doing: { zh: "进行中", en: "In progress" },
  done: { zh: "已完成", en: "Done" },
};

export function autoStatus(total: number, done: number): Status {
  if (total <= 0) return "none";
  if (done <= 0) return "todo";
  if (done >= total) return "done";
  return "doing";
}

/** A user-typed status back to its code (unknown text -> "doing"). */
export function statusOf(text: string): Status {
  const t = String(text ?? "").trim();
  for (const k of Object.keys(STATUS_LABELS) as Status[]) {
    const l = STATUS_LABELS[k];
    if (t === l.zh || t.toLowerCase() === l.en.toLowerCase()) return k;
  }
  return "doing";
}

export type ColumnKey =
  | "name" | "value" | "difficulty" | "status" | "type" | "owner"
  | "done" | "total" | "start" | "duration" | "due" | "progress";

export const COLUMN_KEYS: ColumnKey[] = [
  "name", "value", "difficulty", "status", "type", "owner",
  "done", "total", "start", "duration", "due", "progress",
];

export interface Column {
  key: ColumnKey;
  value: number | string;
  /** true when the value comes from a manual override in the config */
  manual: boolean;
  /** false for the two counted columns, they cannot be edited */
  editable: boolean;
}

export interface RowModel {
  columns: Record<ColumnKey, Column>;
  status: Status;
  total: number;
  done: number;
  progress: number;
}

export interface RowInput {
  source: SourceConfig;
  total: number;
  done: number;
  dates: TaskDateRange;
  fallbackName: string;
  defaults: { owner?: string; type?: string };
  /** YYYY-MM-DD, used for the duration of unfinished rows */
  today: string;
  /** creation date of the source note (last fallback for "start") */
  fileCreated?: string;
}

function dayNumber(s: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? ""));
  if (!m) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000;
}

export function daysBetween(from: string, to: string): number | undefined {
  const a = dayNumber(from);
  const b = dayNumber(to);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return undefined;
  return Math.round(b - a);
}

export function todayISO(d: Date = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}

function col(key: ColumnKey, value: number | string, manual: boolean, editable: boolean): Column {
  return { key, value, manual, editable };
}

export function buildRow(input: RowInput): RowModel {
  const s = input.source;
  const total = input.total;
  const done = input.done;
  const status = s.status !== undefined ? statusOf(s.status) : autoStatus(total, done);

  const name = s.name !== undefined ? s.name : input.fallbackName;
  const start = s.start !== undefined ? s.start : input.dates.minStart || input.fileCreated || "";
  const due = s.due !== undefined ? s.due : input.dates.maxDue || "";

  let duration: number | string = "";
  let durationManual = false;
  if (s.duration !== undefined) {
    duration = s.duration;
    durationManual = true;
  } else {
    const end = status === "done" && due ? due : input.today;
    const d = start ? daysBetween(start, end) : undefined;
    duration = d === undefined ? "" : d;
  }

  let progress: number | string = "";
  let progressManual = false;
  if (s.progress !== undefined) {
    progress = s.progress;
    progressManual = true;
  } else if (total > 0) {
    progress = Math.round((done / total) * 1000) / 10;
  }

  const statusText = STATUS_LABELS[status].zh;
  const columns = {} as Record<ColumnKey, Column>;
  columns.name = col("name", name, s.name !== undefined, true);
  columns.value = col("value", s.value !== undefined ? s.value : "", s.value !== undefined, true);
  columns.difficulty = col("difficulty", s.difficulty !== undefined ? s.difficulty : "", s.difficulty !== undefined, true);
  columns.status = col("status", s.status !== undefined ? s.status : statusText, s.status !== undefined, true);
  columns.type = col("type", s.type !== undefined ? s.type : input.defaults.type || "", s.type !== undefined, true);
  columns.owner = col("owner", s.owner !== undefined ? s.owner : input.defaults.owner || "", s.owner !== undefined, true);
  columns.done = col("done", done, false, false);
  columns.total = col("total", total, false, false);
  columns.start = col("start", start, s.start !== undefined, true);
  columns.duration = col("duration", duration, durationManual, true);
  columns.due = col("due", due, s.due !== undefined, true);
  columns.progress = col("progress", progress, progressManual, true);

  return {
    columns,
    status,
    total,
    done,
    progress: typeof progress === "number" ? progress : Number(progress) || 0,
  };
}

/** Sort value of a column (empty strings sort last). */
export function sortValue(c: Column): number | string {
  if (c.key === "name" || c.key === "status" || c.key === "type" || c.key === "owner"
    || c.key === "start" || c.key === "due") {
    return String(c.value);
  }
  return typeof c.value === "number" ? c.value : -1;
}

// ================================================================== //
// config  —  the `tasklist:` key in the board note's frontmatter
// ================================================================== //

export interface SourceConfig {
  /** `[[note#^id]]` / `[[note#heading]]` / `[[note]]` / `self` / "" (manual row) */
  link: string;
  /** false = kept in the config but left out of the table */
  on: boolean;
  name?: string;
  /** 1..5, shown as stars */
  value?: number;
  /** 1..5, shown as stars */
  difficulty?: number;
  /** free text override of the auto status */
  status?: string;
  type?: string;
  owner?: string;
  /** YYYY-MM-DD */
  start?: string;
  due?: string;
  /** days */
  duration?: number;
  /** percent */
  progress?: number;
}

export interface BoardConfig {
  defaults: { owner?: string; type?: string };
  sources: SourceConfig[];
}

function str(v: unknown): string | undefined {
  // Obsidian's parseYaml may hand back a Date for a bare `2026-01-01`.
  if (v instanceof Date && Number.isFinite(v.getTime())) return v.toISOString().slice(0, 10);
  if (typeof v === "string") return v.trim() ? v.trim() : undefined;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return undefined;
}

function num(v: unknown): number | undefined {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

function star(v: unknown): number | undefined {
  const n = num(v);
  return n !== undefined && n >= 1 && n <= 5 ? Math.round(n) : undefined;
}

/** Tolerant reader: accepts the parsed YAML in any of its shapes. */
export function normalizeConfig(raw: unknown): BoardConfig {
  const cfg: BoardConfig = { defaults: {}, sources: [] };
  let list: unknown = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    const d = o.defaults;
    if (d && typeof d === "object") {
      cfg.defaults.owner = str((d as Record<string, unknown>).owner);
      cfg.defaults.type = str((d as Record<string, unknown>).type);
    }
    list = Array.isArray(o.sources) ? o.sources : [];
  }
  for (const it of list) {
    if (typeof it === "string") {
      cfg.sources.push({ link: it.trim(), on: true });
      continue;
    }
    if (!it || typeof it !== "object") continue;
    const o = it as Record<string, unknown>;
    cfg.sources.push({
      link: str(o.link) ?? "",
      on: o.on !== false,
      name: str(o.name),
      value: star(o.value),
      difficulty: star(o.difficulty),
      status: str(o.status),
      type: str(o.type),
      owner: str(o.owner),
      start: str(o.start),
      due: str(o.due),
      duration: num(o.duration),
      progress: num(o.progress),
    });
  }
  return cfg;
}

function scalarText(v: unknown): string {
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  const s = String(v ?? "");
  return '"' + s.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

const SOURCE_KEYS: (keyof SourceConfig)[] = [
  "name", "value", "difficulty", "status", "type", "owner",
  "start", "due", "duration", "progress",
];

/**
 * Serialize with the vault's own conventions: block lists (one `- ` per
 * line) and wikilinks inside English double quotes. Only set fields are
 * written, so a round trip never adds noise.
 */
export function serializeConfig(cfg: BoardConfig): string {
  const out: string[] = ["tasklist:"];
  const d = cfg.defaults || {};
  if (d.owner !== undefined || d.type !== undefined) {
    out.push("  defaults:");
    if (d.owner !== undefined) out.push("    owner: " + scalarText(d.owner));
    if (d.type !== undefined) out.push("    type: " + scalarText(d.type));
  }
  if (!cfg.sources.length) {
    out.push("  sources: []");
    return out.join("\n");
  }
  out.push("  sources:");
  for (const s of cfg.sources) {
    out.push("    - link: " + scalarText(s.link ?? ""));
    if (s.on === false) out.push("      on: false");
    for (const k of SOURCE_KEYS) {
      if (s[k] !== undefined) out.push("      " + k + ": " + scalarText(s[k]));
    }
  }
  return out.join("\n");
}

/** Text between the two `---` lines, or null when there is no frontmatter. */
export function extractFrontmatterText(content: string): string | null {
  const lines = content.split(/\r?\n/);
  const n = frontmatterLineCount(lines);
  if (!n) return null;
  return lines.slice(1, n - 1).join("\n");
}

/**
 * Replace (or insert) the `tasklist:` block of a note's frontmatter.
 * Every other byte of the file, including its line endings, is kept.
 */
export function replaceConfigBlock(content: string, block: string): string {
  const eol = content.indexOf("\r\n") >= 0 ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  const blockLines = block.split("\n");
  const fm = frontmatterLineCount(lines);

  if (!fm) {
    const head = ["---"].concat(blockLines, ["---", ""]);
    return head.join(eol) + eol + content;
  }
  const close = fm - 1; // index of the closing `---`
  let k = -1;
  for (let i = 1; i < close; i += 1) {
    if (/^tasklist\s*:/.test(lines[i])) {
      k = i;
      break;
    }
  }
  if (k < 0) {
    lines.splice(close, 0, ...blockLines);
    return lines.join(eol);
  }
  let end = k + 1;
  while (end < close) {
    const l = lines[end];
    if (l === "") {
      // an inner blank line belongs to the block only when indented text follows
      let j = end + 1;
      while (j < close && lines[j] === "") j += 1;
      if (j < close && /^\s/.test(lines[j])) {
        end = j;
        continue;
      }
      break;
    }
    // indented continuation, or a list item written at column 0
    if (/^\s/.test(l) || /^-\s/.test(l)) {
      end += 1;
      continue;
    }
    break;
  }
  lines.splice(k, end - k, ...blockLines);
  return lines.join(eol);
}

// ------------------------------------------------------------------ //
// YAML subset parser: enough for what serializeConfig() writes, plus the
// common hand-written variants (2 or 4 space item indent, `key:/n- item`).
// Obsidian's own parser is used at runtime; this one serves the tests and
// the fallback path.
// ------------------------------------------------------------------ //

function lead(l: string): number {
  return l.length - l.trimStart().length;
}

function unquote(t: string): string {
  if (t.length >= 2 && t[0] === '"' && t[t.length - 1] === '"') {
    return t.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  if (t.length >= 2 && t[0] === "'" && t[t.length - 1] === "'") {
    return t.slice(1, -1).replace(/''/g, "'");
  }
  return t;
}

function parseScalar(s: string): unknown {
  const t = s.trim();
  if (t === "") return undefined;
  if (/^["']/.test(t)) return unquote(t);
  if (t === "true") return true;
  if (t === "false") return false;
  if (t === "[]" || t === "{}") return t === "[]" ? [] : {};
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return t.replace(/\s+#.*$/, "").trim();
}

function splitKV(s: string): { key: string; value: string } | null {
  const m = /^("[^"]*"|'[^']*'|[^:#][^:]*?):(?:\s+(.*))?$/.exec(s.trim());
  if (!m) return null;
  return { key: unquote(m[1].trim()), value: m[2] ?? "" };
}

function isItem(t: string): boolean {
  return t === "-" || /^-\s+/.test(t);
}

export function parseYamlSubset(text: string): unknown {
  const ls: { ind: number; t: string }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.replace(/\t/g, "  ");
    const t = l.trim();
    if (!t || t.startsWith("#")) continue;
    ls.push({ ind: lead(l), t });
  }
  let i = 0;

  function parseChild(keyInd: number): unknown {
    if (i < ls.length) {
      if (ls[i].ind > keyInd) return parseBlock(ls[i].ind);
      if (ls[i].ind === keyInd && isItem(ls[i].t)) return parseList(keyInd);
    }
    return undefined;
  }

  function parseMapInto(obj: Record<string, unknown>, ind: number): void {
    while (i < ls.length && ls[i].ind === ind && !isItem(ls[i].t)) {
      const kv = splitKV(ls[i].t);
      i += 1;
      if (!kv) continue;
      obj[kv.key] = kv.value.trim() !== "" ? parseScalar(kv.value) : parseChild(ind);
    }
  }

  function parseList(ind: number): unknown[] {
    const arr: unknown[] = [];
    while (i < ls.length && ls[i].ind === ind && isItem(ls[i].t)) {
      const t = ls[i].t;
      const rest = t === "-" ? "" : t.replace(/^-\s+/, "");
      const restInd = ind + (t.length - rest.length);
      i += 1;
      if (!rest) {
        arr.push(parseChild(ind));
        continue;
      }
      const kv = splitKV(rest);
      if (!kv) {
        arr.push(parseScalar(rest));
        continue;
      }
      const obj: Record<string, unknown> = {};
      let sib = restInd;
      if (i < ls.length && ls[i].ind > restInd && !isItem(ls[i].t)) sib = ls[i].ind;
      obj[kv.key] = kv.value.trim() !== "" ? parseScalar(kv.value) : parseChild(sib);
      parseMapInto(obj, sib);
      arr.push(obj);
    }
    return arr;
  }

  function parseBlock(ind: number): unknown {
    if (i >= ls.length) return undefined;
    if (isItem(ls[i].t)) return parseList(ind);
    const obj: Record<string, unknown> = {};
    parseMapInto(obj, ind);
    return obj;
  }

  if (!ls.length) return undefined;
  const top = ls[0].ind;
  // the function takes the body of the `tasklist:` block (or the whole frontmatter)
  return parseBlock(top);
}

/** Read the config straight from a note's text (tests / fallback path). */
export function configFromText(content: string): BoardConfig {
  const fm = extractFrontmatterText(content);
  if (!fm) return normalizeConfig(undefined);
  const ls = fm.split(/\r?\n/);
  let k = -1;
  for (let i = 0; i < ls.length; i += 1) {
    if (/^tasklist\s*:/.test(ls[i])) {
      k = i;
      break;
    }
  }
  if (k < 0) return normalizeConfig(undefined);
  const head = ls[k].replace(/^tasklist\s*:/, "").trim();
  if (head && head !== "|" && head !== ">") {
    const parsed = parseYamlSubset("x: " + head) as Record<string, unknown> | undefined;
    return normalizeConfig(parsed ? parsed.x : undefined);
  }
  const body: string[] = [];
  for (let i = k + 1; i < ls.length; i += 1) {
    const l = ls[i];
    if (l === "" || /^\s/.test(l) || /^-\s/.test(l)) body.push(l);
    else break;
  }
  while (body.length && body[body.length - 1].trim() === "") body.pop();
  return normalizeConfig(parseYamlSubset(body.join("\n")));
}

// ================================================================== //
// version  —  0.0.1, +0.0.1 per release, every level decimal
// ================================================================== //

/** 0.0.8 -> 0.0.9, 0.0.9 -> 0.1.0, 0.9.9 -> 1.0.0. */
export function bumpVersion(version: string): string {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version ?? "").trim());
  if (!m) throw new Error("bad version: " + version);
  const p = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (p.some((n) => n > 9)) throw new Error("version level above 9: " + version);
  p[2] += 1;
  if (p[2] > 9) {
    p[2] = 0;
    p[1] += 1;
  }
  if (p[1] > 9) {
    p[1] = 0;
    p[0] += 1;
  }
  if (p[0] > 9) throw new Error("version level above 9: " + version);
  return p.join(".");
}

// ================================================================== //
// export
// ================================================================== //

function mdCell(v: number | string): string {
  return String(v ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
}

/** Headers + rows -> a GitHub style Markdown table. */
export function tableToMarkdown(headers: string[], rows: string[][]): string {
  const out: string[] = [];
  out.push("| " + headers.map(mdCell).join(" | ") + " |");
  out.push("|" + headers.map(() => "---").join("|") + "|");
  for (const r of rows) out.push("| " + r.map(mdCell).join(" | ") + " |");
  return out.join("\n");
}

// ================================================================== //
// custom columns (v0.0.8) — pure note-key parsing + inheritance
// ================================================================== //

/** One custom column definition. Kept structurally compatible with model.ts. */
export interface ColumnDef {
  id: string;
  key: string;
  label?: string;
  visible?: boolean;
  previousKeys?: string[];
}

/** Parsed value for one column on one project/task. */
export interface ColumnValue {
  value: string;
  /** The key actually found in the note (may be a previous key). */
  sourceKey: string;
  /** True when sourceKey !== the column's current key (needs lazy migration). */
  pending: boolean;
}

/**
 * Parse gogoga notes of the form `键：值` / `键: 值`.
 * Full-width and half-width colons both count. Exact key match only:
 * a column keyed "负责人" does NOT match "owner". Previous keys are tried
 * in order (most recent first) when the current key is absent.
 * Same key appearing twice -> last one wins. Empty value -> absent.
 */
export function parseColumnNotes(
  notes: string[],
  columns: ColumnDef[]
): Record<string, ColumnValue> {
  const out: Record<string, ColumnValue> = {};
  if (!Array.isArray(notes) || !Array.isArray(columns)) return out;
  const pairs: Array<{ key: string; value: string }> = [];
  for (const raw of notes) {
    const line = String(raw ?? "").trim();
    if (!line) continue;
    const m = /^([^：:]{1,24})[：:]\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].trim();
    const value = m[2].trim();
    if (!key) continue;
    pairs.push({ key, value });
  }
  const find = (col: ColumnDef): { key: string; value: string } | null => {
    const keys = [col.key, ...(col.previousKeys || [])];
    let hit: { key: string; value: string } | null = null;
    for (const k of keys) {
      for (const p of pairs) {
        if (p.key === k && p.value !== "") hit = p; // last wins
      }
      if (hit) break;
    }
    return hit;
  };
  for (const col of columns) {
    const hit = find(col);
    if (hit) {
      out[col.id] = {
        value: hit.value,
        sourceKey: hit.key,
        pending: hit.key !== col.key,
      };
    }
  }
  return out;
}

/**
 * Merge inherited defaults with own explicit values: own wins when present,
 * inherited values pass through only where own has no value. Parent never
 * reads child — callers pass the result down, never up.
 */
export function resolveInherited(
  inherited: Record<string, ColumnValue>,
  own: Record<string, ColumnValue>
): Record<string, ColumnValue> {
  const out: Record<string, ColumnValue> = {};
  for (const k of Object.keys(inherited || {})) out[k] = inherited[k];
  for (const k of Object.keys(own || {})) out[k] = own[k];
  return out;
}

/**
 * Rename a note key in an array of already-cleaned note strings.
 * `from` must match exactly; `to` replaces it (preserving the colon style of
 * the original line). Does not touch unrelated lines.
 */
// ================================================================== //
// 0.0.9 — multiple links / heading tree / cascade completion
// ================================================================== //

/** Extract every `[[...]]` wikilink (alias stripped), in written order. */
export function parseLinks(text: string): string[] {
  const out: string[] = [];
  const re = /\[\[([^\]]+)\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(text ?? ""))) !== null) {
    const inner = m[1].split("|")[0].trim();
    if (inner) out.push("[[" + inner + "]]");
  }
  return out;
}

export interface HeadingNode {
  title: string;
  level: number;
  line: number;
  link: string;
  children: HeadingNode[];
}

/** Markdown heading hierarchy of a note (frontmatter and fences skipped). */
export function headingTree(text: string, noteName: string): HeadingNode[] {
  const lines = String(text ?? "").split(/\r?\n/);
  const roots: HeadingNode[] = [];
  const stack: HeadingNode[] = [];
  const nm = String(noteName ?? "").trim();
  let fence: string | null = null;
  for (let i = frontmatterLineCount(lines); i < lines.length; i += 1) {
    const line = lines[i];
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (f) {
      const mark = f[1][0];
      if (fence === null) fence = mark;
      else if (fence === mark) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const hm = /^(#{1,6})\s+(.+)$/.exec(line);
    if (!hm) continue;
    const level = hm[1].length;
    const title = headingName(hm[2]);
    if (!title) continue;
    const node: HeadingNode = {
      title,
      level,
      line: i,
      link: nm ? "[[" + nm + "#" + title + "]]" : "[[#" + title + "]]",
      children: [],
    };
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    if (stack.length) stack[stack.length - 1].children.push(node);
    else roots.push(node);
    stack.push(node);
  }
  return roots;
}

/**
 * 0.0.9 patch: drop markdown headings that contain no checklist task anywhere
 * in their own section (including nested headings). A heading whose direct
 * body has no tasks but whose children do is KEPT as a structural parent, so
 * the task hierarchy is not broken.
 */
export function pruneEmptyHeadings(text: string, nodes: HeadingNode[]): HeadingNode[] {
  const lines = String(text ?? "").split(/\r?\n/);
  const taskLine = /^\s*[-*+]\s+\[[ xX\/\-?>!]\]/;
  const nextHeading = (idx: number): number => {
    for (let j = idx + 1; j < lines.length; j += 1) {
      if (/^#{1,6}\s+/.test(lines[j])) return j;
    }
    return lines.length;
  };
  const walk = (list: HeadingNode[]): HeadingNode[] => {
    const out: HeadingNode[] = [];
    for (const n of list) {
      const children = walk(n.children || []);
      const end = n.children && n.children.length ? n.children[0].line : nextHeading(n.line);
      let direct = false;
      for (let j = n.line + 1; j < end; j += 1) {
        if (taskLine.test(lines[j])) { direct = true; break; }
      }
      if (direct || children.length) out.push({ ...n, children });
    }
    return out;
  };
  return walk(nodes || []);
}

/**
 * 0.1.8: sub-project derivation — only headings whose OWN section (between
 * this heading and the next heading of any level) contains a checklist task
 * become sub-projects. Headings with no direct tasks are SKIPPED and their
 * derived descendants are lifted one chain up, e.g.
 *   `# 一级` (no tasks) -> `## 二级` (tasks)  => sub-projects start at 二级;
 *   `### 三级` (no tasks) -> `#### 四级` (tasks) => chain 二级 -> 四级.
 * A heading that itself has direct tasks is kept WITH its derived children.
 */
export function taskHeadingTree(text: string, noteName: string, excludeEmpty = false): HeadingNode[] {
  const lines = String(text ?? "").split(/\r?\n/);
  const taskLine = /^\s*[-*+]\s+\[[ xX\/\-?>!]\]/;
  // 0.2.3: with emptyTaskMode=exclude a bare `- [ ] ` is not a task, so a
  // heading holding only blank checklist items must not spawn a 0/0 child.
  const countsAsTask = (raw: string): boolean => {
    if (!taskLine.test(raw)) return false;
    if (!excludeEmpty) return true;
    const m = /^\s*[-*+]\s+\[[ xX\/\-?>!]\]\s*(.*)$/.exec(raw);
    return !!(m && m[1].trim());
  };
  const nextHeading = (idx: number): number => {
    for (let j = idx + 1; j < lines.length; j += 1) {
      if (/^#{1,6}\s+/.test(lines[j])) return j;
    }
    return lines.length;
  };
  const walk = (nodes: HeadingNode[]): HeadingNode[] => {
    const out: HeadingNode[] = [];
    for (const n of nodes) {
      const kids = walk(n.children || []);
      const end = nextHeading(n.line);
      let direct = false;
      for (let j = n.line + 1; j < end; j += 1) {
        if (countsAsTask(lines[j])) { direct = true; break; }
      }
      if (direct) out.push({ ...n, children: kids });
      else out.push(...kids); // taskless level: lift the derived chain up
    }
    return out;
  };
  return walk(headingTree(text, noteName));
}

/**
 * Compact a dotted path for display: <=3 segments intact; >3 segments show
 * the FIRST TWO levels, "..." for the skipped middle, then the LAST level.
 * Example: 5.1.1.1 -> 5.1...1  (user rule; 9go itself keeps first + last two).
 */
export function compactNumber(full: string): string {
  const parts = String(full || "").split(".").filter(Boolean);
  if (!parts.length) return "";
  if (parts.length <= 3) return parts.join(".");
  return parts[0] + "." + parts[1] + "..." + parts[parts.length - 1];
}

/** A node that can participate in upward completion propagation. */
export interface DoneNode {
  done: boolean;
  children: DoneNode[];
}

/**
 * Upward rule: a parent is done iff ALL of its children are done.
 * `ancestors` must be ordered root-first; walked bottom-up so one change can
 * cascade through several levels.
 */
export function refreshAncestors(ancestors: DoneNode[]): void {
  for (let i = ancestors.length - 1; i >= 0; i -= 1) {
    const p = ancestors[i];
    if (p.children.length) p.done = p.children.every((c) => c.done);
  }
}

export function renameKeyInNotes(notes: string[], from: string, to: string): string[] {
  if (!Array.isArray(notes) || !from || !to || from === to) return (notes || []).slice();
  return notes.map((raw) => {
    const line = String(raw ?? "");
    // Preserve the original leading indent, "> " gogoga quote prefix,
    // colon style and spacing after the colon.
    const lead = /^(\s*(?:>\s?)?)/.exec(line)?.[1] || "";
    const body = line.slice(lead.length);
    const m = /^([^：:]{1,24})([：:]\s*)(.*)$/.exec(body);
    if (!m || m[1].trim() !== from) return raw;
    return lead + to + m[2] + m[3];
  });
}

// ================================================================== //
// 0.2.4 — gogoga note editing + note/task line association (pure logic)
// ================================================================== //

/** Leading indent + optional gogoga "> " quote prefix of a note line. */
export function noteLinePrefix(raw: string): string {
  const m = /^(\s*(?:>\s?)?)/.exec(String(raw ?? ""));
  return m ? m[1] : "";
}

/** Prefix for a NEW note line: task indent + one indent unit + "> ". */
export function noteFallbackPrefix(taskRaw: string): string {
  const lead = /^(\s*)/.exec(String(taskRaw ?? ""));
  const indent = lead ? lead[1] : "";
  const unit = indent.indexOf("\t") >= 0 ? "\t" : "  ";
  return indent + unit + "> ";
}

/**
 * Replace a task's gogoga note lines in one source text. Existing note lines
 * keep their own prefix; surplus old lines are removed, extra new lines are
 * inserted after the last replaced line. CRLF / LF is preserved.
 */
export function applyNoteLines(
  text: string,
  taskLine: number,
  noteLines: number[],
  newNotes: string[],
  fallbackPrefix: string
): { text: string; lines: number[] } {
  const nl = text.indexOf("\r\n") >= 0 ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const sorted = (Array.isArray(noteLines) ? noteLines : [])
    .filter((n) => Number.isInteger(n) && n >= 0 && n < lines.length)
    .sort((a, b) => a - b);
  const fresh = (Array.isArray(newNotes) ? newNotes : []).map((s) => String(s ?? ""));
  // 0.3.10: an EMPTY note removes the whole note region — the note lines
  // themselves PLUS any blank / quote-only residue lines directly after the
  // task (the 0.3.8 bug stacked "\t> " + blank pairs there). Restores the
  // plain no-blank-line look between plain list items. A task that never had
  // notes (region is all blank, nothing to remove) is left untouched.
  if (fresh.length === 0) {
    const remove = new Set(sorted);
    const region: number[] = [];
    let hasNote = sorted.length > 0;
    for (let i = Math.min(taskLine + 1, lines.length); i < lines.length; i += 1) {
      const l = lines[i];
      if (remove.has(i)) {
        region.push(i);
        continue;
      }
      if (/^\s*>\s*$/.test(l)) {
        // leftover empty "> " line — note-feature residue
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
      for (let i = region.length - 1; i >= 0; i -= 1) lines.splice(region[i], 1);
    }
    return { text: lines.join(nl), lines: [] };
  }
  const common = Math.min(sorted.length, fresh.length);
  const prefixes: string[] = [];
  for (let i = 0; i < fresh.length; i += 1) {
    if (i < sorted.length) {
      prefixes.push(noteLinePrefix(lines[sorted[i]]));
    } else if (sorted.length > 0) {
      // Extra lines follow the LAST existing note line's prefix (style consistency).
      prefixes.push(noteLinePrefix(lines[sorted[sorted.length - 1]]));
    } else {
      prefixes.push(fallbackPrefix);
    }
  }
  // Replace overlapping lines from the back so earlier indices stay valid.
  for (let i = common - 1; i >= 0; i -= 1) {
    lines[sorted[i]] = prefixes[i] + fresh[i];
  }
  // Drop surplus old note lines (descending).
  for (let i = sorted.length - 1; i >= common; i -= 1) {
    lines.splice(sorted[i], 1);
  }
  // Insert extra new lines after the last replaced line (or after the task).
  const extra = fresh.slice(common);
  if (extra.length) {
    const at = common > 0 ? sorted[common - 1] + 1 : Math.min(taskLine + 1, lines.length);
    const block = extra.map((s, i) => prefixes[common + i] + s);
    for (let i = block.length - 1; i >= 0; i -= 1) lines.splice(at, 0, block[i]);
  }
  const start = common > 0 ? sorted[0] : Math.min(taskLine + 1, lines.length);
  const outLines: number[] = [];
  for (let i = 0; i < fresh.length; i += 1) outLines.push(start + i);
  // 0.3.0 (gogoga compat): a note block must be followed by a BLANK line —
  // without it the next list item gets glued to the blockquote, which breaks
  // both child-list creation and rendering in gogoga mindmap notes. Append
  // one whenever a non-empty line directly follows the block.
  if (fresh.length > 0) {
    const end = start + fresh.length - 1;
    if (end + 1 < lines.length && lines[end + 1].trim() !== "") lines.splice(end + 1, 0, "");
  }
  return { text: lines.join(nl), lines: outLines };
}

/** Nearest task line at or before `line` (used by note -> task association). */
export function nearestTaskLine(taskLines: number[], line: number): number | null {
  let best: number | null = null;
  const at = Math.floor(Number(line) || 0);
  for (const n of Array.isArray(taskLines) ? taskLines : []) {
    if (Number.isInteger(n) && n <= at && (best === null || n > best)) best = n;
  }
  return best;
}

/**
 * 0.2.5: normalize a markdown source line or rendered DOM text so a clicked
 * list item can be matched back to its source line in both live preview and
 * reading mode. Strips list/quote markers, checkboxes, block ids and links.
 */
export function normalizeNoteMatchText(raw: string): string {
  let s = String(raw ?? "").replace(/\r/g, "");
  for (let i = 0; i < 6; i += 1) {
    const next = s.replace(/^\s*(?:[-*+]\s+|>\s?|\d+[.)]\s+|\[[ xX]\]\s*)/, "");
    if (next === s) break;
    s = next;
  }
  s = s.replace(/\^[\w-]+\s*$/, "");
  s = s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2");
  s = s.replace(/\[\[([^\]]+)\]\]/g, "$1");
  s = s.replace(/[*_`~]/g, "");
  return s.trim();
}

/**
 * 0.2.5: resolve the 0-based source line of the text a user clicked.
 * `near` (cursor line) is checked first with a small tolerance to avoid
 * cursor-timing errors, then the whole note is searched. Rendered parent list
 * items may include their children's text, hence the prefix fallback.
 */
export function matchNoteLineByText(lines: string[], clicked: string, near?: number | null): number | null {
  const needle = normalizeNoteMatchText(clicked);
  if (!needle) return null;
  const norm = (Array.isArray(lines) ? lines : []).map((s) => normalizeNoteMatchText(s));
  const hit = (i: number): boolean => {
    const n = norm[i];
    if (!n) return false;
    if (n === needle) return true;
    // Two CJK characters already carry meaning; keep the floor low enough
    // for short Chinese task names while exact equality still wins.
    if (needle.length < 2 || n.length < 2) return false;
    return needle.startsWith(n) || n.startsWith(needle);
  };
  if (typeof near === "number" && Number.isFinite(near) && near >= 0) {
    const at = Math.floor(near);
    for (let d = 0; d <= 3; d += 1) {
      for (const i of d === 0 ? [at] : [at - d, at + d]) {
        if (i >= 0 && i < norm.length && hit(i)) return i;
      }
    }
  }
  for (let i = 0; i < norm.length; i += 1) if (hit(i)) return i;
  return null;
}

/**
 * 0.2.6: pick the candidate task text that best matches text clicked in a
 * markdown pane. Exact match wins, then prefix, then longest shared prefix.
 * Used when line/path resolution fails (reading mode, stale metadata).
 */
export function bestTextMatch(candidates: string[], clicked: string): number | null {
  const needle = normalizeNoteMatchText(clicked);
  if (!needle) return null;
  const norm = (Array.isArray(candidates) ? candidates : []).map((s) => normalizeNoteMatchText(s));
  let best: number | null = null;
  let bestScore = -1;
  for (let i = 0; i < norm.length; i += 1) {
    const n = norm[i];
    if (!n) continue;
    let score = 0;
    if (n === needle) score = 1000;
    else if (n.startsWith(needle) || needle.startsWith(n)) score = 500 + Math.min(n.length, needle.length);
    else {
      let k = 0;
      while (k < n.length && k < needle.length && n[k] === needle[k]) k += 1;
      if (k >= 2) score = k;
      // 0.2.6: rendered text often drops/reorders markers. Fall back to the
      // share of clicked characters present in the candidate (multiset), so
      // a paraphrased task still matches while unrelated text does not.
      const a = Array.from(needle).filter((c) => !/\s/.test(c));
      const b = Array.from(n).filter((c) => !/\s/.test(c));
      const pool = new Map<string, number>();
      for (const c of b) pool.set(c, (pool.get(c) || 0) + 1);
      let same = 0;
      for (const c of a) {
        const left = pool.get(c) || 0;
        if (left > 0) { same += 1; pool.set(c, left - 1); }
      }
      const ratio = a.length ? same / a.length : 0;
      if (ratio >= 0.5) score = Math.max(score, Math.floor(ratio * 100));
    }
    if (score > 0 && score > bestScore) { bestScore = score; best = i; }
  }
  return best;
}

// ================================================================== //
// 0.4.3 — export a project / task into a plain md note (pure logic)
// ================================================================== //

/** One task row: a wikilink (block id when available) + gogoga notes. */
export interface ExportTaskRow {
  /** `[[note#^id]]` or the fallback `[[note#heading|text]]` link. */
  link: string;
  /** Cleaned task text (used as the alias of a fallback link). */
  text: string;
  /** Task gogoga note lines, already cleaned ("" = none). */
  notes: string[];
  /** Nested subtasks (same source outline), same shape. */
  children: ExportTaskRow[];
}

/** Turn a nested task list into export rows (links resolved by the caller). */
export function toExportRows(
  tasks: { text: string; link: string; notes: string[]; children: unknown[] }[],
  map: (t: { text: string; link: string; notes: string[] }) => ExportTaskRow
): ExportTaskRow[] {
  const walk = (list: { text: string; link: string; notes: string[]; children: unknown[] }[]): ExportTaskRow[] =>
    (Array.isArray(list) ? list : []).map((t) => ({
      ...map(t),
      children: walk(Array.isArray(t.children) ? (t.children as typeof list) : []),
    }));
  return walk(tasks);
}

/**
 * A heading section of the exported note. Level is 1..3; deeper levels are
 * flattened into the nearest heading as nested list text rows.
 * `byTitle` marks "the heading link itself IS the whole task list" —
 * the heading is the link, no block rows are repeated underneath.
 */
export interface ExportSection {
  /** 1..3 heading level (1 = root project, 2 = sub, 3 = sub-sub). */
  level: number;
  /** Display text of the project / subproject / task. */
  title: string;
  /** Wikilink for the heading itself ("" = plain text heading). */
  link: string;
  /** "the whole heading is the task list" → no task rows underneath. */
  byTitle: boolean;
  tasks: ExportTaskRow[];
  /** Deeper subprojects (level > 3 is flattened by the serializer). */
  children: ExportSection[];
}

/**
 * Heading text for a wikilink: `[[note#heading]]` / `[[note#^id]]` / `[[note]]`.
 * When the display name equals the link's own target heading, the alias is
 * omitted (`## [[note#heading]]`); otherwise `[[target|display]]` is used so
 * the exported title still reads as the project name.
 */
export function exportHeadingLink(link: string, title: string): string {
  const raw = String(link || "").trim();
  if (!raw) return "";
  const inner = raw.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].trim();
  if (!inner) return "";
  const targetName = inner.includes("#")
    ? inner.slice(inner.indexOf("#") + 1).replace(/^\^/, "").trim()
    : "";
  const display = String(title || "").trim();
  if (display && targetName && display === targetName) return "[[" + inner + "]]";
  return "[[" + inner + "|" + display + "]]";
}

/** Clean a task / project name for use as an md heading line. */
export function exportHeadingText(title: string): string {
  return String(title || "")
    .replace(/[\r\n]+/g, " ")
    .replace(/^\s*#+\s*/, "")
    .replace(/%%[\s\S]*?%%/g, "")
    .trim();
}

/**
 * Serialize an export section tree to plain markdown (ggm-like style):
 * headings for the project / subproject chain (wikilink headings when the
 * project has a linked note), then an unordered outline of `[[note#^id]]`
 * task links with `> ` gogoga note lines. Nothing is copied verbatim from
 * the source tasks except their note lines, so deleting the board project
 * afterwards does not affect the exported outline.
 *
 * `eol` lets the caller match the target note's line endings (LF/CRLF).
 */
export function serializeExportNote(root: ExportSection, eol = "\n"): string {
  const safeTitle = exportHeadingText(root.title) || "导出项目";
  const lines: string[] = [];
  // Emit one task row (recursively: subtasks nest one indent deeper).
  const drawTask = (t: ExportTaskRow, indent: string): void => {
    const link = String(t.link || "").trim();
    lines.push(indent + "- " + (link || exportHeadingText(t.text) || "（任务）"));
    for (const n of Array.isArray(t.notes) ? t.notes : []) {
      const note = String(n || "").replace(/[\r\n]+/g, " ").trim();
      if (note) lines.push(indent + "\t> " + note);
    }
    for (const c of Array.isArray(t.children) ? t.children : []) drawTask(c, indent + "\t");
  };
  const headingLink = exportHeadingLink(root.link, safeTitle);
  const hashes = "#".repeat(Math.max(1, Math.min(3, root.level)));
  lines.push(hashes + " " + (headingLink || safeTitle));
  // byTitle: the heading link IS the whole task list — nothing underneath.
  if (!root.byTitle) {
    for (const t of root.tasks || []) drawTask(t, "");
  }
  // Deeper subprojects: 2 / 3 become headings, level > 3 flattens into
  // the nearest heading's outline (md headings stop at level 3, ggm style).
  const drawChildren = (kids: ExportSection[], level: number, indent: string): void => {
    for (const c of kids || []) {
      const title = exportHeadingText(c.title) || "（子项目）";
      const link = exportHeadingLink(c.link, title);
      const lv = c.level || level; // real tree depth wins (root=1, sub=2, ...)
      if (lv <= 3) {
        if (lines.length && lines[lines.length - 1] !== "") lines.push("");
        lines.push("#".repeat(lv) + " " + (link || title));
        if (!c.byTitle) {
          for (const t of c.tasks || []) drawTask(t, indent);
        }
        drawChildren(c.children || [], lv + 1, indent);
      } else {
        // Flattened: keep the chain visible as nested outline rows.
        lines.push(indent + "- " + (link || title));
        if (!c.byTitle) {
          for (const t of c.tasks || []) drawTask(t, indent + "\t");
        }
        drawChildren(c.children || [], lv + 1, indent + "\t");
      }
    }
  };
  drawChildren(root.children || [], Math.max(2, root.level + 1), "");
  // Trim trailing blanks, keep one leading blank after each heading block.
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines.join(eol) + eol;
}

/**
 * 0.4.3: does the source range [start, end) hold NOTHING but checklist tasks,
 * their gogoga note lines and blanks? Used to decide "the heading link itself
 * IS the task list" (export by title, no block rows) vs "group the task
 * block links under the subproject name".
 */
export function isWholeTaskList(text: string, start: number, end: number): boolean {
  const lines = String(text ?? "").split(/\r?\n/);
  let sawTask = false;
  for (let i = Math.max(0, Math.floor(start)); i < Math.min(lines.length, Math.floor(end)); i += 1) {
    const l = lines[i];
    if (!l || !l.trim()) continue;
    if (/^\s*[-*+]\s+\[[ xX\/\-?>!]\]/.test(l)) { sawTask = true; continue; }
    // gogoga note lines / deep continuation lines of a task row.
    if (/^\s*(?:>\s?)/.test(l)) continue;
    const lead = /^(\s*)/.exec(l)?.[1] || "";
    if (lead.length >= 2 || lead.indexOf("\t") >= 0) continue;
    return false; // a real paragraph / other content — not a pure task list
  }
  return sawTask;
}

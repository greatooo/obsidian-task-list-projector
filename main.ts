/**
 * Task List Projector 0.0.4 — core-only task board.
 * Config in plugin data.json; view is a standalone tab with a 4-column table:
 *   hierarchical # | project wikilink | done/total | two-colour bar
 * Clicking the count or the bar expands an inline task pane: tasks are
 * numbered hierarchically, checkboxes / text edits write back to the source
 * note line, while task reordering only changes the in-memory preview order.
 */
import {
  App,
  ItemView,
  MarkdownView,
  Menu,
  Modal,
  Notice,
  Platform,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  TFolder,
  WorkspaceLeaf,
  setIcon,
} from "obsidian";
import {
  DoneNode,
  ExportSection,
  ExportTaskRow,
  Outline,
  TaskItem,
  applyNoteLines,
  bestTextMatch,
  compactNumber,
  countTasks,
  headingName,
  headingTree,
  isWholeTaskList,
  matchNoteLineByText,
  nearestTaskLine,
  noteFallbackPrefix,
  parseLink,
  parseLinks,
  parseOutline,
  refreshAncestors,
  resolveRange,
  serializeExportNote,
  taskHeadingTree,
  tasksInBlock,
  tasksInRange,
  toExportRows,
} from "./core";
import {
  BoardSettings,
  EmptyTaskMode,
  PinnedRef,
  ProjectItem,
  RefLink,
  addProject,
  archiveProject,
  collapseAutoChildren,
  countAll,
  displayName,
  getArchived,
  getDeleted,
  getEmptyTaskMode,
  getFabPos,
  setFabPos,
  getNoAggregateChildren,
  getNoteHintRead,
  getNoteHoverPreview,
  getToolbarIconOnly,
  getExclusiveExpand,
  getExpandHeadings,
  getDeleteChildrenOnLinkRemove,
  getHideDeleted,
  getRefLinks,
  getPinned,
  getSortDoneLast,
  getHideCompleted,
  getTaskOrder,
  addRefLink,
  removeRefLink,
  pruneRefLinks,
  rememberAutoDeletion,
  forgetAutoDeletion,
  isAutoDeleted,
  autoDeletedChains,
  noteTargetOf,
  noteTargetsOf,
  isPinned,
  isProjectPinned,
  makeSettings,
  migrateNoteChildren,
  DEFAULT_BAR_DONE,
  DEFAULT_BAR_TODO,
  barTones,
  getBarColorDone,
  getBarColorTodo,
  normalizeBarColor,
  normalizeNoteName,
  newProject,
  normalizeSettings,
  pinProject,
  pinTask,
  getFontSize,
  getLinkNoteTask,
  pruneDeleted,
  removeProject,
  renameLinkedNotes,
  reorder,
  reorderPinned,
  relocatePinned,
  restoreArchived,
  restoreDeleted,
  setAutoChildren,
  setTaskOrder,
  shiftProject,
  toggleCollapsed,
  trashProject,
  unpinById,
  unpinProject,
  unpinTask,
  updateProject,
} from "./model";
import { DEFAULT_SYNC_NOTE, preserveFrontmatter, serializeMirror } from "./mirror";

const VIEW_TYPE = "tasklist-projector-view";
const CACHE_MS = 30_000;
/** Body element (kept for modal/DOM lookups). */
function docBody(): HTMLElement {
  return (globalThis as unknown as { document: Document }).document.body as HTMLElement;
}

/** Attribute lookup without CSS.escape (not available in every WebView). */
function byData(root: ParentNode, selector: string, key: string, value: string | number): HTMLElement | null {
  const list = Array.from(root.querySelectorAll(selector)) as HTMLElement[];
  return list.find((el) => el.dataset[key] === String(value)) || null;
}

interface Doc {
  text: string;
  outline: Outline;
  at: number;
}
const docCache = new Map<string, Doc>();
export function clearDocCache(path?: string): void {
  if (path) docCache.delete(path);
  else docCache.clear();
}

function newlineOf(text: string): string {
  return text.indexOf(String.fromCharCode(13)) >= 0 ? String.fromCharCode(13, 10) : String.fromCharCode(10);
}

/**
 * 0.1.1: find the mirror note. An explicit picked path always wins;
 * otherwise match by plain name and prefer a note that already carries
 * the mirror marker, so a stray same-name note cannot steal the write.
 */
async function syncFileFor(app: App, settings: BoardSettings): Promise<TFile | null> {
  const picked = String(settings.syncNotePath || "").trim();
  if (picked) {
    const direct = app.vault.getAbstractFileByPath(picked);
    if (direct instanceof TFile) return direct;
    const alt = app.vault.getAbstractFileByPath(picked.endsWith(".md") ? picked : picked + ".md");
    if (alt instanceof TFile) return alt;
  }
  const name = normalizeNoteName(settings.syncNote || DEFAULT_SYNC_NOTE);
  if (!name) return null;
  const hits = app.vault.getMarkdownFiles().filter(
    (f) => f.basename === name || f.path === name || f.path === name + ".md"
  );
  if (hits.length > 1) {
    for (const f of hits) {
      try {
        const t = await app.vault.cachedRead(f);
        if (t.indexOf("tlp:id=") >= 0 || t.indexOf("# Task List Projector 设置同步") >= 0) return f;
      } catch (_e) { /* try the next candidate */ }
    }
    hits.sort((a, b) => a.path.length - b.path.length);
    return hits[0];
  }
  if (hits.length) return hits[0];
  const found = fileFor(app, name, "");
  return found && found.extension === "md" ? found : null;
}

function isSyncNotePath(path: string, settings: BoardSettings): boolean {
  const picked = String(settings.syncNotePath || "").trim();
  // Once the user picked a note, ONLY that path counts — a same-name note
  // elsewhere must not trigger a reverse sync into the wrong file.
  if (picked) return path === picked || path === picked.replace(/\.md$/i, "") + ".md";
  const name = normalizeNoteName(settings.syncNote || DEFAULT_SYNC_NOTE);
  if (!name || !/\.md$/i.test(path)) return false;
  const base = path.split("/").pop() || path;
  return base === name + ".md" || path === name + ".md";
}

function fileFor(app: App, path: string, source: string): TFile | null {
  try {
    const direct = app.metadataCache.getFirstLinkpathDest(path, source);
    if (direct) return direct;
  } catch (_e) {
    /* metadata not ready yet */
  }
  const all = app.vault.getMarkdownFiles();
  let hit = all.find((f) => f.path === path || f.basename === path) || null;
  if (!hit) {
    const base = path.split("/").pop() || path;
    hit = all.find((f) => f.basename === base) || null;
  }
  return hit;
}

async function docFor(app: App, file: TFile): Promise<Doc> {
  const hit = docCache.get(file.path);
  if (hit && Date.now() - hit.at < CACHE_MS && hit.text.length) return hit;
  const text = await app.vault.cachedRead(file);
  const doc: Doc = { text, outline: parseOutline(text), at: Date.now() };
  docCache.set(file.path, doc);
  return doc;
}

// ------------------------------------------------------------------ //
// task preview data (in-memory only, never persisted)
// ------------------------------------------------------------------ //
interface PreviewTask {
  line: number;
  done: boolean;
  status: string;
  text: string;
  raw: string;
  /** Cleaned gogoga note lines and their source line numbers (1:1). */
  notes: string[];
  noteLines: number[];
  children: PreviewTask[];
  /** Parent link for upward completion propagation (not persisted). */
  parent?: PreviewTask;
}

interface PreviewData {
  link: string;
  file: TFile | null;
  text: string;
  tasks: PreviewTask[];
}

/**
 * 0.3.3: empty checklist lines CREATED from the board (context-menu insert)
 * stay visible and editable even when「空清单项处理」= exclude — the exclusion
 * is only meant for empty items that ALREADY exist in the source note.
 * Keyed by file path, values are 0-based line numbers. Lines whose text the
 * user has filled in are pruned lazily on the next preview load.
 */
const MANUAL_EMPTY = new Map<string, Set<number>>();

/** Register a just-inserted empty checklist line as an exclusion exception. */
function rememberManualEmpty(path: string, line: number): void {
  let set = MANUAL_EMPTY.get(path);
  if (!set) { set = new Set<number>(); MANUAL_EMPTY.set(path, set); }
  set.add(line);
}

/**
 * 0.3.6: does this item have children beyond the auto whole-note twins that
 * migrateNoteChildren (0.1.5) attaches to every top-level linked project?
 * Twins duplicate the parent's own note, so a twin-only item behaves like a
 * leaf (pane opens via the task-pane toggle). Derived heading children, manual
 * children and any other note's children count as REAL children — such a
 * parent shows the merged pane (汇总A) whenever its tree is expanded (setting
 * off). Same rule as the stats-click "meaningful" check below.
 */
function hasRealChildren(item: ProjectItem): boolean {
  const ownTargets = noteTargetsOf(item.link);
  return (item.children || []).some((c) => {
    if (!c.auto) return true;
    const sub = parseLink(c.link);
    if (!(sub && sub.path && !sub.heading && !sub.block)) return true;
    return !ownTargets.has(noteTargetOf(c.link));
  });
}

/**
 * 0.3.8: multi-keyword search, mirroring Obsidian's native search grammar:
 *   空格分隔 = AND（默认）        e.g. 会议 工作
 *   大写 OR = 或者（含其一即可）  e.g. 会议 OR 工作
 *   -前缀   = 排除（NOT）        e.g. 会议 -工作
 * OR splits top-level groups (AND inside each group); `-` words are GLOBAL
 * excludes applied to every group. A query with only `-` words matches
 * anything not containing them. Returns null for an effectively empty query.
 */
export function parseSearchQuery(query: string): { groups: string[][]; excludes: string[] } | null {
  const raw = String(query || "");
  const excludes: string[] = [];
  const collect = (words: string[]): string[] => {
    const and: string[] = [];
    for (const w of words) {
      if (w.startsWith("-") && w.length > 1) excludes.push(w.slice(1).toLowerCase());
      else if (w) and.push(w.toLowerCase());
    }
    return and;
  };
  const groups: string[][] = [];
  for (const part of raw.split(/\s+OR\s+/)) {
    const g = collect(part.trim().split(/\s+/));
    // A group that only contained -words still keeps the excludes; it adds
    // no AND terms, so skip it unless the whole query has no groups at all.
    if (g.length || (!groups.length && part.trim().startsWith("-"))) groups.push(g);
  }
  if (!groups.length && !excludes.length) return null;
  return { groups, excludes };
}

/** 0.3.8: does a haystack (lowercased) satisfy a parsed multi-keyword query? */
export function matchSearchQuery(hayLower: string, parsed: { groups: string[][]; excludes: string[] }): boolean {
  for (const ex of parsed.excludes) {
    if (hayLower.includes(ex)) return false;
  }
  if (!parsed.groups.length) return true; // only excludes: match all others
  return parsed.groups.some((g) => g.every((w) => hayLower.includes(w)));
}

async function loadPreview(
  app: App,
  link: string,
  source: string,
  mode: EmptyTaskMode = "include"
): Promise<PreviewData> {
  const empty: PreviewData = { link, file: null, text: "", tasks: [] };
  if (!link || !link.trim()) return empty;
  const sub = parseLink(link);
  if (!sub || !sub.path) return empty;
  const file = fileFor(app, sub.path, source);
  if (!file) return empty;
  try {
    const doc = await docFor(app, file);
    const r = resolveRange(doc.text, sub);
    if (!r.ok) return { ...empty, file, text: doc.text };
    const items =
      r.range.kind === "block"
        ? tasksInBlock(doc.outline.root, r.range.start, r.range.end)
        : tasksInRange(doc.outline.root, r.range.start, r.range.end);
    const lines = doc.text.split(/\r?\n/);
    // 0.3.3: lazily prune manual-empty marks — a line that no longer holds a
    // bare checklist item (user typed text, or the line moved) loses its pass.
    const manual = MANUAL_EMPTY.get(file.path);
    if (manual) {
      const bareTask = /^\s*[-*+]\s+\[[ xX\/\-?>!]\]\s*$/;
      for (const ln of Array.from(manual)) {
        if (ln < 0 || ln >= lines.length || !bareTask.test(lines[ln])) manual.delete(ln);
      }
      if (!manual.size) MANUAL_EMPTY.delete(file.path);
    }
    const isManualEmpty = (ln: number): boolean => !!(manual && manual.has(ln));
    // "exclude" drops items with no text, but keeps their children by lifting
    // them one level up so nothing else silently disappears. Manually created
    // empty items (board inserts) are EXEMPT so they stay visible/editable.
    const conv = (list: TaskItem[], parent?: PreviewTask): PreviewTask[] => {
      const out: PreviewTask[] = [];
      for (const t of list) {
        const node: PreviewTask = {
          line: t.line,
          done: t.done,
          status: t.status,
          text: t.text,
          raw: lines[t.line] || "",
          notes: t.notes.slice(),
          noteLines: t.noteLines.slice(),
          children: [],
          parent,
        };
        node.children = conv(t.children, node);
        if (mode === "exclude" && !t.text.trim() && !isManualEmpty(t.line)) {
          for (const child of node.children) out.push(child);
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

function countPreview(pv: PreviewData): { done: number; total: number } {
  let done = 0;
  let total = 0;
  const walk = (list: PreviewTask[]): void => {
    for (const t of list) {
      total += 1;
      if (t.done) done += 1;
      walk(t.children);
    }
  };
  walk(pv.tasks);
  return { done, total };
}

/** Write a single source line back, preserving indentation and trailing block id. */
async function writeTaskLine(
  app: App,
  pv: PreviewData,
  task: PreviewTask,
  change: (raw: string) => string | null
): Promise<boolean> {
  if (!pv.file) return false;
  const nl = newlineOf(pv.text);
  const lines = pv.text.split(/\r?\n/);
  const raw = lines[task.line];
  if (raw === undefined) return false;
  const next = change(raw);
  if (next === null || next === raw) return false;
  lines[task.line] = next;
  const full = lines.join(nl);
  try {
    await app.vault.modify(pv.file, full);
  } catch (_e) {
    new Notice("写回笔记失败：" + pv.file.basename);
    return false;
  }
  pv.text = full;
  task.raw = next;
  clearDocCache(pv.file.path);
  return true;
}

/** Apply many single-line status edits in ONE vault.modify (no partial writes). */
async function writeTaskLines(
  app: App,
  pv: PreviewData,
  edits: Array<{ line: number; next: string }>
): Promise<boolean> {
  if (!pv.file || !edits.length) return false;
  const nl = newlineOf(pv.text);
  const lines = pv.text.split(/\r?\n/);
  for (const e of edits) {
    if (lines[e.line] === undefined) return false;
    lines[e.line] = e.next;
  }
  const full = lines.join(nl);
  try {
    await app.vault.modify(pv.file, full);
  } catch (_e) {
    new Notice("写回笔记失败：" + pv.file.basename);
    return false;
  }
  pv.text = full;
  clearDocCache(pv.file.path);
  return true;
}

function statusChar(done: boolean): string {
  return done ? "x" : " ";
}

/**
 * 0.0.9 cascade:
 *  - checking a task checks EVERY descendant;
 *  - unchecking a task unchecks EVERY descendant;
 *  - after that, each ancestor with children is done iff all children are done
 *    (bottom-up, so a single click can roll up several levels).
 */
async function toggleTask(app: App, pv: PreviewData, task: PreviewTask, done: boolean): Promise<void> {
  const re = /^(\s*-\s*\[)([ xX\/\-?>!])(\])/;
  const edits: Array<{ line: number; next: string }> = [];
  const walk = (t: PreviewTask): void => {
    const raw = pv.text.split(/\r?\n/)[t.line];
    if (raw === undefined) return;
    const m = re.exec(raw);
    if (m) edits.push({ line: t.line, next: m[1] + statusChar(done) + m[3] + raw.slice(m[0].length) });
    t.children.forEach(walk);
  };
  walk(task);

  // Ancestors: recompute from the new value of this subtree upwards.
  const chain: DoneNode[] = [];
  for (let p = task.parent; p; p = p.parent) chain.unshift(p);
  // Reflect the new state on the in-memory tree before computing ancestors.
  const reflect = (t: PreviewTask): void => {
    t.done = done;
    t.status = statusChar(done);
    t.children.forEach(reflect);
  };
  reflect(task);
  const before = chain.map((p) => p.done);
  refreshAncestors(chain);
  chain.forEach((p, i) => {
    if (p.done === before[i]) return;
    const raw = pv.text.split(/\r?\n/)[p.line];
    if (raw === undefined) return;
    const m = re.exec(raw);
    if (m) edits.push({ line: p.line, next: m[1] + statusChar(p.done) + m[3] + raw.slice(m[0].length) });
    p.status = statusChar(p.done);
  });

  if (await writeTaskLines(app, pv, edits)) return;
  // Write failed: roll the in-memory state back to what the note still says.
  reflect(task);
  chain.forEach((p, i) => { p.done = before[i]; p.status = statusChar(before[i]); });
}

async function editTask(app: App, pv: PreviewData, task: PreviewTask, body: string): Promise<void> {
  const re = /^(\s*-\s*\[[ xX\/\-?>!]\]\s*)(.*)$/;
  const changed = await writeTaskLine(app, pv, task, (raw) => {
    const m = re.exec(raw);
    if (!m) return null;
    const tail = /(\s+\^[A-Za-z0-9_-]+)\s*$/.exec(m[2]);
    const suffix = tail ? tail[1] : "";
    return m[1] + body.trim() + suffix;
  });
  if (changed) task.text = body.trim();
}

interface TaskLoc {
  arr: PreviewTask[];
  idx: number;
}
function locateTask(list: PreviewTask[], line: number): TaskLoc | null {
  for (let i = 0; i < list.length; i += 1) {
    if (list[i].line === line) return { arr: list, idx: i };
    const deep = locateTask(list[i].children, line);
    if (deep) return deep;
  }
  return null;
}

function pct(done: number, total: number): number {
  return total > 0 ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : 0;
}

/** 1, 1.1, 1.1.1 … */
function partNo(prefix: string, index: number): string {
  return prefix ? prefix + "." + (index + 1) : String(index + 1);
}

/** True while a touch drag is in progress; suppresses the native HTML5 drag
 *  that some mobile browsers also start on long-press (double reorder). */
let touchDragActive = false;

/**
 * Touch dragging via Pointer Events. Mobile browsers (iOS Safari / Android
 * WebView) barely fire HTML5 dragstart/drop for draggable elements: a long
 * press only produces the native highlight (the "grip turns pale" symptom).
 * Mouse keeps the HTML5 handlers below; this helper reacts ONLY to touch
 * pointers, so the desktop path and the existing regressions stay untouched.
 */
function attachTouchDrag(
  grip: HTMLElement,
  row: HTMLElement,
  rowSelector: string,
  dropClass: string,
  fromId: () => string,
  idOf: (el: HTMLElement) => string,
  onDrop: (from: string, to: string) => void | Promise<void>
): void {
  let startX = 0;
  let startY = 0;
  let active = false;
  let moved = false;
  let hover: HTMLElement | null = null;
  const doc = row.ownerDocument;
  const draggingClass = rowSelector === "tr.tlb-row" ? "tlb-dragging" : "tlb-task-dragging";

  const clearHover = (): void => {
    if (hover) hover.removeClass(dropClass);
    hover = null;
  };
  const targetAt = (x: number, y: number): HTMLElement | null => {
    const fn = (doc as Document & { elementFromPoint?: (x: number, y: number) => Element | null }).elementFromPoint;
    if (typeof fn !== "function") return null;
    const hit = fn.call(doc, x, y);
    if (!hit || typeof hit.closest !== "function") return null;
    const closest = hit.closest(rowSelector);
    return closest && closest !== row ? (closest as HTMLElement) : null;
  };
  const finish = (e: PointerEvent): void => {
    if (!active) return;
    active = false;
    touchDragActive = false;
    const to = moved ? targetAt(e.clientX, e.clientY) : null;
    const from = fromId();
    clearHover();
    row.removeClass(draggingClass);
    const capture = grip as HTMLElement & { releasePointerCapture?: (id: number) => void };
    if (typeof capture.releasePointerCapture === "function") {
      try { capture.releasePointerCapture(e.pointerId); } catch (_err) { /* capture may be gone */ }
    }
    if (to && from) {
      const toId = idOf(to);
      if (toId && toId !== from) void onDrop(from, toId);
    }
  };

  grip.addEventListener("pointerdown", (e: PointerEvent) => {
    if (e.pointerType !== "touch") return; // mouse: keep the HTML5 drag path
    startX = e.clientX;
    startY = e.clientY;
    active = true;
    touchDragActive = true;
    moved = false;
    const capture = grip as HTMLElement & { setPointerCapture?: (id: number) => void };
    if (typeof capture.setPointerCapture === "function") {
      try { capture.setPointerCapture(e.pointerId); } catch (_err) { /* ignore */ }
    }
    if (e.cancelable) e.preventDefault();
  }, { passive: false });

  grip.addEventListener("pointermove", (e: PointerEvent) => {
    if (!active) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!moved && Math.sqrt(dx * dx + dy * dy) < 6) return;
    if (!moved) {
      moved = true;
      row.addClass(draggingClass);
    }
    if (e.cancelable) e.preventDefault();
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
    if (!active) return;
    active = false;
    touchDragActive = false;
    clearHover();
    row.removeClass(draggingClass);
  });
}

/**
 * Render a task body as final preview, not raw markup.
 * Source notes use editor plugins that write inline HTML such as
 * `<span style="background:#affad1">工作部分</span>`. Showing that literally
 * was a real complaint. Only a safe subset is interpreted: the `style`
 * attribute of span (background / background-color / color), plus the common
 * inline tags. Unknown tags and all event handlers are dropped.
 */
function renderRichText(host: HTMLElement, text: string): void {
  const src = String(text ?? "");
  // Tokenize: keep <span style="..."> ... </span> pairs, escape everything else.
  const re = /<span\s+style="([^"]*)">([\s\S]*?)<\/span>/gi;
  let cursor = 0;
  let m: RegExpExecArray | null;
  const appendPlain = (chunk: string): void => {
    if (!chunk) return;
    const parts = chunk.split(/(\n)/);
    for (const part of parts) {
      if (part === "\n") host.createEl("br");
      else if (part) host.appendChild(host.ownerDocument.createTextNode(part));
    }
  };
  while ((m = re.exec(src)) !== null) {
    appendPlain(src.slice(cursor, m.index));
    const span = host.createEl("span", { cls: "tlb-rich-span" });
    const declared = m[1] || "";
    // Whitelist only colour-related declarations.
    const decls = declared.split(";");
    for (const d of decls) {
      const kv = /^\s*(background-color|background|color)\s*:\s*([^;]+?)\s*$/i.exec(d);
      if (!kv) continue;
      const val = kv[2];
      if (!/^#[0-9a-f]{3,8}$|^rgba?\([\d\s.,%]+\)$|^[a-z]+$/i.test(val)) continue;
      if (kv[1].toLowerCase() === "color") span.style.color = val;
      else span.style.backgroundColor = val;
    }
    renderRichText(span, m[2]); // nested spans, text between them
    cursor = re.lastIndex;
  }
  appendPlain(src.slice(cursor));
}

/** Flatten a task tree into one straight list: no nesting, only hierarchical numbers. */
function flattenTasks(list: PreviewTask[], prefix: string, out: FlatTask[]): void {
  for (let i = 0; i < list.length; i += 1) {
    const t = list[i];
    const no = partNo(prefix, i);
    out.push({ task: t, no });
    flattenTasks(t.children, no, out);
  }
}

interface FlatTask {
  task: PreviewTask;
  no: string;
}

// ------------------------------------------------------------------ //
// note picker modal
// ------------------------------------------------------------------ //
/**
 * Search vault notes by `[[` prefix or plain keyword, then pick the whole
 * note, an internal heading, or a block id. The chosen link is handed back to
 * the project modal's "关联笔记" field.
 */
/** 0.4.4: a board project/task hit offered inside the link picker. */
export interface BoardLinkHit {
  label: string;
  detail: string;
  /** obsidian://tlp-jump URI that lands on the board row. */
  link: string;
  /** Display text for the ref row. */
  text: string;
}

// 0.4.4: exported so the plugin-layer regression can drive it directly.
export class NotePickerModal extends Modal {
  private query = "";
  private listEl: HTMLElement | null = null;
  private detailEl: HTMLElement | null = null;

  constructor(
    app: App,
    private onPick: (link: string, file: TFile | null, text?: string) => void,
    private plain = false,
    /** 0.4.4: optional board-wide project/task search (需求 4). */
    private boardSearch?: (q: string) => Promise<BoardLinkHit[]>
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "选择库内笔记" });
    contentEl.createDiv({
      cls: "tlb-hint",
      text: "输入 [[笔记名、完整 [[笔记#标题]] / [[笔记#^块ID]]，或直接输入关键词（同时搜索看板项目/任务）。",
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

  /** Exact-ish note lookup: basename equality first, then path contains. */
  private findNote(name: string): TFile | null {
    const want = name.toLowerCase();
    const all = this.app.vault.getMarkdownFiles();
    return (
      all.find((f) => f.basename === name) ||
      all.find((f) => f.basename.toLowerCase() === want) ||
      all.find((f) => f.path.toLowerCase() === want || f.path.toLowerCase() === want + ".md") ||
      all.find((f) => f.path.toLowerCase().endsWith("/" + want + ".md")) ||
      null
    );
  }

  private async search(): Promise<void> {
    if (!this.listEl) return;
    this.listEl.empty();
    if (this.detailEl) this.detailEl.empty();
    const raw = this.query.trim();

    // 0.4.4 (需求 3): a FULL [[note]] / [[note#heading]] / [[note#^block]]
    // pasted from a note must resolve directly instead of being treated as a
    // keyword (which used to announce「没有匹配的笔记」for any nested target).
    const full = /^\[\[([^\[\]#|]+)(?:#([^\[\]#|]+))?\]\]?$/.exec(raw);
    if (full) {
      const name = full[1].trim();
      const target = full[2] ? full[2].trim() : "";
      const file = this.findNote(name);
      if (!file) {
        this.listEl.createDiv({ cls: "tlb-hint", text: "未找到笔记「" + name + "」，以下是名称相近的笔记：" });
        const q = name.toLowerCase();
        const near = this.app.vault.getMarkdownFiles()
          .filter((f) => f.basename.toLowerCase().includes(q) || f.path.toLowerCase().includes(q))
          .slice(0, 40);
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

    // 0.4.4 (需求 4): plain keywords ALSO search the whole board.
    const q = raw.replace(/^\[\[/, "").replace(/\]\]$/, "").toLowerCase();
    const all = this.app.vault.getMarkdownFiles();
    const hits = (q
      ? all.filter((f) => f.basename.toLowerCase().includes(q) || f.path.toLowerCase().includes(q))
      : all
    ).slice(0, 40);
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
      let board: BoardLinkHit[] = [];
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

  private async showDetail(file: TFile, wantTarget = ""): Promise<void> {
    if (!this.detailEl) return;
    this.detailEl.empty();
    this.detailEl.createEl("h3", { text: file.basename });
    const add = (label: string, link: string, target: TFile): void => {
      const box = this.detailEl as HTMLElement;
      const b = box.createEl("button", { cls: "tlb-picker-item", text: label });
      b.onclick = () => {
        this.onPick(link, target);
        this.close();
      };
    };
    // 0.4.4 (需求 3): when the input carried [[note#target]], offer that exact
    // link first — validated against the file's real headings / block ids.
    if (wantTarget) {
      let text = "";
      try {
        text = await this.app.vault.cachedRead(file);
      } catch (_e) {
        /* cached read unavailable */
      }
      const heads: string[] = [];
      const blocks: string[] = [];
      for (const l of text.split(/\r?\n/)) {
        const hm = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(l);
        if (hm) {
          const hname = headingName(hm[1]);
          if (hname && heads.indexOf(hname) < 0) heads.push(hname);
        }
        const bm = /\s\^([A-Za-z0-9_-]+)\s*$/.exec(l);
        if (bm && blocks.indexOf(bm[1]) < 0) blocks.push(bm[1]);
      }
      const isBlock = wantTarget.charAt(0) === "^";
      const blockId = isBlock ? wantTarget.slice(1) : "";
      const valid = isBlock ? blocks.indexOf(blockId) >= 0 : heads.indexOf(wantTarget) >= 0;
      const box = this.detailEl as HTMLElement;
      const direct = box.createEl("button", {
        cls: "tlb-picker-item tlb-picker-direct",
        text: valid ? "添加 [[" + file.basename + "#" + wantTarget + "]]" : "未找到该" + (isBlock ? "块 ID" : "标题") + "：" + wantTarget,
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
    if (this.plain) return; // the sync-note field needs the note only, not headings / blocks
    if (wantTarget) return; // the direct-add button + full picker below is enough
    let text = "";
    try {
      text = await this.app.vault.cachedRead(file);
    } catch (_e) {
      /* cached read unavailable in this environment */
    }
    if (!text) return;
    const heads: string[] = [];
    const blocks: string[] = [];
    for (const l of text.split(/\r?\n/)) {
      const hm = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(l);
      if (hm) {
        const name = headingName(hm[1]);
        if (name && heads.indexOf(name) < 0) heads.push(name);
      }
      const bm = /\s\^([A-Za-z0-9_-]+)\s*$/.exec(l);
      if (bm && blocks.indexOf(bm[1]) < 0) blocks.push(bm[1]);
    }
    for (const h of heads.slice(0, 80)) add("# " + h, "[[" + file.basename + "#" + h + "]]", file);
    for (const id of blocks.slice(0, 40)) add("^" + id, "[[" + file.basename + "#^" + id + "]]", file);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

// ------------------------------------------------------------------ //
// 0.4.3 — export target picker: search an existing note by keyword, or
// create a new note from the typed name (like Obsidian's note composer).
// ------------------------------------------------------------------ //
class ExportTargetModal extends Modal {
  private query = "";
  private listEl: HTMLElement | null = null;
  private input: HTMLInputElement | null = null;

  constructor(
    app: App,
    private titleText: string,
    private onPick: (file: TFile | null, name: string) => void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: this.titleText });
    contentEl.createDiv({
      cls: "tlb-hint",
      text: "输入关键词匹配现有笔记，或直接输入新笔记名（可含 子文件夹/名称）新建。回车选中第一项。",
    });
    const row = contentEl.createDiv({ cls: "tlb-form-row" });
    this.input = row.createEl("input", { type: "text", placeholder: "笔记名或关键词" });
    this.input.oninput = () => {
      this.query = this.input ? this.input.value : "";
      this.search();
    };
    this.input.onkeydown = (ev: KeyboardEvent) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        const first = this.listEl ? (this.listEl.querySelector("button.tlb-picker-item") as HTMLButtonElement | null) : null;
        if (first) first.click();
      }
    };
    this.listEl = contentEl.createDiv({ cls: "tlb-picker-list" });
    this.search();
  }

  private search(): void {
    if (!this.listEl) return;
    this.listEl.empty();
    const raw = this.query.trim().replace(/^\[\[/, "").replace(/\]\]$/, "");
    // Exact-name hit: appending to that note becomes the first entry.
    const exact = raw
      ? this.app.vault.getMarkdownFiles().find((f) => f.basename === raw || f.path === raw || f.path === raw + ".md")
      : null;
    if (exact) {
      const b = this.listEl.createEl("button", { cls: "tlb-picker-item", text: "追加到「" + exact.basename + "」" });
      b.title = exact.path;
      b.onclick = () => { this.onPick(exact, exact.basename); this.close(); };
    } else if (raw) {
      const b = this.listEl.createEl("button", { cls: "tlb-picker-item", text: "＋ 新建笔记「" + raw + "」" });
      b.onclick = () => { this.onPick(null, raw); this.close(); };
    }
    const q = raw.toLowerCase();
    const all = this.app.vault.getMarkdownFiles();
    const hits = (q ? all.filter((f) => f.basename.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)) : all).slice(0, 30);
    for (const f of hits) {
      if (exact && f.path === exact.path) continue;
      const b = this.listEl.createEl("button", { cls: "tlb-picker-item", text: f.basename });
      b.title = f.path;
      b.onclick = () => { this.onPick(f, f.basename); this.close(); };
    }
    if (!exact && !raw && !hits.length) {
      this.listEl.createDiv({ cls: "tlb-hint", text: "输入笔记名或关键词。" });
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

// ------------------------------------------------------------------ //
// edit modal
// ------------------------------------------------------------------ //
class ProjectModal extends Modal {
  private nameInput: HTMLInputElement | null = null;
  private linkInput: HTMLInputElement | null = null;
  private suggestEl: HTMLElement | null = null;

  constructor(
    app: App,
    private title: string,
    private initial: { name: string; link: string },
    private onSubmit: (data: { name: string; link: string }) => void
  ) {
    super(app);
  }

  onOpen(): void {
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
        if (this.linkInput) this.linkInput.value = link;
      }).open();
    };
    this.suggestEl = linkField.createDiv({ cls: "tlb-picker-suggest" });
    this.suggestEl.style.display = "none";
    this.linkInput.oninput = () => void this.updateSuggest();
    linkRow.createEl("div", {
      cls: "tlb-hint",
      text: "整篇笔记、某个标题下的全部任务、或某个块及其子任务；留空为手工行。",
    });

    const btns = contentEl.createDiv({ cls: "tlb-modal-btns" });
    const cancel = btns.createEl("button", { text: "取消" });
    cancel.onclick = () => this.close();
    const ok = btns.createEl("button", { cls: "tlb-btn-primary", text: "保存" });
    const finish = (): void => {
      const name = (this.nameInput && this.nameInput.value) || "";
      const link = (this.linkInput && this.linkInput.value) || "";
      this.onSubmit({ name, link });
      this.close();
    };
    ok.onclick = finish;
    this.linkInput.onkeydown = (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        finish();
      }
    };
    this.nameInput.onkeydown = (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (this.linkInput) this.linkInput.focus();
      }
    };
  }

  /** Live suggestions while typing `[[note` or `[[note#heading` in the field. */
  private async updateSuggest(): Promise<void> {
    const box = this.suggestEl;
    const input = this.linkInput;
    if (!box || !input) return;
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
      const file = files.find(
        (f) => f.basename.toLowerCase() === base || f.path.toLowerCase().endsWith("/" + base + ".md")
      );
      if (file) {
        let text = "";
        try {
          text = await this.app.vault.cachedRead(file);
        } catch (_e) {
          /* ignore */
        }
        const heads: string[] = [];
        for (const l of text.split(/\r?\n/)) {
          const hm = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(l);
          if (hm) {
            const name = headingName(hm[1]);
            if (name && heads.indexOf(name) < 0) heads.push(name);
          }
        }
        const matched = heads.filter((h) => !sub || h.toLowerCase().includes(sub)).slice(0, 8);
        for (const h of matched) {
          const b = box.createEl("button", { cls: "tlb-picker-item", text: "# " + h });
          b.onclick = () => {
            if (this.linkInput) this.linkInput.value = "[[" + file.basename + "#" + h + "]]";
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
        if (this.linkInput) this.linkInput.value = "[[" + f.basename + "]]";
        box.style.display = "none";
      };
    }
    box.style.display = hits.length ? "block" : "none";
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * 0.3.9: trailing blank lines in the note textarea are meaningless — the
 * note block always gets exactly ONE separator line after it. Keeping trailing
 * empties in the round-trip (they live in task.notes but are dropped by the
 * re-parse) stacked one more "> " + blank pair onto the note block on EVERY
 * open+save cycle. Trim them once, at the source.
 */
function trimTrailingEmptyNotes(lines: string[]): string[] {
  const out = (Array.isArray(lines) ? lines : []).slice();
  while (out.length && String(out[out.length - 1] ?? "").trim() === "") out.pop();
  return out;
}

/**
 * 0.2.4: task note detail window. Browse mode renders gogoga note lines;
 * double-click (or the 编辑 button) switches to edit mode with auto-save.
 * Esc and Ctrl/Cmd+Enter both save and close the window.
 */
class TaskNoteModal extends Modal {
  private editing = false;
  private lastSaved: string | null = null;
  private area: HTMLTextAreaElement | null = null;
  /** 0.3.7: one-shot hint visibility for THIS modal instance. */
  private hintExpanded: boolean;
  constructor(
    app: App,
    private plugin: TaskListPlugin,
    private heading: string,
    private lines: string[],
    private onSave: (lines: string[]) => Promise<void>,
    /** 0.3.8: the Ctrl+hover popover double-click jumps straight into editing. */
    private startInEdit = false
  ) {
    super(app);
    // 0.2.5: a task without notes opens straight into edit mode; existing
    // notes still open in browse mode until double-click / 编辑.
    this.lines = trimTrailingEmptyNotes(Array.isArray(lines) ? lines : []);
    this.editing = this.startInEdit || !this.lines.some((l) => String(l ?? "").trim() !== "");
    this.lastSaved = this.editing ? "" : this.lines.join("\n");
    // 0.3.7: the hint expands on FIRST use only. Once the user folds the
    // expanded hint once (noteHintRead=true), later modals start collapsed;
    // expanding again is one-shot and does NOT persist.
    this.hintExpanded = !getNoteHintRead(this.plugin.settings);
  }

  onOpen(): void {
    this.render();
  }

  private render(): void {
    const el = this.contentEl;
    el.empty();
    el.addClass("tlb-note-modal");
    el.createEl("h2", { text: this.heading || "任务备注" });
    // 0.3.7: collapsible hint — triangle header + one-shot body.
    const hintWrap = el.createDiv({ cls: "tlb-hint-toggle" });
    const head = hintWrap.createDiv({ cls: "tlb-hint-head" });
    const arrow = head.createSpan({ cls: "tlb-hint-arrow", text: this.hintExpanded ? "▾" : "▸" });
    head.createSpan({ cls: "tlb-hint-title", text: "操作说明" });
    const hintBody = hintWrap.createDiv({ cls: "tlb-hint-body" });
    const hint = hintBody.createDiv({ cls: "tlb-hint", text: "双击备注或点「编辑」进入编辑；编辑时自动保存，Esc / Ctrl+Enter 保存并关闭。" });
    if (!this.hintExpanded) hintBody.style.display = "none";
    head.onclick = () => {
      const show = hintBody.style.display === "none";
      hintBody.style.display = show ? "" : "none";
      arrow.textContent = show ? "▾" : "▸";
      // Folding the EXPANDED hint (first use) marks it read: the hint then
      // starts collapsed in every later modal. Re-expanding a collapsed hint
      // is one-shot and keeps noteHintRead untouched, so the next modal
      // hides the hint again.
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
        for (const line of this.lines) box.createDiv({ cls: "tlb-note-line", text: line });
      }
      box.ondblclick = () => this.beginEdit();
      const bar = el.createDiv({ cls: "tlb-modal-btns" });
      const edit = bar.createEl("button", { text: "编辑" });
      edit.onclick = () => this.beginEdit();
      const close = bar.createEl("button", { text: "关闭" });
      close.onclick = () => this.close();
      return;
    }

    const area = el.createEl("textarea", { cls: "tlb-note-area" }) as HTMLTextAreaElement;
    area.value = this.lines.join("\n");
    area.rows = Math.max(4, Math.min(20, this.lines.length + 2));
    this.area = area;
    const state = el.createDiv({ cls: "tlb-hint", text: "编辑中…（自动保存）" });
    area.oninput = () => {
      // 0.3.9: trailing empties are trimmed so auto-save never stores them.
      this.lines = trimTrailingEmptyNotes(String(area.value || "").split(/\r?\n/));
      state.textContent = "已修改，自动保存中…";
      void this.save(true).then(() => { state.textContent = "已自动保存"; });
    };
    area.onkeydown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        void this.saveAndClose();
      } else if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        void this.saveAndClose();
      }
    };
    // 0.2.5: keep a way out for a first-time note that opened in edit mode.
    const bar = el.createDiv({ cls: "tlb-modal-btns" });
    const done = bar.createEl("button", { text: "完成" });
    done.onclick = () => void this.saveAndClose();
    area.focus();
  }

  private beginEdit(): void {
    this.editing = true;
    this.render();
  }

  /** Write lines back to the source note; skip only unchanged snapshots. */
  private async save(silent: boolean): Promise<void> {
    const snapshot = this.lines.join("\n");
    if (this.lastSaved === snapshot) return;
    try {
      await this.onSave(this.lines.slice());
      this.lastSaved = snapshot;
    } catch (_e) {
      if (!silent) new Notice("备注保存失败");
    }
  }

  private async saveAndClose(): Promise<void> {
    if (this.area) {
      // 0.3.9: trim trailing empties BEFORE the unchanged check — an open+
      // save with no edits must not touch the note at all (no blank stacking).
      this.lines = trimTrailingEmptyNotes(String(this.area.value || "").split(/\r?\n/));
    }
    const snapshot = this.lines.join("\n");
    // 0.3.10: an EMPTY snapshot still goes through onSave — the core wipes the
    // whole note region (note lines + leftover "> " lines + blank separators),
    // so opening an empty note and closing it cleans stale blanks instead of
    // stacking them. Non-empty unchanged content still skips the write.
    if (snapshot === this.lastSaved && snapshot !== "") {
      this.close();
      return;
    }
    try {
      await this.onSave(this.lines.slice());
    } catch (_e) {
      new Notice("备注保存失败");
    }
    this.lastSaved = snapshot;
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

// ------------------------------------------------------------------ //
// table view
// ------------------------------------------------------------------ //
/** 0.1.4: paint the progress-bar palette on a view root (no color-mix needed). */
function applyBarColors(root: HTMLElement, settings: BoardSettings): void {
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

class BoardView extends ItemView {
  private previews = new Map<string, PreviewData>();
  /** 0.1.2: done/total for the whole project subtree, keyed by project id. */
  private stats = new Map<string, { done: number; total: number }>();
  private expanded = new Set<string>();
  /** 0.1.6: keep the current search query across re-renders. */
  private searchText = "";
  /** 0.1.7: current page of the (top-anchored, 5-per-page) search results. */
  private searchPage = 0;
  /** 0.1.7: last computed hits, reused when the user flips pages. */
  private searchHits: Array<{
    kind: "project" | "task"; label: string; detail: string;
    projectId: string; line: number; task: PreviewTask | null; notePath: string;
  }> = [];
  /** Newly inserted empty line: keep it visible and open its editor once. */
  private pendingEdit: { id: string; line: number } | null = null;
  /** 0.2.6: search/note jump — keep one target row visible even if done. */
  private revealLine: { id: string; line: number; text: string } | null = null;
  /** 0.2.7: single deadline that owns the reveal window (see armReveal). */
  private revealTimer: number | null = null;
  /** 0.3.8: Ctrl+hover quick note preview popover (desktop only). */
  private notePop: HTMLElement | null = null;
  private notePopTimer: number | null = null;
  /** 0.3.9: track the Ctrl/Cmd key state + currently hovered row. Pointerover
   * alone only fires when ENTERING a row, so pressing Ctrl after the pointer
   * already sat still on a row never popped the preview. With the key state
   * tracked, keydown (and any pointermove) can open it instead. */
  private noteCtrlHeld = false;
  private noteHoverRef: { line: HTMLElement; pv: PreviewData; task: PreviewTask } | null = null;
  /** 0.3.9: task whose popover is currently open (dedupes pointermove re-shows). */
  private notePopTask: PreviewTask | null = null;
  /** 0.3.10: pointer is currently inside the open popover — keep it open even
   * after Ctrl is released, until the pointer leaves the popover. */
  private notePopHovered = false;
  /** 0.4.1: rows that can pop the preview, keyed by row element. One
   * window-level delegated listener resolves the row under the pointer from
   * this map, so a repainted row can never lose its hover wiring. */
  private noteRows = new WeakMap<HTMLElement, { pv: PreviewData; task: PreviewTask }>();
  /** 0.4.1: the row the open popover is pinned to (repositioned on scroll). */
  private notePopAnchor: HTMLElement | null = null;
  constructor(leaf: WorkspaceLeaf, private plugin: TaskListPlugin) {
    super(leaf);
  }

  /** 0.4.1: the popover lives in the document body, outside this view — remove it with the view. */
  onClose(): void {
    this.hideNotePopover();
  }

  getViewType(): string {
    return VIEW_TYPE;
  }
  getDisplayText(): string {
    return "Task List Projector";
  }
  getIcon(): string {
    return "list-checks";
  }

  async onOpen(): Promise<void> {
    // 0.3.9: keep the Ctrl/Cmd state for the note quick-preview. Pressing Ctrl
    // while the pointer already rests on a task row must pop the preview even
    // though pointerover will not fire again until the pointer moves.
    this.registerDomEvent(window, "keydown", (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      if (this.noteCtrlHeld) return;
      this.noteCtrlHeld = true;
      const h = this.noteHoverRef;
      // 0.4.1: never pop for a row that is gone (repainted / closed view).
      if (h && !h.line.isConnected) {
        this.noteHoverRef = null;
        return;
      }
      if (h && this.notePopTask !== h.task) this.showNotePopover(h.line, h.pv, h.task);
    });
    this.registerDomEvent(window, "keyup", (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      this.noteCtrlHeld = false;
      // 0.3.10: the pointer sitting INSIDE the popover keeps it open — only
      // leaving the popover dismisses it. On a row (or elsewhere) the old
      // delayed hide still applies.
      if (this.notePop && !this.notePopHovered) this.scheduleHideNotePopover();
    });
    this.registerDomEvent(window, "blur", () => {
      this.noteCtrlHeld = false;
      this.hideNotePopover();
    });
    // 0.4.1: DELEGATED pointer tracking on the view window. One listener per
    // event resolves the row under the pointer from the row registry
    // (bindNoteHover), so the wiring cannot be lost by a repaint, a child
    // element or a handler that got overwritten. `pointerdown` covers the
    // "Ctrl + left button on the task" gesture as well as plain hovering.
    this.registerDomEvent(window, "pointerover", (e: PointerEvent) => this.onNotePointer(e, "over"));
    this.registerDomEvent(window, "pointermove", (e: PointerEvent) => this.onNotePointer(e, "move"));
    this.registerDomEvent(window, "pointerdown", (e: PointerEvent) => this.onNotePointer(e, "down"));
    this.registerDomEvent(window, "pointerout", (e: PointerEvent) => this.onNotePointer(e, "out"));
    // 0.4.1: the popover is pinned to its row in viewport coordinates, so it
    // must follow the row whenever the board scrolls or the window resizes.
    this.registerDomEvent(window, "scroll", () => this.positionNotePopover(), true);
    this.registerDomEvent(window, "resize", () => this.positionNotePopover());
    await this.render();
  }

  /** 0.4.1: resolve the preview-able row under the pointer (rows register via bindNoteHover). */
  private noteRowFrom(e: Event): { line: HTMLElement; pv: PreviewData; task: PreviewTask } | null {
    const target = e.target as Element | null;
    if (!target || typeof target.closest !== "function") return null;
    const row = target.closest("[data-tlb-note-row]") as HTMLElement | null;
    if (!row) return null;
    const ref = this.noteRows.get(row);
    return ref ? { line: row, pv: ref.pv, task: ref.task } : null;
  }

  /** 0.4.1: one handler for pointerover / pointermove / pointerdown / pointerout. */
  private onNotePointer(e: PointerEvent, kind: "over" | "move" | "down" | "out"): void {
    const row = this.noteRowFrom(e);
    if (kind === "out") {
      if (!row) return;
      // pointerout also fires when moving between children of the SAME row.
      const rt = e.relatedTarget as Node | null;
      if (rt && row.line.contains(rt)) return;
      if (this.noteHoverRef && this.noteHoverRef.line === row.line) this.noteHoverRef = null;
      // 0.3.10: moving into the popover keeps it open.
      if (this.notePop && rt && this.notePop.contains(rt)) {
        this.cancelHideNotePopover();
        return;
      }
      if (this.notePopHovered) return;
      this.scheduleHideNotePopover();
      return;
    }
    if (!row) return;
    this.noteHoverRef = row;
    if (!(e.ctrlKey || e.metaKey || this.noteCtrlHeld)) return;
    // Back on the row this popover belongs to: keep the one that is open.
    if (this.notePop && this.notePopTask === row.task) {
      this.cancelHideNotePopover();
      return;
    }
    this.showNotePopover(row.line, row.pv, row.task);
  }

  /** Load (and cache) one project's own preview. */
  private async previewFor(item: ProjectItem): Promise<PreviewData> {
    let pv = this.previews.get(item.id);
    if (!pv || pv.link !== item.link) {
      pv = await loadPreview(this.app, item.link, "", getEmptyTaskMode(this.plugin.settings));
      this.previews.set(item.id, pv);
    }
    return pv;
  }

  /**
   * 0.1.2: a project row counts every task in its subtree, manual or auto,
   * expanded or collapsed. Identical source lines are deduplicated so a
   * whole-note parent plus its heading children never double-count.
   */
  private async collectStats(): Promise<void> {
    const taskKeys = new Map<string, Map<string, boolean>>();
    const walk = async (list: ProjectItem[]): Promise<void> => {
      for (const item of list) {
        await walk(item.children || []);
        const pv = await this.previewFor(item);
        const own = new Map<string, boolean>();
        const prefix = pv.file ? pv.file.path : "link:" + pv.link;
        const add = (tasks: PreviewTask[]): void => {
          for (const task of tasks) {
            const key = prefix + "#" + task.line;
            if (!own.has(key)) own.set(key, task.done);
            add(task.children);
          }
        };
        add(pv.tasks);
        for (const child of item.children || []) {
          const sub = taskKeys.get(child.id);
          if (!sub) continue;
          for (const [key, done] of sub) if (!own.has(key)) own.set(key, done);
        }
        taskKeys.set(item.id, own);
        let done = 0;
        for (const value of own.values()) if (value) done += 1;
        this.stats.set(item.id, { done, total: own.size });
      }
    };
    await walk(this.plugin.settings.projects);
  }

  /** Jump to an EXISTING note (never create a same-named one). */
  private async jumpTo(link: string): Promise<void> {
    // 0.4.4 (需求 1/2): board-jump URIs land on the board row itself —
    // clicking a ref row that holds 复制当前项目/任务链接 output behaves like
    // the pinned summary's jump button.
    if (String(link).indexOf("obsidian://tlp-jump?") === 0) {
      try {
        const u = new URL(String(link));
        const pid = u.searchParams.get("project") || "";
        const lineN = Number(u.searchParams.get("line") ?? "-1");
        await this.focusFromLink(pid, Number.isFinite(lineN) ? lineN : -1, u.searchParams.get("name") || "");
      } catch (_e) {
        new Notice("看板跳转链接无法解析：" + link);
      }
      return;
    }
    const sub = parseLink(link);
    if (!sub || !sub.path) return;
    const file = fileFor(this.app, sub.path, "");
    if (!file) {
      new Notice("找不到已存在的笔记：" + sub.path);
      return;
    }
    // 0.4.6 (需求 3): jumps OUT of the board (opening a note) are no longer
    // recorded — 返回前一位置 only walks the in-board jump stack.
    const leaf = this.app.workspace.getLeaf(true);
    try {
      const state: Record<string, unknown> = {};
      if (sub.heading) state.subpath = "#" + sub.heading;
      else if (sub.block) state.subpath = "#^" + sub.block;
      await leaf.openFile(file, Object.keys(state).length ? { eState: state } : undefined);
    } catch (_e) {
      // older API fallback: full path keeps Obsidian from creating a new note
      const tail = sub.heading ? "#" + sub.heading : sub.block ? "#^" + sub.block : "";
      await this.app.workspace.openLinkText(file.path + tail, "", false);
    }
  }

  async render(): Promise<void> {
    const el = this.contentEl;
    // 0.3.8: a full repaint invalidates the Ctrl+hover popover anchor row.
    this.hideNotePopover();
    // 0.3.9: the hovered row element is detached by the repaint too.
    this.noteHoverRef = null;
    el.empty();
    el.addClass("tlb-view");
    applyBarColors(el, this.plugin.settings);
    // 0.2.3: board-level font size; CSS uses var(--tlb-font-size, 14px).
    el.style.setProperty("--tlb-font-size", getFontSize(this.plugin.settings) + "px");

    const bar = el.createDiv({ cls: "tlb-toolbar" });
    // 0.3.8:「顶部按钮图标显示」— icons only, no text labels; titles keep
    // the affordance. Especially useful on narrow phone toolbars.
    const iconOnly = getToolbarIconOnly(this.plugin.settings);
    const mkBtn = (icon: string, label: string, extraCls = ""): HTMLButtonElement => {
      const b = bar.createEl("button", { cls: "tlb-btn" + (extraCls ? " " + extraCls : "") });
      if (iconOnly) {
        // NOTE: no :has() styling — this Obsidian build doesn't support it.
        b.addClass("tlb-btn-icon");
        setIcon(b, icon);
      } else b.textContent = label;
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
      // 0.2.1: refresh re-derives heading children (merge-style, memory-aware)
      // and returns the board to the all-collapsed initial state.
      // 0.2.8: was `rederiveAll()` — a method that does not exist on the
      // plugin, so every click threw and refresh silently did NOTHING.
      await this.plugin.rederiveHeadingTrees();
      for (const v of this.plugin.boardViews()) v.collapseAll();
      await this.plugin.save();
      await this.render();
    };
    const settings = mkBtn("settings", "设置");
    settings.title = "打开插件设置";
    settings.onclick = () => {
      const app2 = this.app as App & { setting?: { open: () => void; openTabById: (id: string) => void } };
      try {
        if (app2.setting) {
          app2.setting.open();
          app2.setting.openTabById("tasklist-projector");
        } else {
          new Notice("请在 设置 → 第三方插件 → Task List Projector 中管理项目");
        }
      } catch (_e) {
        new Notice("请在 设置 → 第三方插件 → Task List Projector 中管理项目");
      }
    };
    const total = countAll(this.plugin.settings);
    const totalLabel = bar.createEl("span", { cls: "tlb-count", text: "共 " + total + " 项" });
    totalLabel.title = "项目树中的项目/子项目总数（不是搜索结果数；搜索结果条显示在工具栏下方，删除关键词后即隐藏）";
    // 0.1.7: desktop toolbar collapse button (same action as the floating one
    // and the registered command), so it is always reachable while browsing.
    const fold = mkBtn("chevrons-down-up", "⇱ 折叠全部", "tlb-fold-btn");
    fold.title = "一键折叠全部项目和任务（可绑定快捷键：折叠/展开全部项目和任务）";
    fold.onclick = () => void this.plugin.toggleAllPanels();
    // 0.3.4: 关联 toggle — replaces the removed ⇄ swap button. It mirrors the
    // settings switch linkNoteTask: ON = plain "关联"; OFF = struck-through,
    // dimmed "关联" (reads as 不关联). Same data field, two ways to flip it.
    const linkBtn = mkBtn("link", "关联", "tlb-link-btn");
    const paintLinkBtn = (): void => {
      const on = getLinkNoteTask(this.plugin.settings);
      linkBtn.classList.toggle("tlb-link-on", on);
      linkBtn.classList.toggle("tlb-link-off", !on);
      // 0.3.8: in icon-only mode the icon itself carries the state.
      if (iconOnly) setIcon(linkBtn, on ? "link" : "link-off");
      linkBtn.title = on
        ? "任务笔记与任务项关联：已开启——分屏时点击笔记里的任务行，看板自动定位高亮。点击关闭"
        : "任务笔记与任务项关联：已关闭。点击开启";
    };
    paintLinkBtn();
    linkBtn.onclick = () => {
      this.plugin.settings.linkNoteTask = !getLinkNoteTask(this.plugin.settings);
      void this.plugin.save().then(paintLinkBtn);
    };
    // 0.1.6: whole-board search (project name / note / task text / note lines).
    const search = bar.createEl("input", { cls: "tlb-search", type: "search" });
    search.placeholder = "搜索项目 / 任务 / 备注（空格=并且，OR=或者，-排除）";
    search.title = "多关键词搜索（0.3.8，与 Ob 原生一致）：空格分隔=并且（如「会议 工作」）；大写 OR=或者（如「会议 OR 工作」）；-前缀=排除（如「会议 -工作」）。范围：项目名、关联笔记、任务文本与备注行；点结果定位跳转";
    search.value = this.searchText;
    const onSearchInput = (): void => {
      this.searchText = search.value || "";
      this.searchPage = 0;
      void this.runSearch(this.searchText);
    };
    search.oninput = onSearchInput;
    // 0.1.7: the native "x" on type=search fires `search` (and sometimes not
    // `input`) — handle both so clearing the keyword hides the result strip.
    search.onsearch = onSearchInput;
    // 0.2.9: an explicit × after the keyword box clears it in one click
    // (the native search-x is unreliable across themes). Hidden when empty.
    const clearBtn = bar.createEl("button", {
      cls: "tlb-op tlb-search-clear", text: "×",
      title: "清空搜索关键词并隐藏搜索结果",
    });
    clearBtn.onclick = () => {
      search.value = "";
      this.searchText = "";
      this.searchPage = 0;
      void this.runSearch("");
    };
    if (!this.searchText.trim()) clearBtn.addClass("tlb-search-clear-off");

    // 0.1.7: results strip sits directly UNDER the toolbar, above the table.
    const searchResults = el.createDiv({ cls: "tlb-search-results" });
    if (!this.searchText.trim()) searchResults.addClass("tlb-search-hidden");

    const table = el.createEl("table", { cls: "tlb-table" });
    const thead = table.createEl("thead");
    const hr = thead.createEl("tr");
    hr.createEl("th", { cls: "tlb-c-num", text: "" });
    hr.createEl("th", { cls: "tlb-c-name", text: "项目" });
    hr.createEl("th", { cls: "tlb-c-count", text: "完成/总数" });
    hr.createEl("th", { cls: "tlb-c-bar", text: "进度" });
    const tbody = table.createEl("tbody");

    // 0.1.2: aggregate the whole subtree before drawing any row.
    await this.collectStats();
    // 0.2.1: drop 关联 rows whose anchor project no longer exists.
    if (pruneRefLinks(this.plugin.settings, (pid) => !!findItem(this.plugin.settings, pid))) {
      await this.plugin.save();
    }

    // ---- 置顶汇总（0.0.9）：选中任务在本列表重复显示，Ctrl+点击跳回原项目 ----
    await this.drawPinned(tbody);

    const draw = async (list: ProjectItem[], depth: number, prefix: string): Promise<void> => {
      for (let i = 0; i < list.length; i += 1) {
        const item = list[i];
        const num = partNo(prefix, i);
        const row = tbody.createEl("tr", { cls: "tlb-row" });
        row.setAttribute("draggable", "true");
        row.dataset.id = item.id;
        if (depth) row.addClass("tlb-child");
        row.style.setProperty("--tlb-depth", String(depth));

        // column 1: drag grip + hierarchical number + expand toggle
        const numTd = row.createEl("td", { cls: "tlb-c-num" });
        const numBox = numTd.createDiv({ cls: "tlb-num-box" });
        const rowGrip = numBox.createEl("span", { cls: "tlb-grip tlb-row-grip", text: "⠿" });
        rowGrip.title = "拖动调整同级项目顺序";
        if (item.children.length) {
          const tg = numBox.createEl("button", { cls: "tlb-toggle", text: item.collapsed ? "▸" : "▾" });
          tg.onclick = async (e: MouseEvent) => {
            e.stopPropagation();
            // 0.1.9: expanding via the toggle also honours exclusive expand.
            if (item.collapsed) this.collapsePreviousExpand(item.id);
            toggleCollapsed(this.plugin.settings, item.id);
            await this.plugin.save();
            await this.render();
          };
        } else {
          numBox.createEl("span", { cls: "tlb-toggle-ph" });
        }
        numBox.createEl("span", { cls: "tlb-num", text: compactNumber(num) });

        // column 2: wikilink name + row actions
        const nameTd = row.createEl("td", { cls: "tlb-c-name" });
        const linkEl = nameTd.createEl("a", { cls: "internal-link tlb-name", text: displayName(item) });
        linkEl.title = item.link || "手工行";
        const parentId = findParentId(this.plugin.settings, item.id);
        linkEl.onclick = async (e: MouseEvent) => {
          e.preventDefault();
          if (!item.link) {
            this.editProject(item.id, parentId);
            return;
          }
          await this.jumpTo(item.link);
        };
        const ops = nameTd.createSpan({ cls: "tlb-row-ops" });
        const addChild = ops.createEl("button", { cls: "tlb-op", text: "＋子项", title: "添加子项目" });
        addChild.onclick = (e: MouseEvent) => { e.stopPropagation(); this.editProject(null, item.id); };
        const pinnedProject = isProjectPinned(this.plugin.settings, item.id);
        const pinProjectBtn = ops.createEl("button", {
          cls: "tlb-op", text: pinnedProject ? "★" : "☆",
          title: pinnedProject ? "从置顶汇总移除该子项目" : "把该子项目加入置顶汇总",
        });
        pinProjectBtn.onclick = async (e: MouseEvent) => {
          e.stopPropagation();
          if (pinnedProject) unpinProject(this.plugin.settings, item.id);
          else pinProject(this.plugin.settings, item.id, displayName(item));
          await this.plugin.save();
          await this.render();
        };
        const edit = ops.createEl("button", { cls: "tlb-op", text: "✎", title: "编辑" });
        edit.onclick = (e: MouseEvent) => { e.stopPropagation(); this.editProject(item.id, parentId); };
        const del = ops.createEl("button", { cls: "tlb-op tlb-op-danger", text: "×", title: "删除（移入已删除项目）" });
        del.onclick = async (e: MouseEvent) => {
          e.stopPropagation();
          if (!window.confirm("删除「" + displayName(item) + "」及其所有子项目？项目会进入「已删除项目」备份。")) return;
          // 0.2.1: deleting a derived heading child is remembered per parent,
          // so refresh / reload does not resurrect it (unless re-added by hand).
          this.plugin.rememberAutoDeletionFor(item);
          trashProject(this.plugin.settings, item.id, Date.now());
          await this.plugin.save();
          await this.render();
        };
        // 0.1.0: right-click a completed project to archive it.
        row.oncontextmenu = (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          const menu = new Menu(this.app);
          menu.addItem((mi) => mi.setTitle("存档该项目").setIcon("archive")
            .onClick(() => void this.archiveProject(item.id)));
          // 0.4.3: export this project subtree into a note (block-id links).
          menu.addItem((mi) => mi.setTitle("项目导出到笔记…").setIcon("file-output")
            .onClick(() => void this.exportProject(item)));
          const isPinnedProject = isProjectPinned(this.plugin.settings, item.id);
          menu.addItem((mi) => mi.setTitle(isPinnedProject ? "取消置顶（移出汇总）" : "置顶该子项目到汇总")
            .setIcon(isPinnedProject ? "x" : "pin")
            .onClick(() => {
              if (isPinnedProject) unpinProject(this.plugin.settings, item.id);
              else pinProject(this.plugin.settings, item.id, displayName(item));
              void this.plugin.save().then(() => this.render());
            }));
          // 0.1.9: collapse everything from any row's context menu.
          menu.addItem((mi) => mi.setTitle("折叠全部项目和任务").setIcon("chevrons-down-up")
            .onClick(() => void this.plugin.toggleAllPanels()));
          // 0.2.1: attach a link row / copy this row's wikilink / go back.
          // 0.4.4 (需求 1): copy now yields a board-jump link like the pinned
          // summary — clicking it (from a note or a ref row) lands on the row.
          const copyName = displayName(item) || "项目";
          this.addRefMenuItems(menu, item.id, { link: this.boardUri(item.id, -1, copyName), text: copyName }, "项目");
          menu.showAtMouseEvent(e);
        };

        // preview data (cached, in-memory)
        const pv = await this.previewFor(item);
        const stat = this.stats.get(item.id) || countPreview(pv);
        const value = pct(stat.done, stat.total);
        const isOpen = this.expanded.has(item.id);

        // 0.1.5 / 0.1.8: a top-level project without a linked note is a pure
        // group — but once its sub-projects contribute tasks it MUST show the
        // aggregated done/total (collectStats already merges every descendant).
        // The "—" placeholder only stays when the whole subtree has no task.
        const groupOnly = depth === 0 && !item.link && stat.total === 0;
        const countTd = row.createEl("td", {
          cls: groupOnly ? "tlb-c-count" : "tlb-c-count tlb-clickable",
          text: groupOnly ? "—" : stat.done + "/" + stat.total,
        });
        // 0.2.1: stats/bar click is a true TOGGLE on every level — a collapsed
        // parent unfolds its next level of sub-projects, an unfolded parent
        // folds its whole subtree back; leaf rows keep the task-pane toggle.
        // A parent whose children are ONLY auto whole-note twins of its own
        // link (0.1.5 migration artifacts) still counts as a leaf row.
        const expandFromStats = (e: MouseEvent): void => {
          e.stopPropagation();
          // 0.3.6: meaningful children = hasRealChildren (shared helper).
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
        const statsTitle = item.children.length
          ? (item.collapsed
              ? (getNoAggregateChildren(this.plugin.settings) ? "点击展开下一级子项目" : "点击展开子项目与父级汇总清单")
              : (getNoAggregateChildren(this.plugin.settings) ? "点击折叠收起子项目" : "点击折叠收起子项目与汇总清单"))
          : "点击展开任务";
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
          track.createDiv({ cls: "tlb-seg tlb-todo" }).style.width = (100 - value) + "%";
          barTd.createEl("span", { cls: "tlb-pct", text: value + "%" });
        }

        // drag & drop reorder within the same level (mouse + touch)
        const dropProject = async (from: string, to: string): Promise<void> => {
          if (from && from !== to && reorder(this.plugin.settings, from, to)) {
            await this.plugin.save();
            await this.render();
          }
        };
        row.ondragstart = (e: DragEvent) => {
          if (touchDragActive) {
            if (typeof e.preventDefault === "function") e.preventDefault();
            return;
          }
          if (e.dataTransfer) e.dataTransfer.setData("text/plain", item.id);
          row.addClass("tlb-dragging");
        };
        row.ondragend = () => row.removeClass("tlb-dragging");
        row.ondragover = (e: DragEvent) => { e.preventDefault(); row.addClass("tlb-drop-target"); };
        row.ondragleave = () => row.removeClass("tlb-drop-target");
        row.ondrop = async (e: DragEvent) => {
          e.preventDefault();
          row.removeClass("tlb-drop-target");
          await dropProject(e.dataTransfer ? e.dataTransfer.getData("text/plain") : "", item.id);
        };
        attachTouchDrag(rowGrip, row, "tr.tlb-row", "tlb-drop-target", () => item.id,
          (node) => (node as HTMLElement).dataset.id || "", dropProject);

        // 0.2.1: virtual 关联 rows anchored to this project (child-like rows).
        if (!item.collapsed) this.drawRefRows(tbody, item.id, depth + 1);

        if (hasRealChildren(item)) {
          // 0.3.6: with「父级不汇总全部子任务」OFF (default), EXPANDING the
          // parent's tree itself reveals the merged pane (汇总A). Since 0.2.1
          // the stats click toggles the tree only, which left the merged pane
          // with NO click path at all — turning the switch off then "did
          // nothing". Setting ON keeps the old behaviour: paneless unless a
          // search jump forces this very pane (0.2.7 reveal exception).
          const revealForced = !!(this.revealLine && this.revealLine.id === item.id);
          const showMerged = getNoAggregateChildren(this.plugin.settings)
            ? isOpen && revealForced
            : !item.collapsed || isOpen || revealForced;
          if (showMerged) {
            const sources = await this.collectAggregateSources(item);
            this.drawPreview(tbody, item.id, pv, sources);
          }
        } else if (isOpen) {
          this.drawPreview(tbody, item.id, pv);
        }
        if (!item.collapsed && item.children.length) await draw(item.children, depth + 1, num);
      }
    };
    await draw(this.plugin.settings.projects, 0, "");

    if (!this.plugin.settings.projects.length) {
      el.createDiv({
        cls: "tlb-empty",
        text: "还没有项目。点上方「＋ 添加项目」，或在 设置 → 第三方插件 → Task List Projector 中设置页添加。",
      });
    }
    // 0.2.9 / 0.3.2: the FAB docks to the VIEW CONTAINER (not the scrolling
    // content). Two round nodes joined by a slim waist (a figure-8): the left
    // node collapses everything; hovering the FAB expands it horizontally and
    // reveals the right node = back to board top. Draggable + remembered.
    // Exactly one per board view: any stale copy is removed first.
    const host = this.containerEl as HTMLElement;
    const staleFab = host.querySelector("button.tlb-fab");
    if (staleFab) staleFab.remove();
    const fab = host.createEl("button", {
      cls: "tlb-fab",
      title: "折叠圆：一键折叠全部项目和任务（全部折叠时再点则全部展开）。悬停横向展开，右侧圆＝返回看板顶部。按住可拖动调整位置（自动记忆）",
    });
    fab.createEl("span", { cls: "tlb-fab-node tlb-fab-fold", text: this.plugin.collapseFabText });
    fab.createEl("span", { cls: "tlb-fab-waist" });
    fab.createEl("span", { cls: "tlb-fab-node tlb-fab-top", text: "⤒", attr: { "aria-label": "返回顶部" } });
    if (!host.style.position || host.style.position === "static") host.style.position = "relative";
    fab.style.touchAction = "none";
    const applyFabPos = (left: number, top: number): void => {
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
    if (savedFab) applyFabPos(savedFab.left, savedFab.top);
    let fabDragMoved = false;
    let fabSuppressClick = false;
    let fabDragging = false;
    let fabStartX = 0;
    let fabStartY = 0;
    let fabBaseX = 0;
    let fabBaseY = 0;
    fab.onclick = (ev?: MouseEvent) => {
      // A real drag ends with a synthetic click — swallow it, do NOT toggle.
      if (fabSuppressClick) { fabSuppressClick = false; return; }
      // 0.3.2: clicks dispatch by node — the right (top) circle scrolls the
      // board back to the top; anything else (left circle, waist) toggles.
      const t = ev ? (ev.target as HTMLElement | null) : null;
      if (t && typeof t.closest === "function" && t.closest(".tlb-fab-top")) {
        this.scrollToBoardTop();
        return;
      }
      void this.plugin.toggleAllPanels();
    };
    fab.onpointerdown = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      fabDragging = true;
      fabDragMoved = false;
      fabStartX = ev.clientX;
      fabStartY = ev.clientY;
      const fr = fab.getBoundingClientRect();
      const hr = host.getBoundingClientRect();
      fabBaseX = fr.left - hr.left;
      fabBaseY = fr.top - hr.top;
      try {
        (fab as unknown as { setPointerCapture: (id: number) => void }).setPointerCapture(ev.pointerId);
      } catch (_e) { /* jsdom / older engines */ }
    };
    fab.onpointermove = (ev: PointerEvent) => {
      if (!fabDragging) return;
      const dx = ev.clientX - fabStartX;
      const dy = ev.clientY - fabStartY;
      if (!fabDragMoved && Math.abs(dx) + Math.abs(dy) < 6) return;
      fabDragMoved = true;
      applyFabPos(fabBaseX + dx, fabBaseY + dy);
      if (typeof ev.preventDefault === "function") ev.preventDefault();
    };
    const endFabDrag = async (): Promise<void> => {
      if (!fabDragging) return;
      fabDragging = false;
      if (!fabDragMoved) return; // plain click → onclick activates
      fabDragMoved = false;
      fabSuppressClick = true;
      setFabPos(this.plugin.settings, fabCurX, fabCurY);
      await this.plugin.save();
    };
    fab.onpointerup = () => { void endFabDrag(); };
    fab.onpointercancel = () => { fabDragging = false; };

    // A pending new-line edit is consumed by drawPreview; drop any stale one.
    this.pendingEdit = null;
    if (this.searchText.trim()) void this.runSearch(this.searchText);
  }

  /**
   * 0.1.6: search the whole board. Matches project names, linked notes, task
   * text and the indented note lines under each task. Results are display-only
   * and jump to the board row (plus an optional jump to the source note line).
   */
  private async runSearch(query: string): Promise<void> {
    const box = this.contentEl.querySelector(".tlb-search-results") as HTMLElement | null;
    if (!box) return;
    box.empty();
    const q = String(query || "").trim().toLowerCase();
    // 0.3.8: multi-keyword grammar (AND by spaces / uppercase OR / -prefix
    // excludes). Falls back to the old single-keyword `includes` when the
    // query parses to plain one-word AND, but the code path is unified.
    const parsedQ = parseSearchQuery(String(query || ""));
    const hayMatch = (hay: string): boolean =>
      parsedQ ? matchSearchQuery(hay.toLowerCase(), parsedQ) : hay.toLowerCase().includes(q);
    // 0.2.9: the toolbar × clears the keyword — keep its visibility in sync.
    const clearBtn = this.contentEl.querySelector("button.tlb-search-clear") as HTMLElement | null;
    if (clearBtn) {
      if (q) clearBtn.removeClass("tlb-search-clear-off");
      else clearBtn.addClass("tlb-search-clear-off");
    }
    // 0.1.7: clearing the keyword (typing or the native "x") hides the whole strip.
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

  /**
   * 0.4.4: hit collection shared by the toolbar search (runSearch) and the
   * link picker's board section (boardLinkHits, 需求 4). Matches project
   * names, linked notes, task text and note lines — de-duplicated as before.
   */
  private async collectSearchHits(query: string): Promise<Array<{
    kind: "project" | "task"; label: string; detail: string;
    projectId: string; line: number; task: PreviewTask | null; notePath: string;
  }>> {
    const parsedQ = parseSearchQuery(String(query || ""));
    const q = String(query || "").trim().toLowerCase();
    const hayMatch = (hay: string): boolean =>
      parsedQ ? matchSearchQuery(hay.toLowerCase(), parsedQ) : hay.toLowerCase().includes(q);
    const hits: Array<{
      kind: "project" | "task"; label: string; detail: string;
      projectId: string; line: number; task: PreviewTask | null; notePath: string;
    }> = [];
    // 0.2.3: de-duplicate task hits by note + source line + text. The same
    // task reached via several projects (or a parent aggregate) used to show
    // up as multiple identical results.
    const seenTasks = new Set<string>();
    const walk = async (list: ProjectItem[]): Promise<void> => {
      for (const item of list) {
        const name = displayName(item);
        const noteText = (item.link || "").replace(/\[\[|\]\]/g, "");
        if (hayMatch(name + " " + noteText)) {
          hits.push({ kind: "project", label: name || "手工行", detail: noteText || "无关联笔记", projectId: item.id, line: -1, task: null, notePath: "" });
        }
        const pv = await this.previewFor(item);
        if (pv.file) {
          const flat: FlatTask[] = [];
          flattenTasks(pv.tasks, "", flat);
          for (const f of flat) {
            const notes = (f.task.notes || []).join(" ");
            const hay = f.task.text + " " + notes + " " + pv.file.basename;
            if (hayMatch(hay)) {
              const key = (pv.file ? pv.file.path : "link:" + item.link) + "#" + f.task.line + "#" + f.task.text;
              if (seenTasks.has(key)) continue;
              seenTasks.add(key);
              hits.push({
                kind: "task",
                label: f.task.text || "（空清单项）",
                detail: name + " · 第 " + (f.task.line + 1) + " 行" + (notes ? " · 备注：" + notes.slice(0, 40) : ""),
                projectId: item.id,
                line: f.task.line,
                task: f.task,
                // 0.2.7: remember the source note so the click can resolve the
                // project that REALLY owns this line (deepest owner wins).
                notePath: pv.file ? pv.file.path : "",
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

  /** 0.1.7: paint one page (5 hits) plus pager. Does not re-render the board. */
  private renderSearchPage(box: HTMLElement, query: string): void {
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
    prev.onclick = () => { this.searchPage -= 1; this.renderSearchPage(box, query); };
    const next = pager.createEl("button", { cls: "tlb-op", text: "下一页 →" });
    next.disabled = this.searchPage >= pages - 1;
    next.onclick = () => { this.searchPage += 1; this.renderSearchPage(box, query); };
    head.title = query;
    for (const hit of slice) {
      const row = box.createDiv({ cls: "tlb-search-hit" });
      const btn = row.createEl("button", { cls: "tlb-search-jump", text: (hit.kind === "project" ? "◈ " : "☑ ") + hit.label });
      btn.title = "点击定位到看板位置：" + hit.detail;
      btn.onclick = () => {
        // 0.4.7: the jump's "previous position" is the SEARCH VIEW itself
        // (query + page), not the last landing row — so 返回前一位置 restores
        // the result strip even when the target row equals lastFocus.
        void this.focusSearchHitFromResults(hit);
      };
      row.createSpan({ cls: "tlb-hint", text: hit.detail });
      if (hit.kind === "task" && hit.task) {
        const pv = this.previews.get(hit.projectId);
        if (pv) {
          const src = row.createEl("button", { cls: "tlb-op", text: "↗源笔记", title: "打开源笔记并定位该任务行" });
          src.onclick = () => void this.jumpToTask(pv, hit.task as PreviewTask);
          // 0.3.10: search-result rows get the SAME Ctrl/Cmd+hover note
          // preview as task rows — hovering a hit that shows「备注：…」pops
          // the full note popover (double-click there opens the editor).
          this.bindNoteHover(row, pv, hit.task);
        }
      }
    }
  }

  /**
   * 0.2.7: stable search jump. The hit's projectId is the project the search
   * happened to walk first — very often a whole-note parent whose merged pane
   * is NEVER drawn when「父级不汇总全部子任务」is on, so focusing it can never
   * find a row (the recurring "search jump does nothing" failure). Resolve the
   * DEEPEST project whose preview really owns this (note, line) first — its
   * own panel renders the row — and only fall back to the raw hit id when the
   * resolution fails.
   */
  private async focusSearchHit(hit: { projectId: string; line: number; task: PreviewTask | null; notePath: string }): Promise<void> {
    const text = hit.task ? hit.task.text : "";
    // revealNoteLine(true) = the row was revealed IN the board (0.2.5/0.2.7).
    if (hit.notePath && (await this.revealNoteLine(hit.notePath, hit.line, text))) return;
    await this.focusTask(hit.projectId, hit.line, text);
  }

  /**
   * 0.4.7: a jump STARTED from the search-result strip. Its origin is the
   * search view (keyword + page) — pushed onto the back-stack as a search
   * entry so 返回前一位置 re-opens the result strip, exactly "从哪里跳转过来
   * 的，就跳回哪里". The automatic lastFocus push is held for this jump, so
   * the stack keeps exactly one entry per search jump. Both landing paths
   * (revealNoteLine / focusTask) stay in the board, so the entry always pays
   * off; the「↗源笔记」button leaves the board and never reaches here.
   */
  private async focusSearchHitFromResults(hit: {
    kind: "project" | "task"; projectId: string; line: number;
    task: PreviewTask | null; notePath: string;
  }): Promise<void> {
    const q = String(this.searchText || "").trim();
    if (!q) {
      if (hit.kind === "project") await this.focusProject(hit.projectId);
      else await this.focusSearchHit(hit);
      return;
    }
    this.pushSearchNav(q, this.searchPage);
    this.navPushHold = true;
    try {
      if (hit.kind === "project") await this.focusProject(hit.projectId);
      else await this.focusSearchHit(hit);
    } finally {
      this.navPushHold = false;
    }
  }

  /** 0.4.7: record the current search view (keyword + page) on the back-stack. */
  private pushSearchNav(query: string, page: number): void {
    const h = this.plugin.navHistory;
    const last = h[h.length - 1];
    if (last && last.kind === "search" && last.query === query && last.page === page) return;
    h.push({ kind: "search", query, page });
    if (h.length > 50) h.splice(0, h.length - 50);
  }

  /** Expand ancestors and scroll to a project row without losing the search box. */
  private async focusProject(id: string): Promise<void> {
    // 0.4.6: the previous landing becomes the "previous position" for this
    // jump (skipped when re-focusing the same row or during a ref jump whose
    // anchor was already pushed).
    const from = this.lastFocus;
    if (from && !this.navPushHold && !(from.projectId === id && from.line === -1)) this.pushBoardNav(from);
    const changed = this.expandAncestors(id);
    if (changed) await this.plugin.save();
    await this.render();
    const target = byData(this.contentEl, "tr.tlb-row", "id", id);
    if (!target) { new Notice("未找到该项目行"); return; }
    target.addClass("tlb-task-flash");
    if (typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "center" });
    this.flashOff(target);
    // 0.4.6: remember the landing row for the back-stack.
    const it = findItem(this.plugin.settings, id);
    this.lastFocus = { projectId: id, line: -1, name: it ? displayName(it) : "" };
  }

  /**
   * Expand the owner project, then scroll+flash its exact task row.
   * 0.2.6: when the task is completed and "hide completed" is on, the row is
   * not rendered at all — temporarily reveal it for this jump. Also fall back
   * to matching by task text when the line has drifted after edits.
   */
  private async focusTask(id: string, line: number, text?: string): Promise<void> {
    // 0.4.6: push the previous landing (see focusProject).
    const from = this.lastFocus;
    if (from && !this.navPushHold && !(from.projectId === id && from.line === line)) this.pushBoardNav(from);
    let changed = this.expandAncestors(id);
    // 0.2.5: openPreview only flips the task panel; a COLLAPSED owner project
    // would keep its whole subtree off-screen. Open it before rendering.
    const self = findItem(this.plugin.settings, id);
    if (self && self.collapsed) { self.collapsed = false; changed = true; }
    this.openPreview(id);
    if (changed) await this.plugin.save();
    // 0.2.6: pin the target row visible across this one render.
    // 0.2.7: the reveal now survives for a short window (single deadline,
    // armReveal) and drawPreview re-applies the flash class on EVERY render —
    // a debounced note-refresh repaint right after the jump used to wipe the
    // highlight and leave the user without any visible landing feedback.
    this.revealLine = { id, line, text: String(text || "").trim() };
    this.armReveal();
    await this.render();
    let target = byData(this.contentEl, '.tlb-task-row[data-project="' + id + '"]', "line", line);
    if (!target) {
      // 0.2.3: an aggregate panel tags rows with the SOURCE project id, which
      // differs from the board project clicked in search. Fall back to any
      // task row at the same source line before declaring it stale.
      const rows = Array.from(this.contentEl.querySelectorAll(".tlb-task-row")) as HTMLElement[];
      target = rows.find((el) => el.dataset.line === String(line)) || null;
      const wantText = this.revealLine ? this.revealLine.text : "";
      if (!target && wantText) {
        // 0.2.6: line drifted — match the normalized task text instead.
        target = rows.find((el) => (el.dataset.taskText || "") === wantText) || null;
      }
    }
    if (!target) {
      // 0.2.7: last resort — flash the project row itself so the jump at
      // least lands visibly next to the right project instead of only a
      // Notice with no on-screen feedback.
      const projRow = byData(this.contentEl, "tr.tlb-row", "id", id);
      if (projRow) {
        projRow.addClass("tlb-task-flash");
        if (typeof projRow.scrollIntoView === "function") projRow.scrollIntoView({ block: "center" });
        this.flashOff(projRow);
      }
      // 0.4.6: land on the project row → its position is the back-stack's
      // landing row too.
      this.lastFocus = { projectId: id, line: -1, name: String(text || "") };
      new Notice("已展开项目；该任务行可能已被移动或删除");
      return;
    }
    target.addClass("tlb-task-flash");
    if (typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "center" });
    this.flashOff(target);
    // 0.4.6: remember the landing row for the back-stack.
    this.lastFocus = { projectId: id, line, name: String(text || "") };
  }

  /**
   * 0.2.7: one deadline owns the reveal window. drawPreview re-applies the
   * flash class at render time while the window is open, so async repaints
   * cannot wipe the landing highlight; the class removal stays in flashOff.
   */
  private armReveal(): void {
    const win = this.contentEl.ownerDocument.defaultView as
      (Window & { setTimeout?: (fn: () => void, ms: number) => number; clearTimeout?: (id: number) => void }) | null;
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
      // No timer capability: fall back to the old one-shot reveal semantics.
      this.revealLine = null;
    }
  }

  private flashOff(target: HTMLElement): void {
    const doc = target.ownerDocument;
    const win = doc.defaultView as (Window & { setTimeout?: (fn: () => void, ms: number) => number }) | null;
    if (win && typeof win.setTimeout === "function") {
      win.setTimeout(() => target.removeClass("tlb-task-flash"), 1800);
    }
  }

  /**
   * 0.2.4: note -> task association. Given a source path + 0-based line,
   * find the project whose preview owns that line (project link targets the
   * note, or a task/its note lines sit on it) and reveal+flash that task.
   */
  async revealNoteLine(path: string, line: number, text?: string): Promise<boolean> {
    const at = Math.floor(Number(line) || 0);
    const wanted = path ? fileFor(this.app, path, "") : null;
    // A concrete path that cannot be resolved must not match every project.
    if (path && !wanted) return false;
    // 0.4.2: stale preview/doc caches make every cached task line wrong the
    // moment the note changed and the debounced render hasn't run yet —
    // resolve against the note as it is NOW (cheap: one cachedRead+parse).
    if (wanted) this.invalidatePreviewsForNote(wanted.path);
    type RevealHit = { id: string; line: number; score: number; depth: number };
    let best: RevealHit | null = null;
    // 0.2.5: rank ALL candidate tasks across projects: exact task line wins,
    // then a note line, then nearest task. Reveal the task's REAL line — the
    // clicked line may be a heading/note line with no task row of its own.
    // 0.2.7: on equal score prefer the DEEPEST project. A whole-note parent
    // and its section child both contain the exact line, but only the deepest
    // one renders its own panel when「父级不汇总全部子任务」is on.
    const consider = (item: ProjectItem, tasks: PreviewTask[], depth: number): void => {
      // 0.2.7: a subpath link ([[note#heading]]) narrows the range, so on an
      // equal score the DEEPER subpath project wins — its own panel is the one
      // that really renders the row when「父级不汇总全部子任务」is on. A flat
      // whole-note mirror child (0.1.5) adds no specificity and must not steal
      // the jump from its canonical parent.
      const specific = String(item.link || "").indexOf("#") >= 0;
      for (const t of tasks) {
        const score = t.line === at ? 0
          : t.noteLines.indexOf(at) >= 0 ? 1
          : 2 + Math.abs(t.line - at);
        // 0.4.2: the distance fallback must not send a click across the whole
        // note when cached line numbers are stale — that was the「乱关联」
        // root cause on the note→board direction. Near misses keep the 0.2.5
        // behaviour (a heading/note line reveals the task right below it,
        // within 15 lines); far misses require the clicked text to actually
        // match the task text, otherwise the candidate is skipped.
        if (score >= 2 && text && Math.abs(t.line - at) > 15
          && bestTextMatch([t.text], text) === null) continue;
        const cur = best;
        if (!cur || score < cur.score || (score === cur.score && specific && depth > cur.depth)) {
          best = { id: item.id, line: t.line, score, depth };
        }
        consider(item, t.children || [], depth);
      }
    };
    const walk = async (list: ProjectItem[], depth: number): Promise<void> => {
      for (const item of list) {
        if (item.link) {
          const pv = await this.previewFor(item);
          if (pv.file && (!wanted || pv.file.path === wanted.path)) consider(item, pv.tasks, depth);
        }
        await walk(item.children || [], depth + 1);
      }
    };
    await walk(this.plugin.settings.projects, 0);
    const hit = best;
    if (!hit) return false;
    await this.focusTask(hit.id, hit.line, text);
    return true;
  }

  /**
   * 0.2.6: fallback for note → board linking. When line resolution fails,
   * find the task whose TEXT best matches the clicked markdown text, then
   * reveal it with the real owner id (so aggregate panels don't lose it).
   */
  async revealNoteText(clicked: string, path?: string): Promise<boolean> {
    if (!clicked || !String(clicked).trim()) return false;
    // 0.4.2: the clicked text belongs to a specific note — same-note tasks
    // must win even when a DIFFERENT note's task text matches slightly
    // better (that cross-note steal was the remaining 乱关联 source).
    const wanted = path ? fileFor(this.app, path, "") : null;
    // 0.4.2: text matching uses cached task lines/rows too — refresh first.
    if (wanted) this.invalidatePreviewsForNote(wanted.path);
    type Hit = { id: string; line: number; text: string; score: number };
    let best: Hit | null = null;
    const consider = (item: ProjectItem, tasks: PreviewTask[], foreign: boolean): void => {
      const texts = tasks.map((t) => t.text);
      const idx = bestTextMatch(texts, clicked);
      if (idx !== null && idx >= 0 && idx < tasks.length) {
        const t = tasks[idx];
        // Exact/normalized text match scores 0; prefer shortest text (avoid a
        // parent whose text merely contains the clicked child text). Tasks
        // from another note only ever act as a last-resort fallback.
        const score = Math.abs(t.text.length - String(clicked).length) + (foreign ? 5000 : 0);
        const cur = best;
        if (!cur || score < cur.score) best = { id: item.id, line: t.line, text: t.text, score };
      }
      for (const t of tasks) consider(item, t.children || [], foreign);
    };
    const walk = async (list: ProjectItem[]): Promise<void> => {
      for (const item of list) {
        const pv = await this.previewFor(item);
        const foreign = !!(wanted && pv.file && pv.file.path !== wanted.path);
        consider(item, pv.tasks, foreign);
        await walk(item.children || []);
      }
    };
    await walk(this.plugin.settings.projects);
    const hit = best;
    if (!hit) return false;
    await this.focusTask(hit.id, hit.line, hit.text);
    return true;
  }

  /** Make every ancestor of `id` visible; returns true if anything changed. */
  private expandAncestors(id: string): boolean {
    let changed = false;
    let parent = findParentId(this.plugin.settings, id);
    const guard = new Set<string>();
    while (parent && !guard.has(parent)) {
      guard.add(parent);
      const owner = findItem(this.plugin.settings, parent);
      if (!owner) break;
      if (owner.collapsed) { owner.collapsed = false; changed = true; }
      parent = findParentId(this.plugin.settings, parent);
    }
    return changed;
  }

  /** 0.1.6: collapse every project and task panel in this board. */
  collapseAll(): void {
    this.expanded.clear();
    const walk = (list: ProjectItem[]): void => {
      for (const it of list) { it.collapsed = true; walk(it.children || []); }
    };
    walk(this.plugin.settings.projects);
  }

  /** 0.1.6: expand the whole project tree (panels stay closed). */
  expandAll(): void {
    const walk = (list: ProjectItem[]): void => {
      for (const it of list) { it.collapsed = false; walk(it.children || []); }
    };
    walk(this.plugin.settings.projects);
  }

  /**
   * 0.2.1: fold one project's whole subtree (used by the stats/bar toggle so
   * a second click closes what the first click opened). Panels living inside
   * the subtree are closed as well.
   */
  collapseSubtree(root: ProjectItem): void {
    const fold = (it: ProjectItem): void => {
      it.collapsed = true;
      for (const c of it.children || []) fold(c);
    };
    const collectIds = (it: ProjectItem, out: Set<string>): void => {
      out.add(it.id);
      for (const c of it.children || []) collectIds(c, out);
    };
    const ids = new Set<string>();
    collectIds(root, ids);
    fold(root);
    for (const openId of Array.from(this.expanded)) {
      if (ids.has(openId)) this.expanded.delete(openId);
    }
  }

  // ---------------------- 0.2.1 helpers ---------------------- //

  /** Remember the last jump target so 右键 → 返回前一位置 can undo it. */
  /**
   * 0.4.6 (需求 2/3): in-board back-stack. 返回前一位置 now walks ONLY
   * board-internal jumps (search hits, ref rows, pinned summary, tlp-jump
   * links); opening a note leaves the board and is never recorded.
   */
  private pushBoardNav(pos: { projectId: string; line: number; name: string } | null): void {
    if (!pos || !pos.projectId) return;
    const h = this.plugin.navHistory;
    const last = h[h.length - 1];
    if (last && last.projectId === pos.projectId && last.line === pos.line) return;
    h.push({ kind: "board", projectId: pos.projectId, line: pos.line, name: pos.name || "" });
    if (h.length > 50) h.splice(0, h.length - 50);
  }

  /** 0.4.6: the board row a ref anchor ("<pid>" / "<pid>:<line>") lives at. */
  private boardPosFromAnchor(anchor: string): { projectId: string; line: number; name: string } | null {
    const i = String(anchor).indexOf(":");
    const pid = i >= 0 ? anchor.slice(0, i) : anchor;
    const lineN = i >= 0 ? Number(anchor.slice(i + 1)) : -1;
    const item = findItem(this.plugin.settings, pid);
    if (!item) return null;
    return { projectId: pid, line: Number.isFinite(lineN) ? lineN : -1, name: displayName(item) };
  }

  /** 0.4.6 (需求 2): jump a ref row, remembering the ref's own location as
   * the previous position (the place where the association was added). The
   * automatic lastFocus push is held so the stack keeps one entry per jump. */
  private async jumpRefFrom(ref: RefLink): Promise<void> {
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

  /** Right-click → 返回前一位置: walk back the in-board jump stack (0.4.6).
   * 0.4.7: search entries restore the result strip itself. As with board
   * entries, the departed row is re-pushed so 返回 again walks forward. */
  private async goBack(): Promise<void> {
    const entry = this.plugin.navHistory.pop();
    if (!entry) {
      new Notice("没有可返回的前一位置");
      return;
    }
    if (entry.kind === "search") {
      // 0.4.7: restore the search view — the keyword box and the result strip
      // come back on top of the board, same page when possible. The departed
      // row (lastFocus) becomes the forward entry, matching board entries.
      if (this.lastFocus) this.pushBoardNav(this.lastFocus);
      this.searchText = entry.query;
      this.searchPage = Math.max(0, entry.page || 0);
      await this.render();
      return;
    }
    if (entry.kind === "board") {
      await this.focusFromLink(entry.projectId, entry.line, entry.name);
      return;
    }
    // legacy note-shaped entry: no longer produced, skip defensively.
    await this.goBack();
  }

  /** Clipboard write with an execCommand fallback (and a Notice either way). */
  private async copyText(text: string, label: string): Promise<void> {
    try {
      const nav = navigator as Navigator & { clipboard?: { writeText?: (s: string) => Promise<void> } };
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
      new Notice("已复制" + label + "：" + text);
    } catch (_e) {
      new Notice("复制失败，请手动复制：" + text);
    }
  }

  /**
   * Copyable wikilink for a task: its own `^blockid` when present, otherwise
   * the nearest heading above it — `[[笔记#标题]]` / `[[笔记#^块ID]]`.
   */
  private taskLink(pv: PreviewData, t: PreviewTask): string | null {
    if (!pv.file) return null;
    const blockM = /\s\^([A-Za-z0-9_-]+)\s*$/.exec(String(t.raw || ""));
    if (blockM) return "[[" + pv.file.basename + "#^" + blockM[1] + "]]";
    const lines = String(pv.text || "").split(/\r?\n/);
    for (let i = Math.min(t.line - 1, lines.length - 1); i >= 0; i -= 1) {
      const hm = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(lines[i] || "");
      if (hm) return "[[" + pv.file.basename + "#" + headingName(hm[1]) + "]]";
    }
    return "[[" + pv.file.basename + "]]";
  }

  // ---------------------------------------------------------------- //
  // 0.4.3 — export the hovered project / task into a plain md note.
  // Headings carry the project / subproject chain (wikilink headings when
  // the project has a linked note); tasks are introduced as unordered
  // outline rows of [[note#^blockId]] links (never copied verbatim), so
  // deleting the board project later still leaves a usable task table.
  // ---------------------------------------------------------------- //

  /** Build one export row: block-id link when possible, alias fallback. */
  private exportRowOf(pv: PreviewData, t: PreviewTask): ExportTaskRow {
    const blockM = /\s\^([A-Za-z0-9_-]+)\s*$/.exec(String(t.raw || ""));
    let link = "";
    if (blockM && pv.file) {
      link = "[[" + pv.file.basename + "#^" + blockM[1] + "]]";
    } else {
      const tl = this.taskLink(pv, t);
      const alias = String(t.text || "").trim();
      if (tl) link = alias ? tl.replace(/\]\]$/, "|" + alias + "]]") : tl;
    }
    return { link, text: t.text, notes: t.notes.slice(), children: [] };
  }

  /**
   * Recursively collect export sections for a project subtree.
   * Returns the section plus the source task lines its subtree claimed, so
   * ancestors do not re-list tasks that belong to a subproject group.
   */
  private async collectExportSection(
    item: ProjectItem,
    level: number
  ): Promise<{ section: ExportSection; lines: Set<number> }> {
    const pv = await this.previewFor(item);
    const sub = parseLink(item.link || "");
    const childResults: { section: ExportSection; lines: Set<number> }[] = [];
    for (const c of item.children || []) {
      childResults.push(await this.collectExportSection(c, level + 1));
    }
    const collectLines = (rows: PreviewTask[], out: Set<number>): void => {
      for (const t of rows) {
        out.add(t.line);
        collectLines(t.children, out);
      }
    };
    const ownLines = new Set<number>();
    collectLines(pv.tasks, ownLines);
    const excluded = new Set<number>();
    for (const cr of childResults) {
      for (const l of cr.lines) excluded.add(l);
    }
    const ownTasks = pv.tasks.filter((t) => !excluded.has(t.line));

    // "The whole heading IS the task list": an anchored subproject (heading /
    // block link) without children whose range holds nothing but tasks.
    let byTitle = false;
    if (sub && sub.path && (sub.heading || sub.block) && !item.children.length && pv.file && ownTasks.length) {
      const r = resolveRange(pv.text, sub);
      if (r.ok) byTitle = isWholeTaskList(pv.text, r.range.start, r.range.end);
    }

    const section: ExportSection = {
      level,
      title: displayName(item) || (pv.file ? pv.file.basename : "") || "（未命名）",
      link: item.link || "",
      byTitle,
      tasks: byTitle ? [] : toExportRows(ownTasks, (t) => this.exportRowOf(pv, t)),
      children: childResults.map((c) => c.section),
    };
    const exposed = new Set<number>();
    for (const l of ownLines) exposed.add(l);
    for (const cr of childResults) {
      for (const l of cr.lines) exposed.add(l);
    }
    return { section, lines: exposed };
  }

  /** Right-click entry: export one whole project subtree. */
  private async exportProject(item: ProjectItem): Promise<void> {
    const result = await this.collectExportSection(item, 1);
    this.promptExportTarget(result.section);
  }

  /** Right-click entry: export one task as a single group. */
  private exportTask(pv: PreviewData, t: PreviewTask, ownerId: string): void {
    const owner = findItem(this.plugin.settings, ownerId);
    const root: ExportSection = {
      level: 1,
      title: owner ? displayName(owner) : (pv.file ? pv.file.basename : "任务"),
      link: owner ? owner.link : "",
      byTitle: false,
      tasks: [],
      children: [{
        level: 2,
        title: t.text || "任务",
        link: "",
        byTitle: false,
        tasks: [this.exportRowOf(pv, t)],
        children: [],
      }],
    };
    this.promptExportTarget(root);
  }

  private promptExportTarget(root: ExportSection): void {
    new ExportTargetModal(this.app, "项目导出到笔记", (file, name) => {
      void this.writeExportNote(file, name, root);
    }).open();
  }

  /** Clean one path segment for use as a note / folder name. */
  private cleanExportSegment(s: string): string {
    return String(s || "").replace(/[\\:*?"<>|#^]+/g, " ").replace(/\s+/g, " ").trim();
  }

  private async createExportNote(name: string, root: ExportSection): Promise<TFile | null> {
    const parts = String(name || "").split("/").map((s) => this.cleanExportSegment(s)).filter(Boolean);
    const base = parts.pop() || "导出项目";
    let folderPath = parts.join("/");
    if (!parts.length) {
      // No folder in the name: park the note next to the active file.
      const active = this.app.workspace.getActiveFile();
      folderPath = active && active.parent ? active.parent.path : "";
    }
    if (folderPath && !(this.app.vault.getAbstractFileByPath(folderPath) instanceof TFolder)) {
      let acc = "";
      for (const seg of folderPath.split("/")) {
        acc = acc ? acc + "/" + seg : seg;
        if (!(this.app.vault.getAbstractFileByPath(acc) instanceof TFolder)) {
          try { await this.app.vault.createFolder(acc); } catch (_e) { /* already exists */ }
        }
      }
    }
    const stem = (folderPath ? folderPath + "/" : "") + base;
    const path = this.app.vault.getAvailablePath(stem, "md");
    return await this.app.vault.create(path, serializeExportNote(root, "\n"));
  }

  /** Append (existing note, keeping its frontmatter and line endings) or create. */
  private async writeExportNote(file: TFile | null, name: string, root: ExportSection): Promise<void> {
    try {
      if (!file) file = await this.createExportNote(name, root);
      if (!file) return;
      await this.app.vault.process(file, (text) => {
        const eol = text.includes("\r\n") ? "\r\n" : "\n";
        const block = serializeExportNote(root, eol);
        const base = String(text || "").replace(/\s+$/, "");
        return (base ? base + eol + eol : "") + block;
      });
      new Notice("已导出到 " + file.path);
    } catch (e) {
      new Notice("导出失败：" + (e instanceof Error ? e.message : String(e)));
    }
  }

  /**
   * Right-click → 关联任务或项目. 0.4.4 (需求 2): when the last clipboard
   * action was 复制当前项目/任务链接, attach that board-jump link directly —
   * no picker modal — as a same-named jump row under this project/task.
   */
  private attachRef(anchor: string): void {
    const last = this.lastBoardCopy;
    if (last && last.link) {
      // 0.4.5: one-shot — the copied board link attaches exactly once, then
      // the memory clears so later 关联 calls go back to the normal picker.
      this.lastBoardCopy = null;
      if (!addRefLink(this.plugin.settings, anchor, last.link, last.text || "")) return;
      this.revealRefAnchor(anchor);
      void this.plugin.save().then(() => this.render());
      new Notice("已挂接刚复制的链接：" + (last.text || last.link));
      return;
    }
    new NotePickerModal(this.app, (link, _file, text) => {
      if (!addRefLink(this.plugin.settings, anchor, link, text || "")) return;
      this.revealRefAnchor(anchor);
      void this.plugin.save().then(() => this.render());
    }, false, (q) => this.boardLinkHits(q)).open();
  }

  /**
   * 0.4.6 (需求 1): make a freshly attached ref row VISIBLE — the anchor row
   * (a subproject especially, often collapsed by 独占展开) is expanded and a
   * task anchor also opens its task panel before the render.
   */
  private revealRefAnchor(anchor: string): void {
    const i = String(anchor).indexOf(":");
    const pid = i >= 0 ? anchor.slice(0, i) : anchor;
    const item = findItem(this.plugin.settings, pid);
    if (!item) return;
    if (item.collapsed) item.collapsed = false;
    if (i >= 0) this.openPreview(pid);
  }

  /** 0.4.4: the last board link copied via 复制当前项目/任务链接; 0.4.5 one-shot — attachRef consumes and clears it. */
  private lastBoardCopy: { link: string; text: string } | null = null;

  /** 0.4.6 (需求 3): the board row the last in-board jump landed on — pushed
   * to the back-stack as the "previous position" for the NEXT jump. */
  private lastFocus: { projectId: string; line: number; name: string } | null = null;

  /** 0.4.6: ref-row jumps record the anchor explicitly — hold the automatic
   * lastFocus push so the stack keeps exactly one entry per jump. */
  private navPushHold = false;

  /**
   * 0.4.4 (需求 1): a board-jump URI that lands on this project/task like the
   * pinned summary does — paste it into any note and clicking jumps back to
   * the board row (registered via registerObsidianProtocolHandler).
   */
  private boardUri(projectId: string, line: number, name: string): string {
    const parts = ["project=" + encodeURIComponent(projectId)];
    if (line >= 0) parts.push("line=" + String(line));
    parts.push("name=" + encodeURIComponent(name || ""));
    return "obsidian://tlp-jump?" + parts.join("&");
  }

  /**
   * 0.4.4 (需求 4): whole-board project/task search for the link picker —
   * the same hit collection as the toolbar search, mapped to board URIs.
   */
  private async boardLinkHits(query: string): Promise<BoardLinkHit[]> {
    const raw = await this.collectSearchHits(query);
    return raw.map((h) => ({
      label: h.label,
      detail: h.detail,
      link: this.boardUri(h.projectId, h.kind === "task" ? h.line : -1, h.label),
      text: h.label,
    }));
  }

  /** Shared menu entries for project / task rows (0.2.1). */
  private addRefMenuItems(
    menu: { addItem: (cb: (mi: { setTitle: (t: string) => unknown; setIcon: (i: string) => unknown; onClick: (fn: () => void) => unknown }) => unknown) => unknown },
    anchor: string,
    copySource: { link: string; text: string } | null,
    copyLabel: string
  ): void {
    menu.addItem((mi) => mi.setTitle("关联任务或项目…").setIcon("link")
      .onClick(() => this.attachRef(anchor)));
    menu.addItem((mi) => mi.setTitle("复制当前" + copyLabel + "链接").setIcon("copy")
      .onClick(() => {
        if (!copySource || !copySource.link) {
          new Notice("这一行没有可复制的链接");
          return;
        }
        // 0.4.4 (需求 2): remember it so the NEXT 关联任务或项目 attaches it
        // directly — once (0.4.5 one-shot, cleared on use); a later copy
        // re-arms the memory.
        this.lastBoardCopy = { link: copySource.link, text: copySource.text };
        void this.copyText(copySource.link, copyLabel);
      }));
    menu.addItem((mi) => mi.setTitle("返回前一位置").setIcon("undo-2")
      .onClick(() => void this.goBack()));
  }

  /**
   * 0.2.1: virtual 关联 rows anchored to a project row. They are drawn like
   * child rows, cannot be edited or checked, and only jump / delete.
   */
  private drawRefRows(tbody: HTMLTableSectionElement, anchor: string, depth: number): void {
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
      nameEl.onclick = (e: MouseEvent) => {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) void this.jumpRefFrom(ref);
      };
      row.createEl("td", { cls: "tlb-c-count" }).createSpan({ cls: "tlb-hint", text: "关联" });
      row.createEl("td", { cls: "tlb-c-bar" }).createEl("span", { cls: "tlb-pct", text: "—" });
      row.oncontextmenu = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        const menu = new Menu(this.app);
        menu.addItem((mi) => mi.setTitle("删除该关联").setIcon("x")
          .onClick(() => {
            removeRefLink(this.plugin.settings, ref.id);
            void this.plugin.save().then(() => this.render());
          }));
        menu.addItem((mi) => mi.setTitle("返回前一位置").setIcon("undo-2")
          .onClick(() => void this.goBack()));
        menu.showAtMouseEvent(e);
      };
    }
  }

  hasOpenPanels(): boolean {
    return this.expanded.size > 0;
  }

  /** 0.0.9 / 0.1.6: pinned tasks AND subprojects, reorderable by drag. */
  private async drawPinned(tbody: HTMLTableSectionElement): Promise<void> {
    // 0.2.3: source-line shifts must not silently kill pins. Re-locate by the
    // stored task text (anchor) inside the same project and persist the new
    // line once, so stale pins recover and stay recovered across devices.
    const relocated = relocatePinned(
      this.plugin.settings,
      (pid, line) => {
        const pv = this.previews.get(pid);
        return !!pv && !!locateTask(pv.tasks, line);
      },
      (pid) => {
        const pv = this.previews.get(pid);
        if (!pv) return [];
        const out: Array<{ line: number; text: string }> = [];
        const walk = (list: PreviewTask[]): void => {
          for (const t of list) { out.push({ line: t.line, text: t.text }); walk(t.children); }
        };
        walk(pv.tasks);
        return out;
      }
    );
    if (relocated) void this.plugin.save();
    const refs = getPinned(this.plugin.settings);
    if (!refs.length) return;
    type Entry =
      | { ref: PinnedRef; kind: "task"; pv: PreviewData; task: PreviewTask }
      | { ref: PinnedRef; kind: "project"; owner: ProjectItem; done: number; total: number }
      | { ref: PinnedRef; kind: "stale"; why: string };
    const entries: Entry[] = [];
    for (const ref of refs) {
      if (ref.kind === "project") {
        const owner = findItem(this.plugin.settings, ref.projectId);
        // 0.1.9: stale pins stay visible (with an × key) instead of vanishing.
        if (!owner) { entries.push({ ref, kind: "stale", why: "子项目已不存在" }); continue; }
        const stat = this.stats.get(owner.id) || { done: 0, total: 0 };
        entries.push({ ref, kind: "project", owner, done: stat.done, total: stat.total });
        continue;
      }
      let pv = this.previews.get(ref.projectId);
      if (!pv) {
        const owner = findItem(this.plugin.settings, ref.projectId);
        if (!owner) { entries.push({ ref, kind: "stale", why: "原项目已删除" }); continue; }
        pv = await loadPreview(this.app, owner.link, "", getEmptyTaskMode(this.plugin.settings));
        this.previews.set(ref.projectId, pv);
      }
      const hit = locateTask(pv.tasks, ref.line);
      if (hit) entries.push({ ref, kind: "task", pv, task: (hit.arr[hit.idx] as PreviewTask) });
      else entries.push({ ref, kind: "stale", why: "任务行已不存在" });
    }
    let done = 0;
    let total = 0;
    for (const e of entries) {
      if (e.kind === "task") { total += 1; if (e.task.done) done += 1; }
      else if (e.kind === "project") { total += e.total; done += e.done; }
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
    track.createDiv({ cls: "tlb-seg tlb-todo" }).style.width = (100 - value) + "%";
    barTd.createEl("span", { cls: "tlb-pct", text: value + "%" });

    if (!this.expanded.has("__pinned__")) return;
    const paneRow = tbody.createEl("tr", { cls: "tlb-preview-row" });
    const cell = paneRow.createEl("td", { cls: "tlb-preview-cell" });
    cell.setAttribute("colspan", "4");
    const listEl = cell.createDiv({ cls: "tlb-task-list" });
    if (!entries.length) {
      listEl.createDiv({ cls: "tlb-hint", text: "置顶项已失效（原任务或项目已删除）。" });
      return;
    }
    const dropPinned = async (from: string, to: string): Promise<void> => {
      if (!from || from === to) return;
      if (reorderPinned(this.plugin.settings, from, to)) {
        await this.plugin.save();
        await this.render();
      }
    };
    // 0.3.1: pinned rows are a deliberate EXCEPTION to the display switches —
    // the user pinned them precisely so they stay visible. Neither
    // 「隐藏已完成任务」nor「已删除任务不再显示」hides them: a completed pinned
    // task keeps its full row (text, owner hint) with the checkbox ticked, an
    // all-done pinned subproject still shows its row, and a stale pin stays
    // listed (with its × key). The summary stats above already count them all.
    for (const e of entries) {
      const line = listEl.createDiv({ cls: "tlb-task-row tlb-pinned-task" });
      line.dataset.line = String(e.ref.line);
      const grip = line.createEl("span", { cls: "tlb-grip tlb-task-grip", text: "⠿" });
      grip.title = "拖动调整置顶优先级（不改原任务/项目位置）";
      line.setAttribute("draggable", "true");
      line.ondragstart = (ev: DragEvent) => {
        if (touchDragActive) { if (typeof ev.preventDefault === "function") ev.preventDefault(); return; }
        if (ev.dataTransfer) ev.dataTransfer.setData("text/plain", e.ref.id);
        line.addClass("tlb-task-dragging");
      };
      line.ondragend = () => line.removeClass("tlb-task-dragging");
      line.ondragover = (ev: DragEvent) => { ev.preventDefault(); line.addClass("tlb-task-drop-target"); };
      line.ondragleave = () => line.removeClass("tlb-task-drop-target");
      line.ondrop = (ev: DragEvent) => {
        ev.preventDefault();
        line.removeClass("tlb-task-drop-target");
        void dropPinned(ev.dataTransfer ? ev.dataTransfer.getData("text/plain") : "", e.ref.id);
      };
      attachTouchDrag(grip, line, ".tlb-task-row", "tlb-task-drop-target", () => e.ref.id,
        (node) => (node as HTMLElement).dataset.pin || "", dropPinned);
      line.dataset.pin = e.ref.id;

      if (e.kind === "task") {
        const cb = line.createEl("input", { type: "checkbox" });
        cb.checked = e.task.done;
        cb.onclick = async (ev: MouseEvent) => {
          ev.stopPropagation();
          await toggleTask(this.app, e.pv, e.task, cb.checked);
          await this.render();
        };
        line.createEl("span", { cls: "tlb-task-text", text: e.task.text || "（空清单项）" });
        const owner = findItem(this.plugin.settings, e.ref.projectId);
        line.createEl("span", { cls: "tlb-hint", text: "← " + (owner ? displayName(owner) : "原项目") });
      } else if (e.kind === "project") {
        line.createEl("span", { cls: "tlb-task-text", text: "◈ " + displayName(e.owner) });
        line.createEl("span", { cls: "tlb-hint", text: "← 子项目 · " + e.done + "/" + e.total });
      } else {
        line.createEl("span", { cls: "tlb-task-text", text: "（已失效）" + (e.ref.text || "") });
        line.createEl("span", { cls: "tlb-hint", text: e.why + " · 点 × 移除" });
      }
      // 0.1.9: every pinned row (task / project / stale) has an × key.
      const unpin = line.createEl("button", { cls: "tlb-op", text: "×", title: "从置顶汇总移除" });
      unpin.onclick = (ev: MouseEvent) => {
        ev.stopPropagation();
        unpinById(this.plugin.settings, e.ref.id);
        void this.plugin.save().then(() => this.render());
      };
      const jump = line.createEl("button", { cls: "tlb-task-op", text: "↗", title: "跳回原位置并定位（或 Ctrl+点击本行）" });
      jump.onclick = (ev: MouseEvent) => { ev.stopPropagation(); void this.jumpToPinned(e.ref); };
      line.onclick = (ev: MouseEvent) => {
        if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); void this.jumpToPinned(e.ref); }
      };
      // 0.1.9: right-click on a pinned row: unpin + collapse-all.
      line.oncontextmenu = (ev: MouseEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
        const menu = new Menu(this.app);
        menu.addItem((mi) => mi.setTitle("取消置顶（移出汇总）").setIcon("x")
          .onClick(() => {
            unpinById(this.plugin.settings, e.ref.id);
            void this.plugin.save().then(() => this.render());
          }));
      menu.addItem((mi) => mi.setTitle("折叠全部项目和任务").setIcon("chevrons-down-up")
        .onClick(() => void this.plugin.toggleAllPanels()));
      menu.showAtMouseEvent(ev);
      };
    }
  }

  /** 0.3.2: FAB back-to-top — scroll the board's scroll container to the top. */
  private scrollToBoardTop(): void {
    const el = this.contentEl as HTMLElement;
    const targets: HTMLElement[] = [el];
    if (el.parentElement) targets.push(el.parentElement);
    for (const c of targets) {
      try {
        const api = c as unknown as { scrollTo?: (o: { top: number; behavior?: string }) => void; scrollTop: number };
        if (typeof api.scrollTo === "function") api.scrollTo({ top: 0, behavior: "smooth" });
        else api.scrollTop = 0;
      } catch (_e) {
        try { c.scrollTop = 0; } catch (_e2) { /* nothing scrollable */ }
      }
    }
  }

  /** 0.0.9: jump to the owner project in this board and locate the task row. */
  /**
   * 0.4.4 (需求 1/2/4): land on a board row from a copied tlp-jump link —
   * same routing as the pinned summary (project → focusProject, task →
   * focusTask with text fallback). Public: the plugin's protocol handler and
   * jumpTo both funnel here.
   */
  async focusFromLink(projectId: string, line: number, name: string): Promise<void> {
    if (!projectId) {
      new Notice("链接缺少项目参数");
      return;
    }
    if (!findItem(this.plugin.settings, projectId)) {
      new Notice("链接指向的项目或任务已不存在" + (name ? "：" + name : ""));
      return;
    }
    if (line >= 0) await this.focusTask(projectId, line, name);
    else await this.focusProject(projectId);
  }

  private async jumpToPinned(ref: PinnedRef): Promise<void> {
    const owner = findItem(this.plugin.settings, ref.projectId);
    if (!owner) {
      new Notice("原项目已被删除");
      return;
    }
    if (ref.kind === "project") {
      const changed = this.expandAncestors(ref.projectId);
      if (changed) await this.plugin.save();
      await this.focusProject(ref.projectId);
      return;
    }
    // 0.3.7: routed through focusTask (the 0.2.6/0.2.7 search-jump path).
    // The old in-place lookup had no reveal mechanism: with「隐藏已完成任务」
    // on, a completed pinned task never rendered in the task panel, so every
    // Ctrl+click just announced "可能已被移动或删除". focusTask pins the row
    // visible for one render (drawPreview reveal), falls back to the pinned
    // anchor/text when the line drifted, and flashes the owner row as a last
    // resort — the same behaviour as jumping to a completed search hit.
    await this.focusTask(ref.projectId, ref.line, ref.anchor || ref.text);
  }

  /** 0.1.6: open a preview, applying the one-panel-at-a-time setting. */
  private openPreview(id: string): void {
    this.collapsePreviousExpand(id);
    this.expanded.add(id);
  }

  /**
   * 0.2.0: exclusive expand = sibling-level exclusivity. Expanding an item
   * fully collapses every SIBLING's subtree (top-level projects included),
   * and closes any panel that lived inside those siblings. Ancestors of the
   * newly expanded item stay open, so its row is always visible.
   */
  private collapsePreviousExpand(nextId: string): void {
    if (!getExclusiveExpand(this.plugin.settings)) return;
    const collectIds = (it: ProjectItem, out: Set<string>): void => {
      out.add(it.id);
      for (const c of it.children || []) collectIds(c, out);
    };
    const foldTree = (it: ProjectItem): void => {
      it.collapsed = true;
      for (const c of it.children || []) foldTree(c);
    };
    const next = findItem(this.plugin.settings, nextId);
    if (next) {
      // tree item: fold all siblings of the item being expanded
      const parentId = findParentId(this.plugin.settings, next.id);
      const parent = parentId ? findItem(this.plugin.settings, parentId) : null;
      const siblings = parent ? parent.children || [] : this.plugin.settings.projects;
      const closed = new Set<string>();
      for (const s of siblings) {
        if (s.id === next.id) continue;
        foldTree(s);
        collectIds(s, closed);
      }
      for (const openId of Array.from(this.expanded)) {
        if (openId === nextId) continue;
        // panels still follow the global one-at-a-time rule
        this.expanded.delete(openId);
      }
    } else {
      // task / pinned panels keep the classic one-panel-at-a-time rule
      this.expanded.clear();
    }
  }

  clearPreviews(): void {
    this.previews.clear();
  }

  /**
   * 0.4.2: drop cached previews whose source is THIS note, right before a
   * note→board jump resolves. Cached task line numbers go stale the moment
   * the user edits the note (the board only re-reads previews on the next
   * debounced render), and a stale cache made the distance fallback jump to
   * whatever task USED to sit nearest the clicked line — the wrong task.
   */
  invalidatePreviewsForNote(path: string): void {
    // Also drop the 30s parse cache for this note — a stale Doc would just
    // rebuild the preview with the SAME stale line numbers.
    clearDocCache(path);
    for (const [id, pv] of this.previews) {
      if (pv.file && pv.file.path === path) this.previews.delete(id);
    }
  }

  private toggleExpand(id: string): void {
    if (this.expanded.has(id)) this.expanded.delete(id);
    else this.openPreview(id);
    void this.render();
  }

  /** Jump straight to a task's line in its source note (existing file only). */
  private async jumpToTask(pv: PreviewData, task: PreviewTask): Promise<void> {
    if (!pv.file) {
      new Notice("该任务没有关联笔记");
      return;
    }
    // 0.4.6: leaving the board for the source note is not recorded (需求 3).
    const leaf = this.app.workspace.getLeaf(true);
    try {
      // eState.line is 0-based in Obsidian's editor state.
      await leaf.openFile(pv.file, { eState: { line: task.line } });
    } catch (_e) {
      await leaf.openFile(pv.file);
    }
  }

  /** 0.3.8: dismiss the Ctrl+hover note popover immediately. */
  private hideNotePopover(): void {
    if (this.notePopTimer !== null) {
      const w = this.contentEl.ownerDocument.defaultView as Window | null;
      if (w && typeof w.clearTimeout === "function") w.clearTimeout(this.notePopTimer);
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

  /** 0.3.8: hide after a short delay so the pointer can move into the popover. */
  private scheduleHideNotePopover(): void {
    if (this.notePopTimer !== null) return;
    const w = this.contentEl.ownerDocument.defaultView as Window & { setTimeout?: (fn: () => void, ms: number) => number } | null;
    if (!w || typeof w.setTimeout !== "function") { this.hideNotePopover(); return; }
    this.notePopTimer = w.setTimeout(() => {
      this.notePopTimer = null;
      this.hideNotePopover();
    }, 120);
  }

  private cancelHideNotePopover(): void {
    if (this.notePopTimer !== null) {
      const w = this.contentEl.ownerDocument.defaultView as Window | null;
      if (w && typeof w.clearTimeout === "function") w.clearTimeout(this.notePopTimer);
      this.notePopTimer = null;
    }
  }

  /**
   * 0.3.8:「备注快速预览」— desktop-only. Ctrl/Cmd+hover on a task row pops a
   * Hover-Editor-style floating panel with the task's note lines; moving the
   * pointer into the panel keeps it open, double-click there opens the note
   * straight in EDIT mode. Mobile keeps the ☰ button path.
   *
   * 0.4.1 ROOT-CAUSE REWORK. The board pane (.view-content) is a scroll
   * container in Obsidian (the plugin's own `.tlb-view { overflow-x: auto }`
   * plus Obsidian's `.workspace-split … .view-content { overflow: auto }`).
   * The popover used to be an absolutely positioned CHILD of that pane, placed
   * from getBoundingClientRect() WITHOUT the pane's scroll offset — so as soon
   * as the board was scrolled, the popover was drawn `scrollTop` pixels above
   * its row and clipped by the pane (`.workspace-leaf { overflow: hidden;
   * contain: strict }`). Only the tallest note peeked back into view, which is
   * exactly what the user saw ("only one task ever shows its note").
   * The popover now lives in the document body as a position:fixed layer, is
   * placed in pure viewport coordinates and is clamped inside the window, so
   * no ancestor's scrolling or clipping can hide it. See harness/run.cjs.
   */
  private showNotePopover(line: HTMLElement, pv: PreviewData, task: PreviewTask): void {
    // 0.4.1: a detached row (repainted or closed view) must not pop — nor close
    // the popover that is legitimately open.
    if (!line.isConnected) return;
    this.hideNotePopover();
    const notes = task.notes || [];
    const doc = this.contentEl.ownerDocument;
    const pop = doc.createElement("div");
    pop.className = "tlb-note-popover";
    pop.createDiv({ cls: "tlb-note-pop-head", text: (task.text || "（空清单项）").slice(0, 40) });
    const body = pop.createDiv({ cls: "tlb-note-pop-body" });
    // 0.3.9: tasks WITHOUT notes also pop (with a hint) — a silent no-op made
    // the feature look broken on most rows.
    if (notes.length) {
      for (const n of notes) body.createDiv({ cls: "tlb-note-line", text: String(n ?? "") });
      body.createDiv({ cls: "tlb-hint", text: "双击进入备注编辑" });
    } else {
      body.createDiv({ cls: "tlb-hint", text: "（暂无备注）双击可添加" });
    }
    pop.ondblclick = (e: MouseEvent) => {
      e.stopPropagation();
      this.hideNotePopover();
      this.openTaskNote(pv, task, true);
    };
    // 0.3.10: track whether the pointer is inside the popover — Ctrl release
    // must NOT close it while the user is reading there.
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
    this.notePopAnchor = line;
    doc.body.appendChild(pop);
    this.positionNotePopover();
  }

  /**
   * 0.4.1: pin the open popover next to its row in VIEWPORT coordinates and
   * keep it fully inside the window: below the row when it fits, otherwise
   * above it, otherwise on whichever side has more room. Called when the
   * popover opens and again on every scroll / resize so it follows its row.
   */
  private positionNotePopover(): void {
    const pop = this.notePop;
    const anchor = this.notePopAnchor;
    if (!pop || !anchor) return;
    // The row was repainted / detached: nothing left to point at.
    if (!anchor.isConnected) {
      this.hideNotePopover();
      return;
    }
    const w = this.contentEl.ownerDocument.defaultView as Window | null;
    const vw = w ? w.innerWidth : 0;
    const vh = w ? w.innerHeight : 0;
    const ar = anchor.getBoundingClientRect();
    // Scrolled out of the board pane entirely: close instead of floating orphaned.
    // (Zero-sized rects only occur in layout-less test doubles — skip there.)
    const pr = this.contentEl.getBoundingClientRect();
    if (ar.height > 0 && pr.height > 0 && (ar.bottom <= pr.top || ar.top >= pr.bottom)) {
      this.hideNotePopover();
      return;
    }
    const margin = 8;
    const gap = 4;
    const pw = pop.offsetWidth || 320;
    const ph = pop.offsetHeight || 0;
    // (vw / vh of 0 happens only in layout-less test doubles.)
    if (vw > 0 && vh > 0) {
      let left = Math.min(Math.max(ar.left, margin), Math.max(margin, vw - pw - margin));
      let top = ar.bottom + gap;
      const fitsBelow = top + ph <= vh - margin;
      const fitsAbove = ar.top - gap - ph >= margin;
      if (!fitsBelow && fitsAbove) top = ar.top - gap - ph;
      else if (!fitsBelow && !fitsAbove) {
        // Neither side fits: cover the row but stay on screen (the pointer can
        // still move into the popover; a clipped popover is the bug being fixed).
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

  /**
   * 0.3.8:「备注快速预览」— desktop-only Ctrl/Cmd+hover note popover wiring,
   * shared by task rows AND (0.3.10) search-result rows.
   * 0.4.1: this only REGISTERS the row (attribute + WeakMap). The actual
   * pointer handling is delegated to window listeners registered in onOpen
   * (see onNotePointer), so it cannot be lost or overwritten per row.
   */
  private bindNoteHover(el: HTMLElement, pv: PreviewData, task: PreviewTask): void {
    if (!Platform.isDesktop || !getNoteHoverPreview(this.plugin.settings)) return;
    el.dataset.tlbNoteRow = "1";
    this.noteRows.set(el, { pv, task });
  }

  /** Replace a task's text span with an editor (click-to-edit + new-line auto-edit). */
  private beginEdit(text: HTMLElement, pv: PreviewData, t: PreviewTask): void {
    const input = this.contentEl.ownerDocument.createElement("input");
    input.type = "text";
    input.className = "tlb-task-input";
    input.value = t.text;
    input.placeholder = "输入任务内容…";
    text.replaceWith(input);
    input.focus();
    const commit = async (save: boolean): Promise<void> => {
      if (save) await editTask(this.app, pv, t, input.value);
      await this.render();
    };
    input.onkeydown = (ev: KeyboardEvent) => {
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
      if (input.isConnected) void commit(true);
    };
  }

  /** 0.2.4: open the gogoga note detail window for a task. */
  private openTaskNote(pv: PreviewData, task: PreviewTask, startInEdit = false): void {
    if (!pv.file) {
      new Notice("该任务没有关联笔记，无法编辑备注");
      return;
    }
    new TaskNoteModal(
      this.app,
      this.plugin,
      task.text || "（空清单项）",
      task.notes.slice(),
      async (lines: string[]) => {
        const raw = pv.text.split(/\r?\n/)[task.line] || "";
        const applied = applyNoteLines(pv.text, task.line, task.noteLines, lines, noteFallbackPrefix(raw));
        if (applied.text === pv.text) return;
        try {
          await this.app.vault.modify(pv.file, applied.text);
        } catch (_e) {
          new Notice("写回笔记失败：" + pv.file.basename);
          return;
        }
        pv.text = applied.text;
        task.noteLines = applied.lines;
        task.notes = lines.slice();
        clearDocCache(pv.file.path);
        await this.plugin.refreshViews();
      },
      startInEdit
    ).open();
  }

  /**
   * Insert a new checkbox line into the SOURCE note from a task's context menu.
   * Same-level inserts go after the whole subtree so the original children
   * stay attached to their parent; child inserts go one indent unit deeper.
   */
  private async insertTask(pv: PreviewData, task: PreviewTask, asChild: boolean, id: string): Promise<void> {
    if (!pv.file) {
      new Notice("该任务没有关联笔记，无法插入");
      return;
    }
    const nl = newlineOf(pv.text);
    const lines = pv.text.split(/\r?\n/);
    const raw = lines[task.line];
    if (raw === undefined) return;
    const lead = /^([ \t]*)/.exec(raw);
    const indent = lead ? lead[1] : "";
    const unit = indent.indexOf("\t") >= 0 ? "\t" : "  ";
    const width = (s: string): number => s.replace(/\t/g, "  ").length;

    let at = task.line + 1;
    let newIndent = indent;
    // 0.3.0 (gogoga compat): note lines are indented blockquotes (`\t> `).
    const isNoteLine = (s: string | undefined): boolean => !!s && /^\s*>/.test(s);
    if (asChild) {
      newIndent = indent + unit;
      // A child item wedged between the task and its own note block breaks
      // the note association AND gogoga rendering — skip past the notes.
      while (at < lines.length && isNoteLine(lines[at])) at += 1;
    } else {
      while (at < lines.length) {
        const next = lines[at];
        if (!next.trim()) break;
        const m = /^([ \t]*)/.exec(next);
        if (width(m ? m[1] : "") <= width(indent)) break;
        at += 1;
      }
    }
    const full = lines.slice();
    // 0.3.0: when the insertion point directly follows a note block, the new
    // list item must be separated from it by a blank line (gogoga rule);
    // reuse an existing blank line instead of stacking two.
    let insertAt = at;
    if (at > 0 && isNoteLine(full[at - 1])) {
      if (full[at] !== undefined && full[at].trim() === "") {
        insertAt = at + 1;
      } else {
        full.splice(at, 0, "");
        insertAt = at + 1;
      }
    }
    full.splice(insertAt, 0, newIndent + "- [ ] ");
    // 0.3.3: the freshly created EMPTY item is exempt from「空清单项处理」=
    // exclude, so it stays on the board for the user to type into.
    if (pv.file) rememberManualEmpty(pv.file.path, insertAt);
    try {
      await this.app.vault.modify(pv.file, full.join(nl));
    } catch (_e) {
      new Notice("写回笔记失败：" + pv.file.basename);
      return;
    }
    pv.text = full.join(nl);
    clearDocCache(pv.file.path);
    this.pendingEdit = { id, line: insertAt };
    this.previews.clear();
    await this.plugin.refreshViews();
  }

  /**
   * 0.1.7: every task source under a parent (itself + all descendants).
   * Each task keeps its OWN owner id so checkbox edits and source-note jumps
   * write back to the right project. 0.3.6: the old file-level dedup is gone —
   * it silently dropped a sibling heading child living in the SAME file (only
   * the first source per file contributed). Row-level dedup by note path +
   * line already happens in drawPreview, which is the correct granularity.
   */
  private async collectAggregateSources(
    root: ProjectItem
  ): Promise<Array<{ ownerId: string; ownerName: string; pv: PreviewData }>> {
    const out: Array<{ ownerId: string; ownerName: string; pv: PreviewData }> = [];
    const walk = async (item: ProjectItem): Promise<void> => {
      const pv = await this.previewFor(item);
      if (pv.file && pv.tasks.length) {
        out.push({ ownerId: item.id, ownerName: displayName(item) || pv.file.basename, pv });
      }
      for (const child of item.children || []) await walk(child);
    };
    await walk(root);
    return out;
  }

  /** Inline pane: combined count + bar header, then one flat, editable task list. */
  private drawPreview(
    tbody: HTMLTableSectionElement,
    id: string,
    pv: PreviewData,
    sources?: Array<{ ownerId: string; ownerName: string; pv: PreviewData }>
  ): void {
    const paneRow = tbody.createEl("tr", { cls: "tlb-preview-row" });
    const cell = paneRow.createEl("td", { cls: "tlb-preview-cell" });
    cell.setAttribute("colspan", "4");
    const box = cell.createDiv({ cls: "tlb-preview" });

    // 0.1.7: fill the head AFTER the (possibly aggregated) task list is built
    // so the count matches the rows actually shown.
    const head = box.createDiv({ cls: "tlb-preview-head" });
    const paintHead = (done: number, total: number): void => {
      head.empty();
      const v = pct(done, total);
      head.createEl("span", { cls: "tlb-preview-stat", text: done + "/" + total });
      const capsule = head.createDiv({ cls: "tlb-capsule" });
      const track = capsule.createDiv({ cls: "tlb-track" });
      track.createDiv({ cls: "tlb-seg tlb-done" }).style.width = v + "%";
      track.createDiv({ cls: "tlb-seg tlb-todo" }).style.width = (100 - v) + "%";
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
        text: pv.file ? "该范围内没有清单任务。" : "找不到关联笔记，或该行为手工行。",
      });
      return;
    }

    const list = box.createDiv({ cls: "tlb-task-list" });

    // One flat list. Child tasks keep their hierarchical number (1.1, 1.1.1 …)
    // but are drawn as ordinary rows, no indentation, no nested container.
    const flat: FlatTask[] = [];
    flattenTasks(pv.tasks, "", flat);
    // 0.1.7: aggregate mode merges every descendant note's tasks into one
    // flat list. De-dup by note path + source line so a parent note and its
    // heading-expanded children never show the same line twice.
    type Owned = FlatTask & { ownerId: string; ownerName: string; ownerPv: PreviewData };
    const owned: Owned[] = flat.map((f) => ({ ...f, ownerId: id, ownerName: pv.file ? pv.file.basename : "", ownerPv: pv }));
    if (sources && sources.length) {
      const keyOf = (o: Owned): string => (o.ownerPv.file ? o.ownerPv.file.path : "link:" + o.ownerPv.link) + "#" + o.task.line;
      const seen = new Set(owned.map(keyOf));
      for (const src of sources) {
        if (src.ownerId === id) continue;
        const sub: FlatTask[] = [];
        flattenTasks(src.pv.tasks, "", sub);
        for (const f of sub) {
          const o: Owned = { ...f, ownerId: src.ownerId, ownerName: src.ownerName, ownerPv: src.pv };
          const k = keyOf(o);
          if (seen.has(k)) continue;
          seen.add(k);
          owned.push(o);
        }
      }
    }
    const flatOwned = owned as Array<FlatTask & { ownerId: string; ownerName: string; ownerPv: PreviewData }>;
    const totalDone = owned.reduce((n, o) => n + (o.task.done ? 1 : 0), 0);
    paintHead(totalDone, owned.length);
    // A just-inserted empty line is hidden by emptyTaskMode=exclude: keep it
    // visible for this one edit so the user can actually type into it.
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
            children: [],
          },
          no: String(owned.length + 1),
          ownerId: id,
          ownerName: pv.file ? pv.file.basename : "",
          ownerPv: pv,
        });
      }
    }
    const ranks = new Map<string, Map<number, number>>();
    for (const o of owned) {
      if (ranks.has(o.ownerId)) continue;
      const rank = new Map<number, number>();
      getTaskOrder(this.plugin.settings, o.ownerId).forEach((ln, i) => rank.set(ln, i));
      ranks.set(o.ownerId, rank);
    }
    if ([...ranks.values()].some((r) => r.size)) {
      // 0.1.8: ranks are PER OWNER, so they must never be compared across
      // owners — that interleaved different sources by unrelated rank values.
      // Group by owner block (collection order) first, rank inside the block.
      const ownerIndex = new Map<string, number>();
      for (const o of owned) if (!ownerIndex.has(o.ownerId)) ownerIndex.set(o.ownerId, ownerIndex.size);
      owned.sort((a, b) => {
        const oa = ownerIndex.get(a.ownerId) as number;
        const ob = ownerIndex.get(b.ownerId) as number;
        if (oa !== ob) return oa - ob;
        const ra0 = ranks.get(a.ownerId) as Map<number, number>;
        const rb0 = ranks.get(b.ownerId) as Map<number, number>;
        const ra = ra0.has(a.task.line) ? (ra0.get(a.task.line) as number) : Number.MAX_SAFE_INTEGER;
        const rb = rb0.has(b.task.line) ? (rb0.get(b.task.line) as number) : Number.MAX_SAFE_INTEGER;
        return ra - rb;
      });
    }
    if (getSortDoneLast(this.plugin.settings)) {
      owned.sort((a, b) => Number(a.task.done) - Number(b.task.done));
    }

    // 0.2.2: hide completed rows when the switch is on. Head stats and the
    // progress bar keep counting EVERY task (real progress); drag still
    // operates on the full owned list so hidden rows keep their slots.
    const hideDone = getHideCompleted(this.plugin.settings);
    const visibleCount = hideDone ? owned.filter((o) => !o.task.done).length : owned.length;
    if (hideDone && owned.length > 0 && visibleCount === 0) {
      list.createDiv({ cls: "tlb-hint", text: "全部任务已完成（已隐藏）。" });
    }

    const persistOrder = async (): Promise<void> => {
      const byOwner = new Map<string, number[]>();
      for (const o of owned) {
        const arr = byOwner.get(o.ownerId) || [];
        arr.push(o.task.line);
        byOwner.set(o.ownerId, arr);
      }
      for (const [oid, lines] of byOwner) setTaskOrder(this.plugin.settings, oid, lines);
      await this.plugin.save();
    };

    const parseDragTask = (raw: string): { owner: string; line: number } | null => {
      if (!raw) return null;
      const at = raw.indexOf(":");
      if (at < 0) {
        const n = Number(raw);
        return Number.isFinite(n) ? { owner: id, line: n } : null;
      }
      const owner = raw.slice(0, at);
      const line = Number(raw.slice(at + 1));
      return Number.isFinite(line) ? { owner, line } : null;
    };

    for (const o of owned) {
      const { task: t, no, ownerId: oid, ownerPv: opv, ownerName: oname } = o;
      // 0.2.2: completed tasks are not drawn when hideCompleted is on.
      // 0.2.6: the target of a search/jump stays visible for that one render.
      // 0.2.7: the same match re-applies the flash class at RENDER time while
      // the reveal window is open, so a debounced repaint after the jump
      // cannot wipe the landing highlight.
      const revealed = !!(this.revealLine && this.revealLine.id === oid && this.revealLine.line === t.line);
      if (hideDone && t.done && !revealed) continue;
      const autoEdit = !!(pe && pe.id === oid && t.line === pe.line);
      if (autoEdit) this.pendingEdit = null;
      const line = list.createDiv({ cls: "tlb-task-row" });
      line.dataset.line = String(t.line);
      line.dataset.project = oid;
      line.dataset.taskText = String(t.text || "");
      if (revealed) {
        line.addClass("tlb-task-flash");
        this.flashOff(line);
      }
      const ref = oid + ":" + t.line;

      // Six-dot drag handle, placed BEFORE the number. Drag reorders only the
      // preview priority (persisted in settings), never the source note.
      const grip = line.createEl("span", { cls: "tlb-grip tlb-task-grip", text: "⠿" });
      grip.setAttribute("title", "拖动调整执行顺序（只改本看板，不动原笔记）");
      line.setAttribute("draggable", "true");
      const dropTask = async (fromStr: string, toStr: string): Promise<void> => {
        const from = parseDragTask(fromStr);
        const target = parseDragTask(toStr);
        if (!from || !target || !from.owner || !target.owner) return;
        if (from.owner !== target.owner) {
          new Notice("汇总视图中只能在同一来源项目的任务之间调序。");
          return;
        }
        const idx = owned.findIndex((f) => f.ownerId === from.owner && f.task.line === from.line);
        const to = owned.findIndex((f) => f.ownerId === target.owner && f.task.line === target.line);
        if (idx < 0 || to < 0 || idx === to) return;
        // 0.1.6: any two tasks in the SAME source may swap priority, including
        // tasks from different heading levels. `no` stays untouched.
        const [moved] = owned.splice(idx, 1);
        owned.splice(to, 0, moved);
        await persistOrder();
        await this.render();
      };
      line.ondragstart = (e: DragEvent) => {
        if (touchDragActive) {
          if (typeof e.preventDefault === "function") e.preventDefault();
          return;
        }
        if (e.dataTransfer) e.dataTransfer.setData("text/plain", ref);
        line.addClass("tlb-task-dragging");
      };
      line.ondragend = () => line.removeClass("tlb-task-dragging");
      line.ondragover = (e: DragEvent) => {
        e.preventDefault();
        line.addClass("tlb-task-drop-target");
      };
      line.ondragleave = () => line.removeClass("tlb-task-drop-target");
      line.ondrop = async (e: DragEvent) => {
        e.preventDefault();
        line.removeClass("tlb-task-drop-target");
        await dropTask(e.dataTransfer ? e.dataTransfer.getData("text/plain") : "", ref);
      };
      attachTouchDrag(
        grip,
        line,
        ".tlb-task-row",
        "tlb-task-drop-target",
        () => ref,
        (el) => {
          const node = el as HTMLElement;
          return node.dataset.project ? node.dataset.project + ":" + (node.dataset.line || "") : (node.dataset.line || "");
        },
        dropTask
      );

      line.createEl("span", { cls: "tlb-task-num", text: compactNumber(no) });
      const cb = line.createEl("input", { type: "checkbox" });
      cb.checked = t.done;
      cb.onclick = async (e: MouseEvent) => {
        e.stopPropagation();
        await toggleTask(this.app, opv, t, cb.checked);
        await this.render();
      };
      const isEmpty = !t.text.trim();
      const text = line.createEl("span", { cls: "tlb-task-text" + (isEmpty ? " tlb-task-empty" : "") });
      renderRichText(text, t.text);
      if (oid !== id) line.createEl("span", { cls: "tlb-task-source", text: "← " + oname });
      if (isEmpty) {
        // An empty span has no hit area: show a real DOM placeholder so the
        // row stays clickable and editable (the reported empty-item bug).
        text.createSpan({ cls: "tlb-task-empty-ph", text: "（空清单项，点击填写）" });
      }
      text.title = "点击编辑；Ctrl/Cmd+点击跳到源笔记该行（0.3.8）";
      text.onclick = (e: MouseEvent) => {
        e.stopPropagation();
        // 0.3.8: Ctrl/Cmd+click on the task TEXT jumps to the source note
        // line (same as the ↗ button) instead of starting the inline edit.
        // Plain click keeps editing. Touch devices have no Ctrl — they keep
        // using the ↗ button, so no platform check is needed here.
        if (e.ctrlKey || e.metaKey) {
          void this.jumpToTask(opv, t);
          return;
        }
        this.beginEdit(text, opv, t);
      };
      // 0.3.8:「备注快速预览」— desktop Ctrl/Cmd+hover pops the note popover
      // (wiring shared with search-result rows since 0.3.10).
      this.bindNoteHover(line, opv, t);
      if (autoEdit) this.beginEdit(text, opv, t);
      // Right-click (long-press on touch) inserts a new checkbox in the
      // source note, either at the same level or one level deeper.
      line.oncontextmenu = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        const menu = new Menu(this.app);
        menu.addItem((item) =>
          item.setTitle("浏览备注").setIcon("menu")
            .onClick(() => this.openTaskNote(opv, t))
        );
        // 0.4.3: export this single task into a note as a block-id link row.
        menu.addItem((item) =>
          item.setTitle("任务导出到笔记…").setIcon("file-output")
            .onClick(() => this.exportTask(opv, t, oid))
        );
        menu.addItem((item) =>
          item.setTitle("插入任务（同级）").setIcon("plus")
            .onClick(() => void this.insertTask(opv, t, false, oid))
        );
        menu.addItem((item) =>
          item.setTitle("插入子任务（下一级）").setIcon("indent")
            .onClick(() => void this.insertTask(opv, t, true, oid))
        );
        const pinned = isPinned(this.plugin.settings, oid, t.line);
        menu.addItem((item) =>
          item.setTitle(pinned ? "取消置顶（移出汇总）" : "置顶到汇总")
            .setIcon(pinned ? "x" : "pin")
            .onClick(() => {
              if (pinned) unpinTask(this.plugin.settings, oid, t.line);
              else pinTask(this.plugin.settings, oid, t.line, t.text);
              void this.plugin.save().then(() => this.render());
            })
        );
        // 0.1.9: collapse everything from any task's context menu.
        menu.addItem((item2) => item2.setTitle("折叠全部项目和任务").setIcon("chevrons-down-up")
          .onClick(() => void this.plugin.toggleAllPanels()));
        // 0.2.1: attach a link row under this task / copy its wikilink / go back.
        // 0.4.4 (需求 1): copy now yields a board-jump link (project + line).
        const taskCopyName = t.text || "任务";
        this.addRefMenuItems(menu, oid + ":" + t.line, { link: this.boardUri(oid, t.line, taskCopyName), text: taskCopyName }, "任务");
        menu.showAtMouseEvent(e);
      };

      // 0.2.4: three-bar note button + browse-notes context menu item.
      const noteBtn = line.createEl("button", {
        cls: "tlb-task-op tlb-task-note",
        text: "☰",
        title: "浏览/编辑任务备注（gogoga 格式）",
      });
      noteBtn.onclick = (e: MouseEvent) => {
        e.stopPropagation();
        this.openTaskNote(opv, t);
      };

      // Explicit jump button next to each task.
      const jump = line.createEl("button", { cls: "tlb-task-op tlb-task-jump", text: "↗", title: "跳到源笔记该任务行" });
      jump.onclick = (e: MouseEvent) => {
        e.stopPropagation();
        void this.jumpToTask(opv, t);
      };

      // 0.2.1: virtual 关联 rows anchored to this task (read-only, jump-only).
      const taskRefs = getRefLinks(this.plugin.settings).filter((r) => r.anchor === oid + ":" + t.line);
      for (const ref of taskRefs) {
        const rline = list.createDiv({ cls: "tlb-task-row tlb-ref-task" });
        rline.dataset.ref = ref.id;
        rline.createEl("span", { cls: "tlb-num", text: "🔗" });
        const rtext = rline.createEl("span", { cls: "tlb-task-text", text: ref.text || ref.link });
        rtext.title = ref.link + "（Ctrl+点击跳转；不可编辑、不可勾选，右键可删除）";
        rline.onclick = (ev: MouseEvent) => {
          if (ev.ctrlKey || ev.metaKey) {
            ev.preventDefault();
            void this.jumpTo(ref.link);
          }
        };
        rline.oncontextmenu = (ev: MouseEvent) => {
          ev.preventDefault();
          ev.stopPropagation();
          const menu = new Menu(this.app);
          menu.addItem((mi) => mi.setTitle("删除该关联").setIcon("x")
            .onClick(() => {
              removeRefLink(this.plugin.settings, ref.id);
              void this.plugin.save().then(() => this.render());
            }));
          menu.addItem((mi) => mi.setTitle("返回前一位置").setIcon("undo-2")
            .onClick(() => void this.goBack()));
          menu.showAtMouseEvent(ev);
        };
      }
    }
  }

  /** 0.1.0: move a project to the archive (hidden from the board). */
  private async archiveProject(id: string): Promise<void> {
    if (!archiveProject(this.plugin.settings, id)) return;
    this.previews.delete(id);
    await this.plugin.save();
    await this.render();
    new Notice("项目已存档，可在设置页恢复。");
  }

  private editProject(id: string | null, parentId: string | null): void {
    const hit = id ? findItem(this.plugin.settings, id) : null;
    new ProjectModal(
      this.app,
      id ? "编辑项目" : parentId ? "添加子项目" : "添加项目",
      hit ? { name: hit.name, link: hit.link } : { name: "", link: "" },
      (data) => void applyProjectLinks(this.plugin, this.app, id, parentId, data).then(() => this.render())
    ).open();
  }
}

/**
 * 0.0.9: apply a project edit. Multiple `[[...]]` wikilinks become one child
 * per note (no separator needed); with the heading switch on, whole-note
 * children expand into nested markdown-heading children.
 */
async function expandHeadingsFor(app: App, settings: BoardSettings, item: ProjectItem): Promise<void> {
  if (!getExpandHeadings(settings)) return;
  const sub = parseLink(item.link);
  if (!sub || !sub.path || sub.heading || sub.block) return; // whole notes only
  const file = fileFor(app, sub.path, "");
  if (!file) return;
  let text = "";
  try { text = await app.vault.cachedRead(file); } catch (_e) { return; }
  // 0.1.8: sub-projects start at the NEAREST heading level that directly
  // holds checklist tasks; taskless levels are skipped (their derived
  // descendants lift up), so `#`(empty) -> `##`(tasks) yields ## children and
  // `###`(empty) -> `####`(tasks) chains 二级 -> 四级 directly.
  const tree = taskHeadingTree(text, file.basename, getEmptyTaskMode(settings) === "exclude");
  const build = (nodes: ReturnType<typeof headingTree>): ProjectItem[] => nodes.map((n) => {
    const child = newProject(n.title, n.link, true);
    child.children = build(n.children);
    return child;
  });
  setAutoChildren(item, build(tree));
}

/**
 * 0.1.8 / 0.2.1: rebuild one item's auto heading children with taskHeadingTree
 * (taskless levels skipped), MERGE-style:
 *  - matched children (by link) keep their object → id / collapsed / taskOrder
 *    anchors and pinned refs survive a heading level change (#### → ### lifts
 *    the row one level up);
 *  - chains remembered as manually deleted (deletedAuto per derivation root)
 *    are pruned, so refresh / reload never resurrects them;
 *  - manual children are always kept.
 * Returns true when the derived tree differs from what is stored.
 */
async function rederiveHeadingChildren(app: App, item: ProjectItem, settings?: BoardSettings): Promise<boolean> {
  const sub = parseLink(item.link);
  if (!sub || !sub.path || sub.heading || sub.block) return false; // whole notes only
  const file = fileFor(app, sub.path, "");
  if (!file) return false;
  let text = "";
  try { text = await app.vault.cachedRead(file); } catch (_e) { return false; }
  const build = (nodes: ReturnType<typeof headingTree>): ProjectItem[] => nodes.map((n) => {
    const child = newProject(n.title, n.link, true);
    child.children = build(n.children);
    return child;
  });
  const rootId = item.id;
  const hide = settings ? getHideDeleted(settings) : true;
  // prune remembered-deleted chains (matched against the root-internal path)
  const pruneMemory = (nodes: ProjectItem[], chain: string[]): ProjectItem[] => {
    const out: ProjectItem[] = [];
    for (const n of nodes) {
      const next = chain.concat([n.link]);
      if (hide && settings && isAutoDeleted(settings, rootId, next)) continue;
      out.push({ ...n, children: pruneMemory(n.children, next) });
    }
    return out;
  };
  const fresh = pruneMemory(build(taskHeadingTree(text, file.basename, getEmptyTaskMode(settings) === "exclude")), []);
  const oldAuto = item.children.filter((c) => c.auto);
  const sameShape = (a: ProjectItem[], b: ProjectItem[]): boolean =>
    a.length === b.length && a.every((x, i) =>
      x.name === b[i].name && x.link === b[i].link && sameShape(x.children, b[i].children.filter((c) => c.auto)));
  if (sameShape(fresh, oldAuto)) return false;
  // 0.2.1: pool every old auto item by link BEFORE merging, so a heading
  // level change (#### → ### moves the node between parents) still reuses the
  // same object → stable id / collapsed state / taskOrder & pinned anchors.
  const pool = new Map<string, ProjectItem[]>();
  const collectPool = (list: ProjectItem[]): void => {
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
  const merge = (freshNodes: ProjectItem[]): ProjectItem[] =>
    freshNodes.map((n) => {
      const arr = pool.get(n.link);
      const old = arr && arr.length ? arr.shift() : null;
      if (old) {
        const manual = old.children.filter((c) => !c.auto);
        old.children = merge(n.children).concat(manual);
        return old; // reuse → stable id / collapsed state / anchors
      }
      const child = newProject(n.name, n.link, true); // fresh items are ProjectItems
      child.children = merge(n.children);
      return child;
    });
  const merged = merge(fresh);
  const manual = item.children.filter((c) => !c.auto);
  item.children = merged.concat(manual);
  return true;
}

/**
 * 0.2.1: a manual (re-)add of `item` clears the matching remembered deletion
 * chain under its derivation root, so the item shows up again (需求④「除非再
 * 手工添加」).
 */
function forgetDeletionFor(settings: BoardSettings, item: ProjectItem): void {
  if (!item.link) return;
  const chain: string[] = [item.link];
  const guard = new Set<string>();
  let pid = findParentId(settings, item.id);
  let cur = pid ? findItem(settings, pid) : null;
  let rootId: string | null = null;
  while (cur && !guard.has(cur.id)) {
    guard.add(cur.id);
    const sub = cur.link ? parseLink(cur.link) : null;
    if (sub && sub.path && !sub.heading && !sub.block) { rootId = cur.id; break; }
    chain.unshift(cur.link);
    const npid = findParentId(settings, cur.id);
    cur = npid ? findItem(settings, npid) : null;
  }
  if (rootId) forgetAutoDeletion(settings, rootId, chain);
}

async function applyProjectLinks(
  plugin: TaskListPlugin,
  app: App,
  id: string | null,
  parentId: string | null,
  data: { name: string; link: string }
): Promise<void> {
  const settings = plugin.settings;
  const existed = id ? findItem(settings, id) : null;
  const oldLink = existed ? existed.link : "";
  if (id) updateProject(settings, id, data);
  const item = id ? findItem(settings, id) : addProject(settings, data, parentId);
  if (!item) return;
  // 0.2.1: a removed note link deletes that note's derived auto children
  // (when the new setting is on). Manual children are never touched.
  if (existed && getDeleteChildrenOnLinkRemove(settings)) {
    const oldT = noteTargetsOf(oldLink);
    const newT = noteTargetsOf(item.link);
    for (const t of oldT) {
      if (newT.has(t)) continue;
      item.children = item.children.filter((c) => !(c.auto && noteTargetOf(c.link) === t));
    }
  }
  const links = parseLinks(data.link);
  // 0.1.5: parent KEEPS its link so its row still shows aggregate progress.
  // A single linked note keeps the legacy heading-expansion on the parent;
  // multiple notes become sibling auto children next to manual ones.
  // collectStats de-duplicates identical note+line tasks, so no double count.
  if (links.length > 1) {
    // 0.2.1: keep + rederive existing auto children per note (ids survive),
    // only genuinely NEW notes get a fresh whole-note child.
    const expand = getExpandHeadings(settings);
    const kept: ProjectItem[] = [];
    for (const link of links) {
      const target = noteTargetOf(link);
      const existing = item.children.find((c) => c.auto && noteTargetOf(c.link) === target);
      if (existing) {
        existing.link = link;
        if (expand) await rederiveHeadingChildren(app, existing, settings);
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
  // 0.2.1: a manual re-add clears the matching deletion memory.
  forgetDeletionFor(settings, item);
  await plugin.save();
}

function findItem(settings: BoardSettings, id: string): ProjectItem | null {
  const walk = (list: ProjectItem[]): ProjectItem | null => {
    for (const it of list) {
      if (it.id === id) return it;
      const deep = walk(it.children);
      if (deep) return deep;
    }
    return null;
  };
  return walk(settings.projects);
}

/** True when `id` is a descendant of the project `root`. */
function containsProject(list: ProjectItem[], id: string): boolean {
  for (const p of list) {
    if (p.id === id || containsProject(p.children, id)) return true;
  }
  return false;
}

function findParentId(settings: BoardSettings, id: string): string | null {
  const walk = (list: ProjectItem[], parent: string | null): string | null => {
    for (const it of list) {
      if (it.id === id) return parent;
      const deep = walk(it.children, it.id);
      if (deep !== null) return deep;
    }
    return null;
  };
  return walk(settings.projects, null);
}

// ------------------------------------------------------------------ //
// settings page
// ------------------------------------------------------------------ //
class TaskListSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: TaskListPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Task List Projector 设置" });
    containerEl.createEl("p", {
      cls: "tlb-hint",
      text: "项目与子项目在此手工添加；表格视图里也能增删和改显示名。任务数量由插件自动从关联笔记统计。",
    });

    // 0.2.3: font size — slider and numeric field stay in sync.
    let fontSizeInput: HTMLInputElement | null = null;
    let fontSizeSlider: HTMLInputElement | null = null;
    const applyFontSize = async (raw: unknown): Promise<void> => {
      const n = Math.max(12, Math.min(24, Math.round(Number(raw) || 14)));
      this.plugin.settings.fontSize = n;
      if (fontSizeInput) fontSizeInput.value = String(n);
      if (fontSizeSlider) fontSizeSlider.value = String(n);
      await this.plugin.save();
      await this.plugin.refreshViews();
    };
    const fontSetting = new Setting(containerEl)
      .setName("看板字体大小")
      .setDesc("拖动滑条或直接输入数字（12–24 px），两处同步；改完立即生效。");
    fontSetting.addSlider((s) => {
      s.setLimits(12, 24, 1);
      s.setValue(getFontSize(this.plugin.settings));
      s.setDynamicTooltip();
      s.onChange((v) => void applyFontSize(v));
      fontSizeSlider = (s as unknown as { sliderEl: HTMLInputElement }).sliderEl;
      return s;
    });
    fontSetting.addText((t) => {
      t.setPlaceholder("14");
      t.setValue(String(getFontSize(this.plugin.settings)));
      t.onChange((v) => void applyFontSize(v));
      fontSizeInput = t.inputEl;
      return t;
    });

    new Setting(containerEl)
      .setName("空清单项处理")
      .setDesc("内容为空的任务（如 - [ ] 后没有文字）：识别后纳入可点击填写，或识别后不纳入统计与预览。")
      .addDropdown((d) => {
        d.addOption("include", "识别后纳入（可编辑）");
        d.addOption("exclude", "识别后不纳入");
        d.setValue(getEmptyTaskMode(this.plugin.settings));
        d.onChange(async (v) => {
          this.plugin.settings.emptyTaskMode = v as EmptyTaskMode;
          await this.plugin.save();
          await this.plugin.refreshViews();
        });
        return d;
      });

    // 0.2.2: hide-completed switch sits BEFORE the sort switch; while it is
    // on, sorting by "unfinished first" makes no sense and is disabled.
    new Setting(containerEl)
      .setName("隐藏已完成任务")
      .setDesc("开启后，项目列表与置顶汇总里已勾选完成的任务不再显示，仅显示未完成任务（统计数字与进度条仍按全部任务计算）。开启时「自动排序：未完成优先」不可设置。")
      .addToggle((t) => {
        t.setValue(getHideCompleted(this.plugin.settings));
        t.onChange(async (v) => {
          this.plugin.settings.hideCompleted = v;
          await this.plugin.save();
          this.display(); // re-render so the sort toggle greys / un-greys
          await this.plugin.refreshViews();
        });
        return t;
      });

    const sortToggleDisabled = getHideCompleted(this.plugin.settings);
    const sortSetting = new Setting(containerEl)
      .setName("自动排序：未完成优先" + (sortToggleDisabled ? "（已被「隐藏已完成任务」停用）" : ""))
      .setDesc("开启后未完成的任务显示在上方，已完成的归集到下方；两组内保留手动拖拽的顺序。")
      .addToggle((t) => {
        t.setValue(getSortDoneLast(this.plugin.settings));
        if (sortToggleDisabled) t.setDisabled(true);
        t.onChange(async (v) => {
          this.plugin.settings.sortDoneLast = v;
          await this.plugin.save();
          await this.plugin.refreshViews();
        });
        return t;
      });
    if (sortToggleDisabled) {
      const se = (sortSetting as unknown as { settingEl?: HTMLElement }).settingEl;
      if (se) se.addClass("tlb-setting-disabled");
    }

    new Setting(containerEl)
      .setName("已删除任务不再显示")
      .setDesc("开启后，手动删除过的派生子项目/任务会被记住（按项目分别记忆），刷新、重启或开关其它选项都不会重新出现；在对应项目里重新手工添加同名关联后恢复。关闭则刷新/重启时会重新派生显示。")
      .addToggle((t) => {
        t.setValue(getHideDeleted(this.plugin.settings));
        t.onChange(async (v) => {
          this.plugin.settings.hideDeleted = v;
          await this.plugin.save();
          await this.plugin.refreshViews();
        });
        return t;
      });

    new Setting(containerEl)
      .setName("进度条：已完成颜色")
      .setDesc("进度条左侧已完成部分的主色；浅/深条纹按同色自动生成，改后立即生效。")
      .addColorPicker((picker) => {
        picker.setValue(getBarColorDone(this.plugin.settings));
        picker.onChange(async (value) => {
          this.plugin.settings.barColorDone = normalizeBarColor(value, DEFAULT_BAR_DONE);
          await this.plugin.save();
          await this.plugin.refreshViews();
        });
        return picker;
      });

    new Setting(containerEl)
      .setName("进度条：未完成颜色")
      .setDesc("进度条右侧未完成部分的主色；浅/深条纹按同色自动生成，改后立即生效。")
      .addColorPicker((picker) => {
        picker.setValue(getBarColorTodo(this.plugin.settings));
        picker.onChange(async (value) => {
          this.plugin.settings.barColorTodo = normalizeBarColor(value, DEFAULT_BAR_TODO);
          await this.plugin.save();
          await this.plugin.refreshViews();
        });
        return picker;
      });

    new Setting(containerEl)
      .setName("标题拆分为嵌套子项")
      .setDesc("开启后：关联整篇笔记的项目/子项，会按笔记里的 Markdown 标题层级自动生成子项（# → 第一级子项，## → 其子项，依此类推）。清单任务在各子项内排序，不跨级；整项顺序仍可在项目列表里拖动。")
      .addToggle((t) => {
        t.setValue(getExpandHeadings(this.plugin.settings));
        t.onChange(async (v) => {
          const s = this.plugin.settings;
          s.expandHeadings = v;
          if (v) {
            // 0.2.1: re-enable uses the MERGE-style rederivation so manually
            // deleted chains (deletion memory) are never resurrected.
            const walk = async (list: ProjectItem[]): Promise<void> => {
              for (const it of list) {
                try { await rederiveHeadingChildren(this.app, it, s); } catch (_e) { /* keep going */ }
                await walk(it.children);
              }
            };
            await walk(s.projects);
          } else {
            // 0.2.8: OFF no longer restores the headingBefore snapshot — the
            // stale snapshot (persisted in data.json from the first enable)
            // wiped every project added AFTER enabling, plus renames,
            // reorders and manual children made since. Undo the derivation
            // instead: drop derived auto children, recreate whole-note auto
            // children for top-level note links (0.1.5 migration), keep ALL
            // manual rows including newly added projects.
            collapseAutoChildren(s);
            migrateNoteChildren(s);
            s.headingBefore = null;
          }
          await this.plugin.save();
          await this.plugin.refreshViews();
          this.display();
        });
        return t;
      });

    new Setting(containerEl)
      .setName("删除关联笔记双链后对应子项目删除")
      .setDesc("开启后，编辑项目把某个 [[笔记]] 关联移除（或清空）时，该笔记派生的自动子项目会一并删除；手工添加的子项目不受影响。关闭则只改链接、子项目保留。")
      .addToggle((t) => {
        t.setValue(getDeleteChildrenOnLinkRemove(this.plugin.settings));
        t.onChange(async (v) => {
          this.plugin.settings.deleteChildrenOnLinkRemove = v;
          await this.plugin.save();
          await this.plugin.refreshViews();
        });
        return t;
      });

    new Setting(containerEl).addButton((b) =>
      b.setButtonText("＋ 添加项目").setCta().onClick(() => {
        new ProjectModal(this.app, "添加项目", { name: "", link: "" }, (data) => {
          void applyProjectLinks(this.plugin, this.app, null, null, data).then(() => this.display());
        }).open();
      })
    );

    const list = containerEl.createDiv({ cls: "tlb-settings-list" });
    const draw = (items: ProjectItem[], depth: number, prefix: string): void => {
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
          if (!window.confirm("删除「" + displayName(it) + "」及其所有子项目？项目会进入「已删除项目」备份。")) return;
          this.plugin.rememberAutoDeletionFor(it); // 0.2.1 deletion memory
          trashProject(this.plugin.settings, it.id, Date.now());
          await this.plugin.save();
          this.display();
          await this.plugin.refreshViews();
        };
        draw(it.children, depth + 1, num);
      }
    };
    draw(this.plugin.settings.projects, 0, "");

    // ---------------- 0.1.0: backup / mirror / rename repair ---------------- //
    containerEl.createEl("h3", { text: "备份与同步" });
    const s = this.plugin.settings;
    new Setting(containerEl)
      .setName("设置同步笔记")
      .setDesc("输入笔记关键词后回车即关联（只显示笔记名，不用 [[ ]] 和 .md），也可点 🔍 选取精确笔记；data.json 会镜像到这篇 md，笔记里改 [[笔记名]] 后保存会自动反向更新项目链接。")
      .addText((t) => {
        t.setValue(normalizeNoteName(s.syncNote || DEFAULT_SYNC_NOTE));
        t.setPlaceholder("输入笔记关键词，回车关联");
        const input = t.inputEl;
        const box = input.parentElement || input;
        const suggest = box.createDiv({ cls: "tlb-picker-suggest tlb-sync-suggest" });
        suggest.style.display = "none";
        let hits: TFile[] = [];
        const apply = (file: TFile): void => {
          s.syncNote = file.basename;
          s.syncNotePath = file.path;
          t.setValue(file.basename);
          suggest.empty();
          suggest.style.display = "none";
          void this.plugin.save().then(() => new Notice("同步笔记已关联：" + file.path));
        };
        const search = (): void => {
          suggest.empty();
          const q = normalizeNoteName(input.value).toLowerCase();
          hits = this.app.vault.getMarkdownFiles()
            .filter((f) => !q || f.basename.toLowerCase().includes(q) || f.path.toLowerCase().includes(q))
            .sort((a, b) => a.path.length - b.path.length)
            .slice(0, 8);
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
          const stillThere = !!s.syncNotePath
            && this.app.vault.getMarkdownFiles().some((f) => f.basename === name && f.path === s.syncNotePath);
          if (!stillThere) s.syncNotePath = "";
          search();
          void this.plugin.saveData(s);
        });
        input.addEventListener("keydown", (e: KeyboardEvent) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (hits.length) apply(hits[0]);
        });
        return t;
      })
      .addButton((b) => b.setButtonText("🔍 搜索笔记").onClick(() => {
        new NotePickerModal(this.app, (name, file) => {
          if (!file) return;
          s.syncNote = name;
          s.syncNotePath = file.path;
          void this.plugin.save().then(() => {
            new Notice("同步笔记已关联：" + file.path);
            this.display();
          });
        }, true).open();
      }));
    new Setting(containerEl)
      .setName("已删除项目保留天数")
      .setDesc("点 × 删除的项目会保留在 md 镜像里，超过天数后自动清理；0 = 永久保留。")
      .addText((t) => {
        t.setValue(String(typeof s.deletedRetentionDays === "number" ? s.deletedRetentionDays : 30));
        t.onChange(async (v) => {
          const n = Number(v);
          if (!Number.isFinite(n) || n < 0) return;
          s.deletedRetentionDays = Math.floor(n);
          await this.plugin.save();
        });
        return t;
      });
    new Setting(containerEl)
      .setName("自动同步备份")
      .setDesc("打开后，按下面的分钟间隔把 data.json 备份到设置同步笔记（data.json → md）。关闭则完全不自动写入；反向同步已移除，笔记改名由插件监听自动维护关联。")
      .addToggle((t) => {
        t.setValue(s.syncEnabled !== false);
        t.onChange(async (v) => {
          s.syncEnabled = v;
          await this.plugin.save();
          this.plugin.restartSyncTimer();
        });
      });
    new Setting(containerEl)
      .setName("备份间隔（分钟）")
      .setDesc("手写输入一个正整数，例如 30 表示每 30 分钟自动备份一次。改动立即生效，无需重启。")
      .addText((t) => {
        t.setValue(String(typeof s.syncMinutes === "number" && s.syncMinutes >= 1 ? Math.floor(s.syncMinutes) : 30));
        t.setPlaceholder("30");
        t.onChange(async (v) => {
          const n = Number(v);
          if (!Number.isFinite(n) || n < 1) return;
          s.syncMinutes = Math.floor(n);
          await this.plugin.save();
          this.plugin.restartSyncTimer();
        });
        return t;
      });
    new Setting(containerEl)
      .setName("立即备份一次")
      .setDesc("不等定时器，立刻把当前 data.json 写入设置同步笔记。")
      .addButton((b) => b.setButtonText("立即写入同步笔记").onClick(async () => {
        await this.plugin.writeMirror(true);
      }));
    new Setting(containerEl)
      .setName("父级不汇总全部子任务")
      .setDesc("开启后，展开父项目不再显示所有子项目任务合并的汇总清单（汇总A），只显示下面的子项目，展开子项目才有任务列表。关闭则在展开父项目时把父与所有后代任务合并为一张清单（标注来源，同一笔记同一行只出现一次，勾选/编辑仍写回各自源笔记）。")
      .addToggle((t) => {
        t.setValue(getNoAggregateChildren(this.plugin.settings));
        t.onChange(async (v) => {
          this.plugin.settings.noAggregateChildren = v;
          await this.plugin.save();
          await this.plugin.refreshViews();
        });
        return t;
      });
    new Setting(containerEl)
      .setName("非展即收（同时只展开一个项目）")
      .setDesc("开启后，展开某个项目的任务面板时，其它已展开的项目与置顶汇总会自动收起；适合逐项推进。")
      .addToggle((t) => {
        t.setValue(getExclusiveExpand(this.plugin.settings));
        t.onChange(async (v) => {
          this.plugin.settings.exclusiveExpand = v;
          await this.plugin.save();
          await this.plugin.refreshViews();
        });
        return t;
      });
    new Setting(containerEl)
      .setName("任务笔记与任务项关联")
      .setDesc("开启后，在看板与源笔记左右分屏时，点击笔记里某个任务所在行，看板会自动展开并高亮对应任务。看板工具栏的「关联」按钮是同一开关的快捷切换（0.3.4 起）。")
      .addToggle((t) => {
        t.setValue(getLinkNoteTask(this.plugin.settings));
        t.onChange(async (v) => {
          this.plugin.settings.linkNoteTask = v;
          await this.plugin.save();
          await this.plugin.refreshViews();
        });
        return t;
      });
    new Setting(containerEl)
      .setName("备注快速预览")
      .setDesc("桌面端专用（0.3.8）：按住 Ctrl（或 Cmd）并把鼠标悬停在任务行上，弹出悬浮小窗显示该任务的备注内容；鼠标移入悬浮窗后双击即进入备注编辑状态。移动端不支持此操作，仍通过任务行的 ☰ 按钮预览/编辑备注。")
      .addToggle((t) => {
        t.setValue(getNoteHoverPreview(this.plugin.settings));
        t.onChange(async (v) => {
          this.plugin.settings.noteHoverPreview = v;
          await this.plugin.save();
          await this.plugin.refreshViews();
        });
        return t;
      });
    new Setting(containerEl)
      .setName("顶部按钮图标显示")
      .setDesc("开启后（0.3.8），看板顶部工具栏的「添加项目 / 刷新 / 设置 / 折叠全部 / 关联」按钮只显示图标不显示文字（悬停查看提示，「关联」开关用图标状态区分开/关），在手机等窄屏上节省显示空间。")
      .addToggle((t) => {
        t.setValue(getToolbarIconOnly(this.plugin.settings));
        t.onChange(async (v) => {
          this.plugin.settings.toolbarIconOnly = v;
          await this.plugin.save();
          await this.plugin.refreshViews();
        });
        return t;
      });

    const dump = (title: string, list: ProjectItem[], restore: (id: string) => boolean): void => {
      containerEl.createEl("h4", { text: title + "（" + list.length + "）" });
      const box = containerEl.createDiv({ cls: "tlb-settings-list" });
      if (!list.length) box.createEl("div", { cls: "tlb-hint", text: "（无）" });
      for (const it of list) {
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
    containerEl.createEl("h4", { text: "已删除项目（" + deleted.length + "，保留 "
      + (typeof s.deletedRetentionDays === "number" ? s.deletedRetentionDays : 30) + " 天）" });
    const delBox = containerEl.createDiv({ cls: "tlb-settings-list" });
    if (!deleted.length) delBox.createEl("div", { cls: "tlb-hint", text: "（无）" });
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
}

// ------------------------------------------------------------------ //
// plugin
// ------------------------------------------------------------------ //
export default class TaskListPlugin extends Plugin {
  settings: BoardSettings = makeSettings();
  private timer: number | null = null;
  /** 0.4.2: when the current modify-debounce window started (2s max-wait cap). */
  private refreshScheduledAt = 0;
  /** 0.1.5: periodic backup timer; cleared on unload / settings change. */
  private syncTimer: number | null = null;
  /** 0.2.1: recent jump destinations for 右键 → 返回前一位置 (newest last). */
  /** 0.4.6 (需求 2/3): in-board jump back-stack for 返回前一位置. */
  navHistory: Array<
    | { kind: "board"; projectId: string; line: number; name: string }
    | { kind: "search"; query: string; page: number }
  > = [];

  async onload(): Promise<void> {
    try {
      this.settings = normalizeSettings(await this.loadData());
    } catch (_e) {
      this.settings = makeSettings();
    }

    this.registerView(VIEW_TYPE, (leaf: WorkspaceLeaf) => new BoardView(leaf, this));

    // 0.4.4 (需求 1): 复制当前项目/任务链接 produces obsidian://tlp-jump
    // URIs. Clicking one (from any note) lands on the board row like the
    // pinned summary jump.
    this.registerObsidianProtocolHandler("tlp-jump", (params) => void this.openBoardAndFocus(params as Record<string, string>));

    this.addCommand({
      id: "open",
      name: "打开任务看板（新标签页）",
      callback: () => {
        void this.openBoard();
      },
    });

    // 0.1.7: bindable command for the collapse-all action (top button and
    // bottom-right floating button share the same handler).
    this.addCommand({
      id: "toggle-all-panels",
      name: "折叠/展开全部项目和任务",
      callback: () => {
        void this.toggleAllPanels();
      },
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
      },
    });

    this.addSettingTab(new TaskListSettingTab(this.app, this));
    // 0.2.4: no workspace-level FAB; each board view owns its own (see render).

    // 0.1.5: one-time migration of top-level note links into sibling auto
    // children (idempotent), then persist so the change survives a restart.
    // When heading expansion is on, a linked note is already represented by
    // its heading children; skip migration so we don't add a duplicate twin.
    if (!getExpandHeadings(this.settings) && migrateNoteChildren(this.settings)) {
      void this.saveData(this.settings);
    }

    // 0.1.8: with heading expansion on, rebuild auto heading children once at
    // load using the new "skip taskless levels" derivation. Idempotent: the
    // tree is rewritten (collapsed states carried over) only when it differs.
    if (getExpandHeadings(this.settings)) {
      void this.rederiveHeadingTrees().then(async (changed) => {
        if (!changed) return;
        await this.saveData(this.settings);
        await this.refreshViews();
      });
    }

    const dropped = pruneDeleted(this.settings);
    if (dropped) void this.saveData(this.settings);

    this.restartSyncTimer();

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (!(file instanceof TFile) || file.extension !== "md") return;
        // 0.1.5: the mirror note is backup-only. Hand edits to it are NOT
        // written back into data.json any more; rename repair is driven by
        // the vault "rename" event below.
        if (isSyncNotePath(file.path, this.settings)) return;
        this.scheduleRefresh(file.path);
      })
    );

    // 0.1.5: Obsidian rename/move -> repair every stored wikilink in projects,
    // heading snapshot, archived and trashed trees. Renaming a linked note
    // therefore keeps each project/child association without any md round-trip.
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath: string) => {
        if (!(file instanceof TFile) || file.extension !== "md") return;
        const wasSync = isSyncNotePath(oldPath, this.settings);
        if (wasSync) {
          this.settings.syncNote = file.basename;
          this.settings.syncNotePath = file.path;
          void this.saveData(this.settings);
        }
        if (!renameLinkedNotes(this.settings, oldPath, file.path) && !wasSync) return;
        void this.save().then(() => this.refreshViews());
      })
    );

    // 0.2.5: note -> task association. Covers BOTH live preview and reading
    // mode; line numbers come from clicked text, not just cursor timing.
    this.registerDomEvent(docBody(), "click", (ev: MouseEvent) => {
      if (!getLinkNoteTask(this.settings)) return;
      void this.revealFromNoteClick(ev.target as HTMLElement | null);
    });
  }

  /**
   * 0.2.5: map a click inside a markdown pane to its source line and reveal
   * the corresponding board task. Public so regression tests can drive it
   * without a real CodeMirror instance.
   */
  async revealFromNoteClick(target: HTMLElement | null): Promise<boolean> {
    if (!target || typeof target.closest !== "function") return false;
    const inEditor = !!target.closest(".cm-editor, .markdown-source-view");
    const inReading = !!target.closest(".markdown-reading-view, .markdown-preview-view");
    if (!inEditor && !inReading) return false;
    const ws = this.app.workspace as unknown as {
      getLeavesOfType?: (t: string) => Array<{ containerEl?: HTMLElement; view?: { file?: TFile | null } }>;
      getActiveFile?: () => TFile | null;
      getActiveViewOfType?: (t: unknown) => { editor?: { getCursor?: (head?: string) => { line: number } } } | null;
    };
    // Prefer the file of the pane that was actually clicked (the active file
    // can lag behind when the user clicks an inactive split).
    const leafEl = target.closest(".workspace-leaf") as HTMLElement | null;
    const leaves = typeof ws.getLeavesOfType === "function" ? (ws.getLeavesOfType("markdown") || []) : [];
    const leaf = leaves.find((l) => l && l.containerEl === leafEl);
    let file: TFile | null = (leaf && leaf.view && leaf.view.file) || null;
    if (!file && typeof ws.getActiveFile === "function") file = ws.getActiveFile();
    if (!file || file.extension !== "md") return false;

    let near: number | null = null;
    let clicked = "";
    if (inEditor) {
      const view = typeof ws.getActiveViewOfType === "function" && MarkdownView
        ? ws.getActiveViewOfType(MarkdownView) : null;
      const editor = view && view.editor;
      if (editor && typeof editor.getCursor === "function") {
        const cursor = editor.getCursor("head");
        if (cursor && typeof cursor.line === "number") near = cursor.line;
      }
      const lineEl = target.closest(".cm-line") as HTMLElement | null;
      clicked = lineEl ? lineEl.textContent || "" : "";
    } else {
      const node = target.closest("li, p, h1, h2, h3, h4, h5, h6, .cm-line") as HTMLElement | null;
      clicked = node ? node.textContent || "" : target.textContent || "";
    }
    const path = file.path;
    // 0.4.2: stale-cache handling lives inside revealNoteLine/revealNoteText
    // (they invalidate the clicked note's preview/doc caches before reading).
    const raw = await this.app.vault.cachedRead(file);
    const at = matchNoteLineByText(String(raw).split(/\r?\n/), clicked, near);
    let revealed = false;
    if (at !== null) {
      // 0.4.2: pass the clicked text so the distance fallback can verify a
      // far-away candidate instead of jumping to whatever line USED to be near.
      const results = await Promise.all(this.boardViews().map((v) => v.revealNoteLine(path, at, clicked)));
      revealed = results.some(Boolean);
    }
    if (!revealed && clicked) {
      // 0.2.6: reading-mode text can differ from the source line (wikilinks,
      // bold, block ids). Fall back to matching the actual TASK text across
      // all projects instead of giving up on the raw line number. 0.4.2:
      // same-note tasks outrank every other note's candidate.
      const results = await Promise.all(this.boardViews().map((v) => v.revealNoteText(clicked, path)));
      revealed = results.some(Boolean);
    }
    return revealed;
  }

  /** 0.1.8: rebuild every whole-note link's auto heading children at load. */
  async rederiveHeadingTrees(): Promise<boolean> {
    let changed = false;
    // 0.2.1: derivation is opt-in — with the heading switch off a refresh or
    // reload must NOT invent heading children (regression guard).
    if (!getExpandHeadings(this.settings)) return changed;
    const walk = async (list: ProjectItem[]): Promise<void> => {
      for (const it of list) {
        if (it.link) {
          try {
            changed = (await rederiveHeadingChildren(this.app, it, this.settings)) || changed;
          } catch (_e) { /* keep going; next load retries */ }
        }
        await walk(it.children || []);
      }
    };
    await walk(this.settings.projects);
    return changed;
  }

  /**
   * 0.3.5 / 0.4.2: whole-note links rederive their heading children on the
   * modify debounce, so restructuring the note (new #### heading, tasks moved
   * between sections) reflects in the board without a refresh click.
   * - 0.3.5: a link that had NO checklist tasks when it was added stays
   *   childless (taskHeadingTree finds nothing) until the note has grown to
   *   MORE than 3 checklist tasks (>=4) — this avoids deriving an empty tree
   *   on every keystroke in a still-empty note.
   * - 0.4.2: links that ALREADY have auto children rederive unconditionally
   *   on the modify debounce. rederiveHeadingChildren is merge-style and
   *   idempotent (sameShape short-circuits when the tree is unchanged), so
   *   manual children, deletion memory, ids, collapse states and anchors all
   *   survive; the tree only rewrites when the headings actually moved.
   */
  async autoRederiveGrownNotes(path: string): Promise<boolean> {
    if (!getExpandHeadings(this.settings)) return false;
    let changed = false;
    const walk = async (list: ProjectItem[]): Promise<void> => {
      for (const it of list) {
        if (it.link) {
          const sub = parseLink(it.link);
          if (sub && sub.path && !sub.heading && !sub.block) {
            const file = fileFor(this.app, sub.path, "");
            if (file && file.path === path) {
              if (!(it.children || []).some((c) => c.auto)) {
                let text = "";
                try { text = await this.app.vault.cachedRead(file); } catch (_e) { text = ""; }
                if (text) {
                  const lineCount = text.split(/\r?\n/).length;
                  const { total } = countTasks(tasksInRange(parseOutline(text).root, 0, lineCount));
                  if (total > 3) {
                    try {
                      changed = (await rederiveHeadingChildren(this.app, it, this.settings)) || changed;
                    } catch (_e) { /* keep going; the next modify retries */ }
                  }
                }
              } else {
                // 0.4.2: existing tree — merge-style rederive (idempotent).
                try {
                  changed = (await rederiveHeadingChildren(this.app, it, this.settings)) || changed;
                } catch (_e) { /* keep going; the next modify retries */ }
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

  /**
   * 0.2.1: record a deleted derived child's chain under its derivation root
   * (nearest whole-note ancestor), so refresh / reload keeps it deleted.
   */
  rememberAutoDeletionFor(item: ProjectItem): void {
    if (!item.auto || !item.link) return; // manual rows come back by themselves
    const chain: string[] = [item.link];
    const guard = new Set<string>();
    let pid = findParentId(this.settings, item.id);
    let cur = pid ? findItem(this.settings, pid) : null;
    let rootId: string | null = null;
    while (cur && !guard.has(cur.id)) {
      guard.add(cur.id);
      const sub = cur.link ? parseLink(cur.link) : null;
      if (sub && sub.path && !sub.heading && !sub.block) { rootId = cur.id; break; }
      chain.unshift(cur.link);
      const npid = findParentId(this.settings, cur.id);
      cur = npid ? findItem(this.settings, npid) : null;
    }
    if (rootId) rememberAutoDeletion(this.settings, rootId, chain);
  }

  /** Periodic data.json -> md backup. Interval comes from settings (minutes). */
  restartSyncTimer(): void {
    if (this.syncTimer !== null) {
      window.clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.settings.syncEnabled === false) return;
    const mins = typeof this.settings.syncMinutes === "number" && this.settings.syncMinutes >= 1
      ? Math.floor(this.settings.syncMinutes) : 30;
    this.syncTimer = window.setInterval(() => {
      void this.writeMirror(false);
    }, mins * 60 * 1000);
  }

  /** 0.2.4: text shown on each board view's own collapse FAB. */
  collapseFabText = "⇱";

  /** 0.2.1: public — the refresh button collapses every board view. */
  boardViews(): BoardView[] {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE) || [];
    return leaves.map((leaf) => leaf.view).filter((v): v is BoardView => v instanceof BoardView);
  }

  async toggleAllPanels(): Promise<void> {
    const views = this.boardViews();
    let anyOpen = views.some((v) => v.hasOpenPanels());
    const walk = (list: ProjectItem[]): void => {
      for (const it of list) { if (!it.collapsed) anyOpen = true; walk(it.children || []); }
    };
    walk(this.settings.projects);
    if (anyOpen) {
      for (const v of views) v.collapseAll();
      this.collapseFabText = "⇲";
      new Notice("已折叠全部项目和任务");
    } else {
      for (const v of views) v.expandAll();
      this.collapseFabText = "⇱";
      new Notice("已展开全部项目");
    }
    await this.save();
    for (const v of views) await v.render();
  }

  onunload(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    if (this.syncTimer !== null) {
      window.clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
  }

  /** Guard against the mirror's own modify event triggering a loop. */
  private mirrorWriting = false;

  async save(): Promise<void> {
    // 0.1.5: persistence only. Mirror backup is now opt-in / timed, so a
    // project edit no longer rewrites the md note on every keystroke.
    await this.saveData(this.settings);
  }

  /** data.json -> the user's md note (created on first save). */
  async writeMirror(interactive = true): Promise<boolean> {
    const name = normalizeNoteName(this.settings.syncNote || DEFAULT_SYNC_NOTE);
    if (!name) {
      new Notice("同步笔记名不能为空");
      return false;
    }
    const text = serializeMirror(this.settings);
    this.mirrorWriting = true;
    try {
      let file = await syncFileFor(this.app, this.settings);
      if (!file) {
        // Never create a file without the .md extension: Obsidian would
        // not show it as a note (the old bug behind 'nothing happened').
        file = await this.app.vault.create(name + ".md", text);
      } else {
        const old = await this.app.vault.cachedRead(file);
        const full = preserveFrontmatter(old, text);
        if (old !== full) await this.app.vault.modify(file, full);
      }
      this.settings.syncNote = file.basename;
      this.settings.syncNotePath = file.path;
      this.settings.syncAt = Date.now();
      await this.saveData(this.settings);
      if (interactive) new Notice("已写入同步笔记：" + file.path);
      return true;
    } catch (e) {
      new Notice("写入同步笔记失败：" + (e instanceof Error ? e.message : String(e)));
      return false;
    } finally {
      this.mirrorWriting = false;
    }
  }

  private views(): BoardView[] {
    const out: BoardView[] = [];
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof BoardView) out.push(leaf.view);
    }
    return out;
  }

  async refreshViews(): Promise<void> {
    for (const v of this.views()) {
      v.clearPreviews();
      await v.render();
    }
  }

  private scheduleRefresh(path: string): void {
    clearDocCache(path);
    const now = Date.now();
    // 0.4.2: cap the debounce. A plain timer resets on EVERY modify, so
    // continuous edits (typing a block, moving tasks around) could postpone
    // refreshViews — and the 0.4.2 heading rederive — indefinitely. Once the
    // current debounce window is older than 2s, stop resetting: let the
    // pending timer fire (the extra tail timer just runs one idempotent
    // refresh more).
    if (this.timer !== null && now - this.refreshScheduledAt >= 2000) {
      // keep the pending timer; the tail timer below runs after it, harmless.
    } else if (this.timer !== null) {
      window.clearTimeout(this.timer);
    } else {
      this.refreshScheduledAt = now;
    }
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void (async () => {
        // 0.3.5/0.4.2: whole-note links rederive their heading children on
        // the modify debounce (threshold for still-childless links, merge
        // rederive for existing trees).
        const grew = await this.autoRederiveGrownNotes(path);
        if (grew) await this.save();
        await this.refreshViews();
      })();
    }, 300);
  }

  async openBoard(): Promise<void> {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0] || null;
    if (!leaf) {
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    const view = leaf.view;
    if (view instanceof BoardView) await view.render();
    this.app.workspace.revealLeaf(leaf);
  }

  /** 0.4.4 (需求 1): open (or reuse) the board and focus the linked row. */
  private async openBoardAndFocus(params: Record<string, string>): Promise<void> {
    const pid = String(params.project || "");
    const lineN = Number(params.line !== undefined ? params.line : -1);
    const name = String(params.name || "");
    if (!pid) {
      new Notice("看板跳转链接缺少项目参数");
      return;
    }
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0] || null;
    if (!leaf) {
      await this.openBoard();
      leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0] || null;
    }
    if (!leaf) {
      new Notice("打不开任务看板");
      return;
    }
    this.app.workspace.revealLeaf(leaf);
    const view = leaf.view;
    if (view instanceof BoardView) await view.focusFromLink(pid, Number.isFinite(lineN) ? lineN : -1, name);
  }
}

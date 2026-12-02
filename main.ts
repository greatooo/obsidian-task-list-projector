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
  Menu,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  WorkspaceLeaf,
} from "obsidian";
import {
  DoneNode,
  Outline,
  TaskItem,
  compactNumber,
  countTasks,
  headingName,
  headingTree,
  parseLink,
  parseLinks,
  parseOutline,
  refreshAncestors,
  resolveRange,
  taskHeadingTree,
  tasksInBlock,
  tasksInRange,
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
  getNoAggregateChildren,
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
  pruneDeleted,
  removeProject,
  renameLinkedNotes,
  reorder,
  reorderPinned,
  relocatePinned,
  restoreArchived,
  restoreBeforeHeadings,
  restoreDeleted,
  setAutoChildren,
  setTaskOrder,
  shiftProject,
  snapshotBeforeHeadings,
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
/** Body element for the always-visible floating button. */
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
    // "exclude" drops items with no text, but keeps their children by lifting
    // them one level up so nothing else silently disappears.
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
        if (mode === "exclude" && !t.text.trim()) {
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
class NotePickerModal extends Modal {
  private query = "";
  private listEl: HTMLElement | null = null;
  private detailEl: HTMLElement | null = null;

  constructor(
    app: App,
    private onPick: (link: string, file: TFile) => void,
    private plain = false
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "选择库内笔记" });
    contentEl.createDiv({
      cls: "tlb-hint",
      text: "输入 [[笔记名 或直接输入关键词搜索；选中笔记后可继续选内部标题或块 ID。",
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

  private async search(): Promise<void> {
    if (!this.listEl) return;
    this.listEl.empty();
    if (this.detailEl) this.detailEl.empty();
    const q = this.query.trim().replace(/^\[\[/, "").replace(/\]\]$/, "").toLowerCase();
    const all = this.app.vault.getMarkdownFiles();
    const hits = (q
      ? all.filter((f) => f.basename.toLowerCase().includes(q) || f.path.toLowerCase().includes(q))
      : all
    ).slice(0, 40);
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

  private async showDetail(file: TFile): Promise<void> {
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
    add("整篇笔记", this.plain ? file.basename : "[[" + file.basename + "]]", file);
    if (this.plain) return; // the sync-note field needs the note only, not headings / blocks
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
    projectId: string; line: number; task: PreviewTask | null;
  }> = [];
  /** Newly inserted empty line: keep it visible and open its editor once. */
  private pendingEdit: { id: string; line: number } | null = null;
  constructor(leaf: WorkspaceLeaf, private plugin: TaskListPlugin) {
    super(leaf);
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
    await this.render();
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
    const sub = parseLink(link);
    if (!sub || !sub.path) return;
    const file = fileFor(this.app, sub.path, "");
    if (!file) {
      new Notice("找不到已存在的笔记：" + sub.path);
      return;
    }
    // 0.2.1: remember the destination so 返回前一位置 can come back here.
    this.pushNav({
      link: file.path,
      label: sub.heading ? sub.heading : sub.block ? "^" + sub.block : file.basename,
    });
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
    el.empty();
    el.addClass("tlb-view");
    applyBarColors(el, this.plugin.settings);
    // 0.2.3: board-level font size; CSS uses var(--tlb-font-size, 14px).
    el.style.setProperty("--tlb-font-size", getFontSize(this.plugin.settings) + "px");

    const bar = el.createDiv({ cls: "tlb-toolbar" });
    const add = bar.createEl("button", { cls: "tlb-btn", text: "＋ 添加项目" });
    add.onclick = () => this.editProject(null, null);
    const refresh = bar.createEl("button", { cls: "tlb-btn", text: "↻ 刷新" });
    refresh.title = "重读笔记并按标题派生规则合并子项目（只增改、不复活已删除项），完成后全部折叠";
    refresh.onclick = async () => {
      clearDocCache();
      this.previews.clear();
      // 0.2.1: refresh re-derives heading children (merge-style, memory-aware)
      // and returns the board to the all-collapsed initial state.
      await this.plugin.rederiveAll();
      for (const v of this.plugin.boardViews()) v.collapseAll();
      await this.plugin.save();
      await this.render();
    };
    const settings = bar.createEl("button", { cls: "tlb-btn", text: "设置" });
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
    const fold = bar.createEl("button", { cls: "tlb-btn tlb-fold-btn", text: "⇱ 折叠全部" });
    fold.title = "一键折叠全部项目和任务（可绑定快捷键：折叠/展开全部项目和任务）";
    fold.onclick = () => void this.plugin.toggleAllPanels();
    // 0.1.6: whole-board search (project name / note / task text / note lines).
    const search = bar.createEl("input", { cls: "tlb-search", type: "search" });
    search.placeholder = "搜索项目 / 任务 / 备注关键词";
    search.title = "搜索整个项目清单：项目名、关联笔记、任务文本与备注行；点结果定位跳转";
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
          this.addRefMenuItems(menu, item.id, item.link || null, "项目");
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
          const ownTargets = noteTargetsOf(item.link);
          const meaningful = item.children.some((c) => {
            if (!c.auto) return true;
            const sub = parseLink(c.link);
            if (!(sub && sub.path && !sub.heading && !sub.block)) return true;
            return !ownTargets.has(noteTargetOf(c.link));
          });
          if (meaningful) {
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
          ? (item.collapsed ? "点击展开下一级子项目" : "点击折叠收起子项目")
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

        if (isOpen) {
          // 0.1.8: with「父级不汇总全部子任务」on, a parent WITH children draws
          // no merged pane at all — only its sub-project rows below (each one
          // expands into its own task list). A childless parent keeps its pane.
          const hideMerged = getNoAggregateChildren(this.plugin.settings) && item.children.length > 0;
          if (!hideMerged) {
            if (item.children.length) {
              const sources = await this.collectAggregateSources(item);
              this.drawPreview(tbody, item.id, pv, sources);
            } else {
              this.drawPreview(tbody, item.id, pv);
            }
          }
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
    // 0.1.7: clearing the keyword (typing or the native "x") hides the whole strip.
    if (!q) {
      box.addClass("tlb-search-hidden");
      this.searchPage = 0;
      this.searchHits = [];
      return;
    }
    const hits: Array<{
      kind: "project" | "task"; label: string; detail: string;
      projectId: string; line: number; task: PreviewTask | null;
    }> = [];
    // 0.2.3: de-duplicate task hits by note + source line + text. The same
    // task reached via several projects (or a parent aggregate) used to show
    // up as multiple identical results.
    const seenTasks = new Set<string>();
    const walk = async (list: ProjectItem[]): Promise<void> => {
      for (const item of list) {
        const name = displayName(item);
        const noteText = (item.link || "").replace(/\[\[|\]\]/g, "");
        if ((name + " " + noteText).toLowerCase().includes(q)) {
          hits.push({ kind: "project", label: name || "手工行", detail: noteText || "无关联笔记", projectId: item.id, line: -1, task: null });
        }
        const pv = await this.previewFor(item);
        if (pv.file) {
          const flat: FlatTask[] = [];
          flattenTasks(pv.tasks, "", flat);
          for (const f of flat) {
            const notes = (f.task.notes || []).join(" ");
            const hay = (f.task.text + " " + notes + " " + pv.file.basename).toLowerCase();
            if (hay.includes(q)) {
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
              });
            }
          }
        }
        await walk(item.children || []);
      }
    };
    await walk(this.plugin.settings.projects);
    this.searchHits = hits;
    if (!hits.length) {
      box.removeClass("tlb-search-hidden");
      box.createDiv({ cls: "tlb-hint", text: "没有匹配项：" + query });
      return;
    }
    this.renderSearchPage(box, query);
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
        if (hit.kind === "project") void this.focusProject(hit.projectId);
        else void this.focusTask(hit.projectId, hit.line);
      };
      row.createSpan({ cls: "tlb-hint", text: hit.detail });
      if (hit.kind === "task" && hit.task) {
        const pv = this.previews.get(hit.projectId);
        if (pv) {
          const src = row.createEl("button", { cls: "tlb-op", text: "↗源笔记", title: "打开源笔记并定位该任务行" });
          src.onclick = () => void this.jumpToTask(pv, hit.task as PreviewTask);
        }
      }
    }
  }

  /** Expand ancestors and scroll to a project row without losing the search box. */
  private async focusProject(id: string): Promise<void> {
    const changed = this.expandAncestors(id);
    if (changed) await this.plugin.save();
    await this.render();
    const target = byData(this.contentEl, "tr.tlb-row", "id", id);
    if (!target) { new Notice("未找到该项目行"); return; }
    target.addClass("tlb-task-flash");
    if (typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "center" });
    this.flashOff(target);
  }

  /** Expand the owner project, then scroll+flash its exact task row. */
  private async focusTask(id: string, line: number): Promise<void> {
    const changed = this.expandAncestors(id);
    this.openPreview(id);
    if (changed) await this.plugin.save();
    await this.render();
    let target = byData(this.contentEl, '.tlb-task-row[data-project="' + id + '"]', "line", line);
    if (!target) {
      // 0.2.3: an aggregate panel tags rows with the SOURCE project id, which
      // differs from the board project clicked in search. Fall back to any
      // task row at the same source line before declaring it stale.
      const sameLine = Array.from(this.contentEl.querySelectorAll(".tlb-task-row"))
        .find((el) => (el as HTMLElement).dataset.line === String(line)) as HTMLElement | undefined;
      if (sameLine) target = sameLine;
    }
    if (!target) { new Notice("已展开项目；该任务行可能已被移动或删除"); return; }
    target.addClass("tlb-task-flash");
    if (typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "center" });
    this.flashOff(target);
  }

  private flashOff(target: HTMLElement): void {
    const doc = target.ownerDocument;
    const win = doc.defaultView as (Window & { setTimeout?: (fn: () => void, ms: number) => number }) | null;
    if (win && typeof win.setTimeout === "function") {
      win.setTimeout(() => target.removeClass("tlb-task-flash"), 1800);
    }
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
  private pushNav(entry: { link: string; line?: number; label: string }): void {
    const h = this.plugin.navHistory;
    h.push(entry);
    if (h.length > 50) h.splice(0, h.length - 50);
  }

  /** Right-click → 返回前一位置: reopen the most recent jump target. */
  private async goBack(): Promise<void> {
    const entry = this.plugin.navHistory.pop();
    if (!entry) {
      new Notice("没有可返回的前一位置");
      return;
    }
    if (typeof entry.line === "number" && entry.line >= 0) {
      const file = fileFor(this.app, entry.link, "");
      if (!file) {
        new Notice("找不到已存在的笔记：" + entry.link);
        return;
      }
      const leaf = this.app.workspace.getLeaf(true);
      try {
        await leaf.openFile(file, { eState: { line: entry.line } });
      } catch (_e) {
        await leaf.openFile(file);
      }
    } else {
      await this.jumpTo(entry.link);
    }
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

  /** Right-click → 关联任务或项目: pick any note/heading/block as a link row. */
  private attachRef(anchor: string): void {
    new NotePickerModal(this.app, (link) => {
      if (!addRefLink(this.plugin.settings, anchor, link, "")) return;
      void this.plugin.save().then(() => this.render());
    }).open();
  }

  /** Shared menu entries for project / task rows (0.2.1). */
  private addRefMenuItems(
    menu: { addItem: (cb: (mi: { setTitle: (t: string) => unknown; setIcon: (i: string) => unknown; onClick: (fn: () => void) => unknown }) => unknown) => unknown },
    anchor: string,
    copySource: string | null,
    copyLabel: string
  ): void {
    menu.addItem((mi) => mi.setTitle("关联任务或项目…").setIcon("link")
      .onClick(() => this.attachRef(anchor)));
    menu.addItem((mi) => mi.setTitle("复制当前" + copyLabel + "链接").setIcon("copy")
      .onClick(() => {
        if (!copySource) {
          new Notice("这一行没有可复制的链接");
          return;
        }
        void this.copyText(copySource, copyLabel);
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
        if (e.ctrlKey || e.metaKey) void this.jumpTo(ref.link);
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
    for (const e of entries) {
      // 0.2.2: completed pinned tasks are hidden as well; stats stay full.
      if (e.kind === "task" && getHideCompleted(this.plugin.settings) && e.task.done) continue;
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

  /** 0.0.9: jump to the owner project in this board and locate the task row. */
  private async jumpToPinned(ref: PinnedRef): Promise<void> {
    const owner = findItem(this.plugin.settings, ref.projectId);
    if (!owner) {
      new Notice("原项目已被删除");
      return;
    }
    const changed = this.expandAncestors(ref.projectId);
    if (changed) await this.plugin.save();
    if (ref.kind === "project") {
      await this.focusProject(ref.projectId);
      return;
    }
    this.openPreview(ref.projectId);
    await this.render();
    let target = byData(this.contentEl, '.tlb-task-row[data-project="' + ref.projectId + '"]', "line", ref.line);
    if (!target) {
      const sameLine = Array.from(this.contentEl.querySelectorAll(".tlb-task-row"))
        .find((el) => (el as HTMLElement).dataset.line === String(ref.line)) as HTMLElement | undefined;
      if (sameLine) target = sameLine;
    }
    if (target) {
      target.addClass("tlb-task-flash");
      if (typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "center" });
      this.flashOff(target);
    } else {
      new Notice("已展开原项目；该任务行可能已被移动或删除");
    }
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
    // 0.2.1: remember the destination so 返回前一位置 can come back here.
    this.pushNav({ link: pv.file.path, line: task.line, label: task.text || "第 " + (task.line + 1) + " 行" });
    const leaf = this.app.workspace.getLeaf(true);
    try {
      // eState.line is 0-based in Obsidian's editor state.
      await leaf.openFile(pv.file, { eState: { line: task.line } });
    } catch (_e) {
      await leaf.openFile(pv.file);
    }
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
    if (asChild) {
      newIndent = indent + unit;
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
    full.splice(at, 0, newIndent + "- [ ] ");
    try {
      await this.app.vault.modify(pv.file, full.join(nl));
    } catch (_e) {
      new Notice("写回笔记失败：" + pv.file.basename);
      return;
    }
    pv.text = full.join(nl);
    clearDocCache(pv.file.path);
    this.pendingEdit = { id, line: at };
    this.previews.clear();
    await this.plugin.refreshViews();
  }

  /**
   * 0.1.7: every task source under a parent (itself + all descendants),
   * de-duplicated by note path + line. Each task keeps its OWN owner id so
   * checkbox edits and source-note jumps write back to the right project.
   */
  private async collectAggregateSources(
    root: ProjectItem
  ): Promise<Array<{ ownerId: string; ownerName: string; pv: PreviewData }>> {
    const out: Array<{ ownerId: string; ownerName: string; pv: PreviewData }> = [];
    const seenFile = new Set<string>();
    const walk = async (item: ProjectItem): Promise<void> => {
      const pv = await this.previewFor(item);
      if (pv.file && pv.tasks.length) {
        const key = pv.file.path;
        if (!seenFile.has(key)) {
          seenFile.add(key);
          out.push({ ownerId: item.id, ownerName: displayName(item) || pv.file.basename, pv });
        }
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
      if (hideDone && t.done) continue;
      const autoEdit = !!(pe && pe.id === oid && t.line === pe.line);
      if (autoEdit) this.pendingEdit = null;
      const line = list.createDiv({ cls: "tlb-task-row" });
      line.dataset.line = String(t.line);
      line.dataset.project = oid;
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
      text.title = "点击编辑；Ctrl/Cmd+Enter 跳到源笔记该行";
      text.onclick = (e: MouseEvent) => {
        e.stopPropagation();
        this.beginEdit(text, opv, t);
      };
      if (autoEdit) this.beginEdit(text, opv, t);
      // Right-click (long-press on touch) inserts a new checkbox in the
      // source note, either at the same level or one level deeper.
      line.oncontextmenu = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        const menu = new Menu(this.app);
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
        this.addRefMenuItems(menu, oid + ":" + t.line, this.taskLink(opv, t), "任务");
        menu.showAtMouseEvent(e);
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
          // 0.1.0: snapshot once before expanding; restore it when switching off.
          if (v && !s.expandHeadings) snapshotBeforeHeadings(s);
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
          } else if (!restoreBeforeHeadings(s)) {
            collapseAutoChildren(s);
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
  /** 0.1.5: periodic backup timer; cleared on unload / settings change. */
  private syncTimer: number | null = null;
  /** 0.1.6: always-visible bottom-right collapse / expand button. */
  private collapseFab: HTMLElement | null = null;
  /** 0.2.1: recent jump destinations for 右键 → 返回前一位置 (newest last). */
  navHistory: Array<{ link: string; line?: number; label: string }> = [];

  async onload(): Promise<void> {
    try {
      this.settings = normalizeSettings(await this.loadData());
    } catch (_e) {
      this.settings = makeSettings();
    }

    this.registerView(VIEW_TYPE, (leaf: WorkspaceLeaf) => new BoardView(leaf, this));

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
    this.addCollapseFab();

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

  /** 0.1.6: floating button stays in the workspace regardless of active tab. */
  private addCollapseFab(): void {
    const btn = docBody().createEl("button", {
      cls: "tlb-fab", text: "⇱", title: "一键折叠全部项目和任务；全部折叠时再点则全部展开",
    });
    this.registerDomEvent(btn, "click", () => void this.toggleAllPanels());
    this.collapseFab = btn;
  }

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
      if (this.collapseFab) this.collapseFab.textContent = "⇲";
      new Notice("已折叠全部项目和任务");
    } else {
      for (const v of views) v.expandAll();
      if (this.collapseFab) this.collapseFab.textContent = "⇱";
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
    if (this.collapseFab) {
      this.collapseFab.remove();
      this.collapseFab = null;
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
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void this.refreshViews();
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
}

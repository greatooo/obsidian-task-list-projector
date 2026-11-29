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
  Outline,
  TaskItem,
  countTasks,
  headingName,
  parseLink,
  parseOutline,
  resolveRange,
  tasksInBlock,
  tasksInRange,
} from "./core";
import {
  BoardSettings,
  EmptyTaskMode,
  ProjectItem,
  addProject,
  countAll,
  displayName,
  getEmptyTaskMode,
  getSortDoneLast,
  getTaskOrder,
  makeSettings,
  normalizeSettings,
  removeProject,
  reorder,
  setTaskOrder,
  shiftProject,
  toggleCollapsed,
  updateProject,
} from "./model";

const VIEW_TYPE = "tasklist-projector-view";
const CACHE_MS = 30_000;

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
  children: PreviewTask[];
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
    const conv = (list: TaskItem[]): PreviewTask[] => {
      const out: PreviewTask[] = [];
      for (const t of list) {
        const children = conv(t.children);
        if (mode === "exclude" && !t.text.trim()) {
          for (const child of children) out.push(child);
          continue;
        }
        out.push({
          line: t.line,
          done: t.done,
          status: t.status,
          text: t.text,
          raw: lines[t.line] || "",
          children,
        });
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

async function toggleTask(app: App, pv: PreviewData, task: PreviewTask, done: boolean): Promise<void> {
  const re = /^(\s*-\s*\[)([ xX\/\-?>!])(\])/;
  const changed = await writeTaskLine(app, pv, task, (raw) => {
    const m = re.exec(raw);
    if (!m) return null;
    return m[1] + (done ? "x" : " ") + m[3] + raw.slice(m[0].length);
  });
  if (changed) {
    task.done = done;
    task.status = done ? "x" : " ";
  }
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
/** Preview-only reorder; never written to the source note. */
function moveTask(pv: PreviewData, line: number, delta: number): boolean {
  const hit = locateTask(pv.tasks, line);
  if (!hit) return false;
  const to = hit.idx + (delta < 0 ? -1 : 1);
  if (to < 0 || to >= hit.arr.length) return false;
  const [item] = hit.arr.splice(hit.idx, 1);
  hit.arr.splice(to, 0, item);
  return true;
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

  constructor(app: App, private onPick: (link: string) => void) {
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
    const add = (label: string, link: string): void => {
      const box = this.detailEl as HTMLElement;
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
    for (const h of heads.slice(0, 80)) add("# " + h, "[[" + file.basename + "#" + h + "]]");
    for (const id of blocks.slice(0, 40)) add("^" + id, "[[" + file.basename + "#^" + id + "]]");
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
class BoardView extends ItemView {
  private previews = new Map<string, PreviewData>();
  private expanded = new Set<string>();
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

  /** Jump to an EXISTING note (never create a same-named one). */
  private async jumpTo(link: string): Promise<void> {
    const sub = parseLink(link);
    if (!sub || !sub.path) return;
    const file = fileFor(this.app, sub.path, "");
    if (!file) {
      new Notice("找不到已存在的笔记：" + sub.path);
      return;
    }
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
    bar.createEl("span", { cls: "tlb-count", text: "共 " + total + " 项" });

    const table = el.createEl("table", { cls: "tlb-table" });
    const thead = table.createEl("thead");
    const hr = thead.createEl("tr");
    hr.createEl("th", { cls: "tlb-c-num", text: "" });
    hr.createEl("th", { cls: "tlb-c-name", text: "项目" });
    hr.createEl("th", { cls: "tlb-c-count", text: "完成/总数" });
    hr.createEl("th", { cls: "tlb-c-bar", text: "进度" });

    const tbody = table.createEl("tbody");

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
          const tg = numBox.createEl("button", {
            cls: "tlb-toggle",
            text: item.collapsed ? "▸" : "▾",
          });
          tg.onclick = async (e: MouseEvent) => {
            e.stopPropagation();
            toggleCollapsed(this.plugin.settings, item.id);
            await this.plugin.save();
            await this.render();
          };
        } else {
          numBox.createEl("span", { cls: "tlb-toggle-ph" });
        }
        numBox.createEl("span", { cls: "tlb-num", text: num });

        // column 2: wikilink name + row actions
        const nameTd = row.createEl("td", { cls: "tlb-c-name" });
        const linkEl = nameTd.createEl("a", {
          cls: "internal-link tlb-name",
          text: displayName(item),
        });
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
        addChild.onclick = (e: MouseEvent) => {
          e.stopPropagation();
          this.editProject(null, item.id);
        };
        const edit = ops.createEl("button", { cls: "tlb-op", text: "✎", title: "编辑" });
        edit.onclick = (e: MouseEvent) => {
          e.stopPropagation();
          this.editProject(item.id, parentId);
        };
        const del = ops.createEl("button", { cls: "tlb-op tlb-op-danger", text: "×", title: "删除" });
        del.onclick = async (e: MouseEvent) => {
          e.stopPropagation();
          if (!window.confirm("删除「" + displayName(item) + "」及其所有子项目？")) return;
          removeProject(this.plugin.settings, item.id);
          await this.plugin.save();
          await this.render();
        };

        // preview data (cached, in-memory)
        let pv = this.previews.get(item.id);
        if (!pv || pv.link !== item.link) {
          pv = await loadPreview(this.app, item.link, "", getEmptyTaskMode(this.plugin.settings));
          this.previews.set(item.id, pv);
        }
        const stat = countPreview(pv);
        const value = pct(stat.done, stat.total);
        const isOpen = this.expanded.has(item.id);

        // columns 3 & 4: clicking either toggles the inline task pane
        const countTd = row.createEl("td", {
          cls: "tlb-c-count tlb-clickable",
          text: stat.done + "/" + stat.total,
        });
        countTd.title = "点击展开任务";
        countTd.onclick = (e: MouseEvent) => {
          e.stopPropagation();
          this.toggleExpand(item.id);
        };
        const barTd = row.createEl("td", { cls: "tlb-c-bar tlb-clickable" });
        barTd.title = "点击展开任务";
        barTd.onclick = (e: MouseEvent) => {
          e.stopPropagation();
          this.toggleExpand(item.id);
        };
        const capsule = barTd.createDiv({ cls: "tlb-capsule" });
        const track = capsule.createDiv({ cls: "tlb-track" });
        track.createDiv({ cls: "tlb-seg tlb-done" }).style.width = value + "%";
        track.createDiv({ cls: "tlb-seg tlb-todo" }).style.width = (100 - value) + "%";
        barTd.createEl("span", { cls: "tlb-pct", text: value + "%" });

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
        row.ondragover = (e: DragEvent) => {
          e.preventDefault();
          row.addClass("tlb-drop-target");
        };
        row.ondragleave = () => row.removeClass("tlb-drop-target");
        row.ondrop = async (e: DragEvent) => {
          e.preventDefault();
          row.removeClass("tlb-drop-target");
          const from = e.dataTransfer ? e.dataTransfer.getData("text/plain") : "";
          await dropProject(from, item.id);
        };
        attachTouchDrag(
          rowGrip,
          row,
          "tr.tlb-row",
          "tlb-drop-target",
          () => item.id,
          (el) => (el as HTMLElement).dataset.id || "",
          dropProject
        );

        if (isOpen) this.drawPreview(tbody, item.id, pv);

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
  }

  clearPreviews(): void {
    this.previews.clear();
  }

  private toggleExpand(id: string): void {
    if (this.expanded.has(id)) this.expanded.delete(id);
    else this.expanded.add(id);
    void this.render();
  }

  /** Jump straight to a task's line in its source note (existing file only). */
  private async jumpToTask(pv: PreviewData, task: PreviewTask): Promise<void> {
    if (!pv.file) {
      new Notice("该任务没有关联笔记");
      return;
    }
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

  /** Inline pane: combined count + bar header, then one flat, editable task list. */
  private drawPreview(tbody: HTMLTableSectionElement, id: string, pv: PreviewData): void {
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
    track.createDiv({ cls: "tlb-seg tlb-todo" }).style.width = (100 - v) + "%";
    head.createEl("span", { cls: "tlb-pct", text: v + "%" });
    const src = head.createEl("span", { cls: "tlb-preview-src", text: pv.file ? pv.file.basename : "无关联笔记" });
    src.title = pv.file ? pv.file.path : "";
    const close = head.createEl("button", { cls: "tlb-op", text: "收起", title: "收起" });
    close.onclick = () => this.toggleExpand(id);

    if (!pv.tasks.length) {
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
    // A just-inserted empty line is hidden by emptyTaskMode=exclude: keep it
    // visible for this one edit so the user can actually type into it.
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
            children: [],
          },
          no: String(flat.length + 1),
        });
      }
    }
    const savedOrder = getTaskOrder(this.plugin.settings, id);
    if (savedOrder.length) {
      const rank = new Map<number, number>();
      savedOrder.forEach((ln, i) => rank.set(ln, i));
      flat.sort((a, b) => {
        const ra = rank.has(a.task.line) ? (rank.get(a.task.line) as number) : Number.MAX_SAFE_INTEGER;
        const rb = rank.has(b.task.line) ? (rank.get(b.task.line) as number) : Number.MAX_SAFE_INTEGER;
        return ra - rb;
      });
    }
    if (getSortDoneLast(this.plugin.settings)) {
      // Stable sort: unfinished first, finished grouped at the bottom. Each
      // group keeps the order above (custom drag order, else source order).
      flat.sort((a, b) => Number(a.task.done) - Number(b.task.done));
    }

    const persistOrder = async (): Promise<void> => {
      setTaskOrder(this.plugin.settings, id, flat.map((f) => f.task.line));
      await this.plugin.save();
    };

    for (const { task: t, no } of flat) {
      const autoEdit = !!(pe && pe.id === id && t.line === pe.line);
      if (autoEdit) this.pendingEdit = null;
      const line = list.createDiv({ cls: "tlb-task-row" });
      line.dataset.line = String(t.line);

      // Six-dot drag handle, placed BEFORE the number. Drag reorders only the
      // preview priority (persisted in settings), never the source note.
      const grip = line.createEl("span", { cls: "tlb-grip tlb-task-grip", text: "⠿" });
      grip.setAttribute("title", "拖动调整执行顺序（只改本看板，不动原笔记）");
      line.setAttribute("draggable", "true");
      const dropTask = async (fromStr: string, toStr: string): Promise<void> => {
        const from = Number(fromStr);
        const target = Number(toStr);
        if (!Number.isFinite(from) || !Number.isFinite(target) || from === target) return;
        const idx = flat.findIndex((f) => f.task.line === from);
        const to = flat.findIndex((f) => f.task.line === target);
        if (idx < 0 || to < 0) return;
        const [moved] = flat.splice(idx, 1);
        flat.splice(to, 0, moved);
        await persistOrder();
        await this.render();
      };
      line.ondragstart = (e: DragEvent) => {
        if (touchDragActive) {
          if (typeof e.preventDefault === "function") e.preventDefault();
          return;
        }
        if (e.dataTransfer) e.dataTransfer.setData("text/plain", String(t.line));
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
        await dropTask(e.dataTransfer ? e.dataTransfer.getData("text/plain") : "", String(t.line));
      };
      attachTouchDrag(
        grip,
        line,
        ".tlb-task-row",
        "tlb-task-drop-target",
        () => String(t.line),
        (el) => (el as HTMLElement).dataset.line || "",
        dropTask
      );

      line.createEl("span", { cls: "tlb-task-num", text: no });
      const cb = line.createEl("input", { type: "checkbox" });
      cb.checked = t.done;
      cb.onclick = async (e: MouseEvent) => {
        e.stopPropagation();
        await toggleTask(this.app, pv, t, cb.checked);
        await this.render();
      };
      const isEmpty = !t.text.trim();
      const text = line.createEl("span", { cls: "tlb-task-text" + (isEmpty ? " tlb-task-empty" : "") });
      renderRichText(text, t.text);
      if (isEmpty) {
        // An empty span has no hit area: show a real DOM placeholder so the
        // row stays clickable and editable (the reported empty-item bug).
        text.createSpan({ cls: "tlb-task-empty-ph", text: "（空清单项，点击填写）" });
      }
      text.title = "点击编辑；Ctrl/Cmd+Enter 跳到源笔记该行";
      text.onclick = (e: MouseEvent) => {
        e.stopPropagation();
        this.beginEdit(text, pv, t);
      };
      if (autoEdit) this.beginEdit(text, pv, t);
      // Right-click (long-press on touch) inserts a new checkbox in the
      // source note, either at the same level or one level deeper.
      line.oncontextmenu = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        const menu = new Menu(this.app);
        menu.addItem((item) =>
          item.setTitle("插入任务（同级）").setIcon("plus")
            .onClick(() => void this.insertTask(pv, t, false, id))
        );
        menu.addItem((item) =>
          item.setTitle("插入子任务（下一级）").setIcon("indent")
            .onClick(() => void this.insertTask(pv, t, true, id))
        );
        menu.showAtMouseEvent(e);
      };
      // Explicit jump button next to each task.
      const jump = line.createEl("button", { cls: "tlb-task-op tlb-task-jump", text: "↗", title: "跳到源笔记该任务行" });
      jump.onclick = (e: MouseEvent) => {
        e.stopPropagation();
        void this.jumpToTask(pv, t);
      };
    }
  }

  private editProject(id: string | null, parentId: string | null): void {
    const hit = id ? findItem(this.plugin.settings, id) : null;
    new ProjectModal(
      this.app,
      id ? "编辑项目" : parentId ? "添加子项目" : "添加项目",
      hit ? { name: hit.name, link: hit.link } : { name: "", link: "" },
      async (data) => {
        if (id) updateProject(this.plugin.settings, id, data);
        else addProject(this.plugin.settings, data, parentId);
        this.previews.clear();
        await this.plugin.save();
        await this.render();
      }
    ).open();
  }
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

    new Setting(containerEl)
      .setName("自动排序：未完成优先")
      .setDesc("开启后未完成的任务显示在上方，已完成的归集到下方；两组内保留手动拖拽的顺序。")
      .addToggle((t) => {
        t.setValue(getSortDoneLast(this.plugin.settings));
        t.onChange(async (v) => {
          this.plugin.settings.sortDoneLast = v;
          await this.plugin.save();
          await this.plugin.refreshViews();
        });
        return t;
      });

    new Setting(containerEl).addButton((b) =>
      b.setButtonText("＋ 添加项目").setCta().onClick(() => {
        new ProjectModal(this.app, "添加项目", { name: "", link: "" }, async (data) => {
          addProject(this.plugin.settings, data, null);
          await this.plugin.save();
          this.display();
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
          if (!window.confirm("删除「" + displayName(it) + "」及其所有子项目？")) return;
          removeProject(this.plugin.settings, it.id);
          await this.plugin.save();
          this.display();
        };
        draw(it.children, depth + 1, num);
      }
    };
    draw(this.plugin.settings.projects, 0, "");
  }
}

// ------------------------------------------------------------------ //
// plugin
// ------------------------------------------------------------------ //
export default class TaskListPlugin extends Plugin {
  settings: BoardSettings = makeSettings();
  private timer: number | null = null;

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

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file instanceof TFile && file.extension === "md") this.scheduleRefresh(file.path);
      })
    );
  }

  onunload(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
  }

  async save(): Promise<void> {
    await this.saveData(this.settings);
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

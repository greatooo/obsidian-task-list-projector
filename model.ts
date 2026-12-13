/**
 * TaskList model — project tree model (pure logic, no Obsidian dependency).
 * Projects are stored in the plugin's own data.json, NOT in a note's frontmatter.
 */

export interface ProjectItem {
  id: string;
  /** display name (alias). Empty means derive from `link`. */
  name: string;
  /** [[note]] / [[note#heading]] / [[note#^block]]. Empty = manual row (0/0). */
  link: string;
  children: ProjectItem[];
  collapsed?: boolean;
  /** Generated from a note's markdown headings (0.0.9); replaced on re-expand. */
  auto?: boolean;
}

/** Checklist items whose text is empty (e.g. `- [ ] ` with nothing after it). */
export type EmptyTaskMode = "include" | "exclude";

/** A task pinned into the summary list (may also stay in its original project). */
export interface PinnedRef {
  id: string;
  /** Original project id (where the task / subproject really lives). */
  projectId: string;
  /** 0-based line in the source note; -1 for a pinned project. */
  line: number;
  /** Fallback text if the line moved / project display name. */
  text: string;
  /** 0.1.6: "task" (default, legacy) or "project" (whole subproject). */
  kind?: "task" | "project";
  /** 0.2.3: original task text; lets a pin survive source-line shifts. */
  anchor?: string;
}

/**
 * 0.2.1: a virtual "关联" entry attached BELOW a project / sub-project row
 * or a task row. Like a pinned ref it never touches the source note, but it
 * has no checkbox: it can only be deleted or Ctrl+clicked to jump.
 */
export interface RefLink {
  id: string;
  /** Anchor: a project id, or "<projectId>:<line>" for a task row. */
  anchor: string;
  /** [[note]] / [[note#heading]] / [[note#^block]] target. */
  link: string;
  /** Fallback display text. */
  text: string;
}

/** 0.1.4: default progress-bar colours: rgb(107,189,179) / rgb(253,119,242). */
export const DEFAULT_BAR_DONE = "#6BBDB3";
export const DEFAULT_BAR_TODO = "#FD77F2";
/** 0.2.3: board font size in px (12–24), default 14. */
export const DEFAULT_FONT_SIZE = 14;

export function getFontSize(s: BoardSettings): number {
  const n = (s as { fontSize?: unknown }).fontSize;
  return typeof n === "number" && Number.isFinite(n) ? Math.max(12, Math.min(24, Math.round(n))) : DEFAULT_FONT_SIZE;
}

export interface BoardSettings {
  projects: ProjectItem[];
  /** Preview-only task priority: project id -> ordered source line numbers. Never written to notes. */
  taskOrder?: Record<string, number[]>;
  /** "include" (default): show empty items and let them be edited. "exclude": skip them. */
  emptyTaskMode?: EmptyTaskMode;
  /** Show unfinished tasks first, group finished ones last. Default false. */
  sortDoneLast?: boolean;
  /** 0.2.2: hide completed task rows everywhere; only pending tasks show. */
  hideCompleted?: boolean;
  /** 0.2.9: collapse FAB position relative to the board view container (px). */
  fabPos?: { left: number; top: number } | null;
  /** 0.0.9: expand a whole-note child into nested markdown-heading children. */
  expandHeadings?: boolean;
  /** 0.0.9: tasks repeated in the pinned summary. */
  pinned?: PinnedRef[];
  /** 0.1.0: project tree snapshot taken before heading expansion was enabled. */
  headingBefore?: ProjectItem[] | null;
  /** 0.1.0: archived projects (right-click -> archive), hidden from the board. */
  archived?: ProjectItem[];
  /** 0.1.0: deleted projects kept for a while so a rename can be repaired. */
  deleted?: TrashedProject[];
  /** 0.1.0: days to keep deleted projects. 0 = forever. Default 30. */
  deletedRetentionDays?: number;
  /** 0.1.0: plain note name shown in the settings field (no [[ ]] / .md). */
  syncNote?: string;
  /** 0.1.1: exact vault-relative path of the picked note; disambiguates same-name notes. */
  syncNotePath?: string;
  /** 0.1.0: last successful mirror write (epoch ms). */
  syncAt?: number;
  /** 0.1.5: automatic mirror backup on/off. Default true (keeps legacy behaviour). */
  syncEnabled?: boolean;
  /** 0.1.5: backup interval in minutes (user typed). Default 30; clamped to >= 1. */
  syncMinutes?: number;
  /** 0.1.6: opening one project's tasks closes every other open panel. Default false. */
  exclusiveExpand?: boolean;
  /** 0.1.8: ON hides the parent's merged task pane (only sub-projects show). Default false. */
  noAggregateChildren?: boolean;
  /**
   * 0.2.1: when a project's linked-note wikilink is removed in the edit
   * dialog, derived auto children of that note are deleted as well. Default false.
   */
  deleteChildrenOnLinkRemove?: boolean;
  /**
   * 0.2.1: once an auto heading child (or its subtree) is deleted by hand it
   * is remembered per top project and not re-derived on refresh. Toggle OFF
   * to let a refresh / reload bring remembered items back.
   */
  hideDeleted?: boolean;
  /**
   * 0.2.1: manually deleted derived-heading chains, keyed by the derivation
   * root's project id. Each value is a list of link chains joined by "|"
   * (e.g. "[[n#二级]]|[[n#四级]]"). Per-parent memory: deleting under one
   * project never hides the same heading under another project.
   */
  deletedAuto?: Record<string, string[]>;
  /** 0.2.1: virtual 关联 rows anchored under projects / tasks. */
  refLinks?: RefLink[];
  /** 0.1.4: progress-bar colours from the settings colour pickers. */
  barColorDone?: string;
  barColorTodo?: string;
  /** 0.2.3: board font size in px (12–24). */
  fontSize?: number;
  /** 0.2.4: clicking a source-note task line reveals the matching board task. */
  linkNoteTask?: boolean;
  /** 0.3.7: the user folded the note-hint once → collapsed by default afterwards. */
  noteHintRead?: boolean;
  /** 0.3.8: desktop Ctrl+hover on a task opens a quick note popover. */
  noteHoverPreview?: boolean;
  /** 0.3.8: toolbar buttons render icons only (no text labels). */
  toolbarIconOnly?: boolean;
}

/** A deleted project kept in the trash with the time of deletion. */
export interface TrashedProject {
  item: ProjectItem;
  at: number;
}

/**
 * Show a note reference as a plain note name: no [[ ]], no .md, no path,
 * no heading / block / alias. Used by the sync-note field and data.json.
 */
export function normalizeNoteName(raw: unknown): string {
  let s = String(raw == null ? "" : raw).trim();
  const wiki = /^\[\[([^\]]*)\]\]$/.exec(s);
  if (wiki) s = wiki[1];
  const pipe = s.indexOf("|");
  if (pipe >= 0) s = s.slice(0, pipe);
  const hash = s.indexOf("#");
  if (hash >= 0) s = s.slice(0, hash);
  s = s.replace(/\.md$/i, "").trim();
  return s.split("/").pop() || s;
}

export function makeSettings(): BoardSettings {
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
    toolbarIconOnly: false,
  };
}

export function getLinkNoteTask(s: BoardSettings): boolean {
  return s.linkNoteTask === true;
}

/** 0.3.8: desktop Ctrl+hover note quick preview (mobile keeps ☰ button). */
export function getNoteHoverPreview(s: BoardSettings): boolean {
  return s.noteHoverPreview === true;
}

/** 0.3.8: toolbar shows icons only, saving space on narrow screens. */
export function getToolbarIconOnly(s: BoardSettings): boolean {
  return s.toolbarIconOnly === true;
}

/** 0.3.7: note-hint collapsed by default once the user folded it once. */
export function getNoteHintRead(s: BoardSettings): boolean {
  return s.noteHintRead === true;
}

/** Parse #rgb / #rrggbb / rgb(r,g,b) into clamped 0-255 channels. */
export function parseBarRgb(raw: unknown): [number, number, number] | null {
  const s = String(raw == null ? "" : raw).trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(s);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = h.split("").map((c) => c + c).join("");
    if (h.length >= 6) {
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})/i.exec(s);
  if (rgb) {
    const v = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
    if (v.every((n) => n >= 0 && n <= 255)) return v as [number, number, number];
  }
  return null;
}

/** Normalise any picker value to an uppercase #RRGGBB string. */
export function normalizeBarColor(raw: unknown, fallback: string): string {
  const v = parseBarRgb(raw);
  return v ? "#" + v.map((n) => n.toString(16).padStart(2, "0")).join("").toUpperCase() : fallback;
}

export function getBarColorDone(s: BoardSettings): string {
  return normalizeBarColor(s.barColorDone, DEFAULT_BAR_DONE);
}

export function getBarColorTodo(s: BoardSettings): string {
  return normalizeBarColor(s.barColorTodo, DEFAULT_BAR_TODO);
}

/** CMK tonal hatch: 58% base + 42% white (light), 80% base + 20% black (dark). */
export function barTones(hex: string): { base: string; light: string; dark: string } {
  const rgb = parseBarRgb(hex) || parseBarRgb(DEFAULT_BAR_DONE) || [107, 189, 179];
  const toHex = (v: number[]): string => "#" + v.map((n) =>
    Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0")).join("").toUpperCase();
  return {
    base: toHex(rgb),
    light: toHex(rgb.map((c) => c * 0.58 + 255 * 0.42)),
    dark: toHex(rgb.map((c) => c * 0.8)),
  };
}

export function getEmptyTaskMode(s: BoardSettings): EmptyTaskMode {
  return s.emptyTaskMode === "exclude" ? "exclude" : "include";
}

export function getSortDoneLast(s: BoardSettings): boolean {
  return s.sortDoneLast === true;
}

/** 0.2.2: only pending (unchecked) tasks are drawn; done rows are hidden. */
export function getHideCompleted(s: BoardSettings): boolean {
  return s.hideCompleted === true;
}

/** 0.2.9: remembered collapse-FAB position, or null when docked (bottom-right). */
export function getFabPos(s: BoardSettings): { left: number; top: number } | null {
  const p = s.fabPos;
  return p && Number.isFinite(p.left) && Number.isFinite(p.top) ? { left: p.left, top: p.top } : null;
}

/** 0.2.9: store the FAB position after a drag (rounded, finite-checked). */
export function setFabPos(s: BoardSettings, left: number, top: number): void {
  if (Number.isFinite(left) && Number.isFinite(top)) s.fabPos = { left: Math.round(left), top: Math.round(top) };
}

export function getExpandHeadings(s: BoardSettings): boolean {
  return s.expandHeadings === true;
}

export function getPinned(s: BoardSettings): PinnedRef[] {
  return Array.isArray(s.pinned) ? s.pinned : [];
}

/** 0.1.6: one-panel-at-a-time expansion. */
export function getExclusiveExpand(s: BoardSettings): boolean {
  return s.exclusiveExpand === true;
}

/** 0.1.8: hide the parent's merged pane so only sub-projects show. */
export function getNoAggregateChildren(s: BoardSettings): boolean {
  return s.noAggregateChildren === true;
}

/** 0.2.1: removing a project's note link also deletes its derived children. */
export function getDeleteChildrenOnLinkRemove(s: BoardSettings): boolean {
  return s.deleteChildrenOnLinkRemove === true;
}

/** 0.2.1: apply the manual-deletion memory when deriving / displaying. */
export function getHideDeleted(s: BoardSettings): boolean {
  return s.hideDeleted !== false; // default ON
}

/** Strip a wikilink to its bare note path (no #heading / ^block / |alias). */
export function noteTargetOf(link: string): string {
  const m = /\[\[([^\]]+)\]\]/.exec(String(link || ""));
  const inner = m ? m[1] : String(link || "");
  const noAlias = inner.split("|")[0];
  const noSub = noAlias.split("#")[0].trim();
  return stripMd(noSub);
}

/** Note targets referenced by a (possibly multi-link) link string. */
export function noteTargetsOf(link: string): Set<string> {
  const out = new Set<string>();
  const re = /\[\[([^\]]+)\]\]/g;
  let m: RegExpExecArray | null;
  const s = String(link || "");
  while ((m = re.exec(s)) !== null) {
    const t = noteTargetOf("[[" + m[1] + "]]");
    if (t) out.add(t);
  }
  return out;
}

function deletedAutoMap(s: BoardSettings): Record<string, string[]> {
  if (!s.deletedAuto || typeof s.deletedAuto !== "object") s.deletedAuto = {};
  return s.deletedAuto;
}

/** 0.2.1: remember a deleted derived chain under its derivation root. */
export function rememberAutoDeletion(s: BoardSettings, rootId: string, chain: string[]): boolean {
  if (!rootId || !chain.length) return false;
  const key = chain.join("|");
  const map = deletedAutoMap(s);
  const list = map[rootId] || (map[rootId] = []);
  if (list.indexOf(key) >= 0) return false;
  list.push(key);
  return true;
}

/** 0.2.1: a manual re-add clears the matching remembered chain. */
export function forgetAutoDeletion(s: BoardSettings, rootId: string, chain: string[]): boolean {
  if (!rootId || !chain.length) return false;
  const key = chain.join("|");
  const map = deletedAutoMap(s);
  const list = map[rootId];
  if (!list) return false;
  const at = list.indexOf(key);
  if (at < 0) return false;
  list.splice(at, 1);
  if (!list.length) delete map[rootId];
  return true;
}

/** True when `chain` (root-internal link path) is remembered as deleted. */
export function isAutoDeleted(s: BoardSettings, rootId: string, chain: string[]): boolean {
  const list = s.deletedAuto && s.deletedAuto[rootId];
  if (!list || !list.length) return false;
  return list.indexOf(chain.join("|")) >= 0;
}

/** Chains remembered under a derivation root (for the merge/rederive pass). */
export function autoDeletedChains(s: BoardSettings, rootId: string): string[] {
  const list = s.deletedAuto && s.deletedAuto[rootId];
  return Array.isArray(list) ? list.slice() : [];
}

// ------------------------------------------------------------------ //
// 0.2.1 — virtual 关联 rows (attached links, jump-only)
// ------------------------------------------------------------------ //

export function getRefLinks(s: BoardSettings): RefLink[] {
  return Array.isArray(s.refLinks) ? s.refLinks : [];
}

/** Attach a link row under a project ("<id>") or a task ("<id>:<line>"). */
export function addRefLink(s: BoardSettings, anchor: string, link: string, text: string): RefLink | null {
  if (!anchor || !String(link || "").trim()) return null;
  if (!s.refLinks) s.refLinks = [];
  const ref: RefLink = { id: makeId(), anchor, link: String(link).trim(), text: String(text || "") };
  s.refLinks.push(ref);
  return ref;
}

export function removeRefLink(s: BoardSettings, id: string): boolean {
  if (!s.refLinks) return false;
  const before = s.refLinks.length;
  s.refLinks = s.refLinks.filter((r) => r.id !== id);
  return s.refLinks.length !== before;
}

/** Drop refLinks whose anchor project no longer exists (kept data clean). */
export function pruneRefLinks(s: BoardSettings, alive: (projectId: string) => boolean): number {
  if (!s.refLinks) return 0;
  const keep = s.refLinks.filter((r) => {
    const pid = String(r.anchor || "").split(":")[0];
    return alive(pid);
  });
  const dropped = s.refLinks.length - keep.length;
  s.refLinks = keep;
  return dropped;
}

let counter = 0;
export function makeId(): string {
  counter += 1;
  return "p" + Date.now().toString(36) + counter.toString(36);
}

export function newProject(name: string, link: string, auto = false): ProjectItem {
  return {
    id: makeId(),
    name: String(name || "").trim(),
    link: String(link || "").trim(),
    children: [],
    collapsed: false,
    auto,
  };
}

/** What the table shows in the name column. */
export function displayName(item: ProjectItem): string {
  if (item.name && item.name.trim()) return item.name.trim();
  let s = String(item.link || "").trim();
  if (s.startsWith("[[")) s = s.slice(2);
  if (s.endsWith("]]")) s = s.slice(0, -2);
  const pipe = s.indexOf("|");
  if (pipe >= 0) s = s.slice(pipe + 1);
  const hash = s.indexOf("#");
  if (hash >= 0) s = s.slice(hash + 1);
  if (s.startsWith("^")) s = s.slice(1);
  return (s || "未命名").trim();
}

export interface Located {
  arr: ProjectItem[];
  idx: number;
  item: ProjectItem;
  parent: ProjectItem | null;
}

export function locate(list: ProjectItem[], id: string, parent: ProjectItem | null = null): Located | null {
  for (let i = 0; i < list.length; i += 1) {
    const it = list[i];
    if (it.id === id) return { arr: list, idx: i, item: it, parent };
    const deep = locate(it.children, id, it);
    if (deep) return deep;
  }
  return null;
}

export function addProject(
  settings: BoardSettings,
  data: { name: string; link: string },
  parentId?: string | null
): ProjectItem {
  const item = newProject(data.name, data.link);
  const parent = parentId ? locate(settings.projects, parentId) : null;
  (parent ? parent.item.children : settings.projects).push(item);
  if (parent) parent.item.collapsed = false;
  return item;
}

export function updateProject(
  settings: BoardSettings,
  id: string,
  data: { name: string; link: string }
): boolean {
  const hit = locate(settings.projects, id);
  if (!hit) return false;
  hit.item.name = String(data.name || "").trim();
  hit.item.link = String(data.link || "").trim();
  return true;
}

export function removeProject(settings: BoardSettings, id: string): boolean {
  const hit = locate(settings.projects, id);
  if (!hit) return false;
  hit.arr.splice(hit.idx, 1);
  // Pinned refs pointing at a deleted project become stale: drop them.
  if (settings.pinned) settings.pinned = settings.pinned.filter((p) => p.projectId !== id);
  return true;
}

/** Drag & drop: move `fromId` to the position of `toId` (same level only). */
export function reorder(settings: BoardSettings, fromId: string, toId: string): boolean {
  if (fromId === toId) return false;
  const from = locate(settings.projects, fromId);
  const to = locate(settings.projects, toId);
  if (!from || !to || from.arr !== to.arr || from.parent !== to.parent) return false;
  const moved = from.arr.splice(from.idx, 1)[0];
  const at = to.arr.indexOf(to.item);
  to.arr.splice(at < 0 ? to.arr.length : at, 0, moved);
  return true;
}

/** Move one slot inside its own level (used by the settings page arrows). */
export function shiftProject(settings: BoardSettings, id: string, delta: number): boolean {
  const hit = locate(settings.projects, id);
  if (!hit) return false;
  const to = hit.idx + (delta < 0 ? -1 : 1);
  if (to < 0 || to >= hit.arr.length) return false;
  const [item] = hit.arr.splice(hit.idx, 1);
  hit.arr.splice(to, 0, item);
  return true;
}

export function toggleCollapsed(settings: BoardSettings, id: string): boolean {
  const hit = locate(settings.projects, id);
  if (!hit) return false;
  hit.item.collapsed = !hit.item.collapsed;
  return true;
}

export function countAll(settings: BoardSettings): number {
  let n = 0;
  const walk = (list: ProjectItem[]): void => {
    for (const it of list) {
      n += 1;
      walk(it.children);
    }
  };
  walk(settings.projects);
  return n;
}

/** Normalize data loaded from disk (old / malformed data must never crash onload). */
export function normalizeSettings(raw: unknown): BoardSettings {
  const out = makeSettings();
  if (!raw || typeof raw !== "object") return out;
  // Snapshots / trash keep their original ids so pins and links stay valid.
  const src = raw as { projects?: unknown };
  if (!Array.isArray(src.projects)) return out;
  const clean = (list: unknown[], seen: Set<string>): ProjectItem[] => {
    const arr: ProjectItem[] = [];
    for (const v of list) {
      if (!v || typeof v !== "object") continue;
      const o = v as Partial<ProjectItem>;
      let id = typeof o.id === "string" && o.id ? o.id : makeId();
      if (seen.has(id)) id = makeId();
      seen.add(id);
      arr.push({
        id,
        name: typeof o.name === "string" ? o.name : "",
        link: typeof o.link === "string" ? o.link : "",
        children: Array.isArray(o.children) ? clean(o.children, seen) : [],
        collapsed: o.collapsed === true,
        auto: o.auto === true,
      });
    }
    return arr;
  };
  out.projects = clean(src.projects, new Set<string>());
  const rawMode = (raw as { emptyTaskMode?: unknown }).emptyTaskMode;
  out.emptyTaskMode = rawMode === "exclude" ? "exclude" : "include";
  const rawFont = (raw as { fontSize?: unknown }).fontSize;
  out.fontSize = typeof rawFont === "number" && Number.isFinite(rawFont)
    ? Math.max(12, Math.min(24, Math.round(rawFont))) : DEFAULT_FONT_SIZE;
  out.sortDoneLast = (raw as { sortDoneLast?: unknown }).sortDoneLast === true;
  // 0.2.2: plain boolean, default OFF.
  out.hideCompleted = (raw as { hideCompleted?: unknown }).hideCompleted === true;
  // 0.2.9: FAB position — kept only when both coordinates are finite numbers.
  const rawFab = (raw as { fabPos?: unknown }).fabPos;
  out.fabPos = rawFab && typeof rawFab === "object"
    && Number.isFinite((rawFab as { left?: unknown }).left as number)
    && Number.isFinite((rawFab as { top?: unknown }).top as number)
    ? { left: (rawFab as { left: number }).left, top: (rawFab as { top: number }).top }
    : null;
  out.expandHeadings = (raw as { expandHeadings?: unknown }).expandHeadings === true;
  const seenOther = new Set<string>();
  const rawBefore = (raw as { headingBefore?: unknown }).headingBefore;
  out.headingBefore = Array.isArray(rawBefore) ? clean(rawBefore, seenOther) : null;
  const rawArchived = (raw as { archived?: unknown }).archived;
  out.archived = Array.isArray(rawArchived) ? clean(rawArchived, seenOther) : [];
  const rawDeleted = (raw as { deleted?: unknown }).deleted;
  if (Array.isArray(rawDeleted)) {
    for (const v of rawDeleted) {
      if (!v || typeof v !== "object") continue;
      const o = v as Partial<TrashedProject>;
      if (!o.item || typeof o.item !== "object") continue;
      const one = clean([o.item], seenOther);
      if (!one.length) continue;
      out.deleted!.push({
        item: one[0],
        at: typeof o.at === "number" && Number.isFinite(o.at) ? o.at : Date.now(),
      });
    }
  }
  const days = (raw as { deletedRetentionDays?: unknown }).deletedRetentionDays;
  out.deletedRetentionDays = typeof days === "number" && Number.isFinite(days) && days >= 0
    ? Math.floor(days) : 30;
  const note = (raw as { syncNote?: unknown }).syncNote;
  out.syncNote = normalizeNoteName(note) || "Task List Projector设置同步";
  const notePath = (raw as { syncNotePath?: unknown }).syncNotePath;
  out.syncNotePath = typeof notePath === "string" && notePath.trim() ? notePath.trim() : "";
  const at = (raw as { syncAt?: unknown }).syncAt;
  out.syncAt = typeof at === "number" && Number.isFinite(at) ? at : 0;
  // 0.1.5: switch on by default so old data.json keeps its periodic backup;
  // an explicitly stored false turns it off.
  const en = (raw as { syncEnabled?: unknown }).syncEnabled;
  out.syncEnabled = typeof en === "boolean" ? en : true;
  const mins = (raw as { syncMinutes?: unknown }).syncMinutes;
  out.syncMinutes = typeof mins === "number" && Number.isFinite(mins) && mins >= 1
    ? Math.floor(mins) : 30;
  const exclusive = (raw as { exclusiveExpand?: unknown }).exclusiveExpand;
  out.exclusiveExpand = exclusive === true;
  // 0.1.8: semantics inverted — the old aggregateChildren flag is dropped;
  // the new noAggregateChildren flag starts off (merged pane still shows).
  const noAgg = (raw as { noAggregateChildren?: unknown }).noAggregateChildren;
  out.noAggregateChildren = noAgg === true;
  // 0.2.1: both flags are plain booleans; hideDeleted defaults ON.
  const delOnRemove = (raw as { deleteChildrenOnLinkRemove?: unknown }).deleteChildrenOnLinkRemove;
  out.deleteChildrenOnLinkRemove = delOnRemove === true;
  const hideDel = (raw as { hideDeleted?: unknown }).hideDeleted;
  out.hideDeleted = hideDel !== false;
  const rawDeletedAuto = (raw as { deletedAuto?: unknown }).deletedAuto;
  if (rawDeletedAuto && typeof rawDeletedAuto === "object") {
    for (const [key, value] of Object.entries(rawDeletedAuto as Record<string, unknown>)) {
      if (Array.isArray(value)) {
        out.deletedAuto![key] = value.filter((v) => typeof v === "string" && v.trim());
      }
    }
  }
  const rawRefLinks = (raw as { refLinks?: unknown }).refLinks;
  if (Array.isArray(rawRefLinks)) {
    for (const v of rawRefLinks) {
      if (!v || typeof v !== "object") continue;
      const o = v as Partial<RefLink>;
      if (!o.anchor || !o.link) continue;
      out.refLinks!.push({
        id: typeof o.id === "string" && o.id ? o.id : makeId(),
        anchor: String(o.anchor),
        link: String(o.link),
        text: typeof o.text === "string" ? o.text : "",
      });
    }
  }
  out.barColorDone = normalizeBarColor((raw as { barColorDone?: unknown }).barColorDone, DEFAULT_BAR_DONE);
  out.barColorTodo = normalizeBarColor((raw as { barColorTodo?: unknown }).barColorTodo, DEFAULT_BAR_TODO);
  const rawPinned = (raw as { pinned?: unknown }).pinned;
  if (Array.isArray(rawPinned)) {
    const seen = new Set<string>();
    for (const v of rawPinned) {
      if (!v || typeof v !== "object") continue;
      const o = v as Partial<PinnedRef>;
      const pid = typeof o.projectId === "string" ? o.projectId : "";
      const kind = o.kind === "project" ? "project" : "task";
      const rawLine = typeof o.line === "number" && Number.isFinite(o.line) ? Math.floor(o.line) : -1;
      const line = kind === "project" ? -1 : rawLine;
      if (!pid || (kind === "task" && line < 0)) continue;
      const id = typeof o.id === "string" && o.id && !seen.has(o.id) ? o.id : makeId();
      seen.add(id);
      const ref: PinnedRef = { id, projectId: pid, line, text: typeof o.text === "string" ? o.text : "" };
      if (kind === "project") ref.kind = kind;
      if (kind === "task") {
        const anchor = typeof (o as { anchor?: unknown }).anchor === "string" ? (o as { anchor: string }).anchor : "";
        if (anchor) ref.anchor = anchor;
      }
      out.pinned!.push(ref);
    }
  }
  const linkNote = (raw as { linkNoteTask?: unknown }).linkNoteTask;
  out.linkNoteTask = linkNote === true;
  out.noteHintRead = (raw as { noteHintRead?: unknown }).noteHintRead === true;
  out.noteHoverPreview = (raw as { noteHoverPreview?: unknown }).noteHoverPreview === true;
  out.toolbarIconOnly = (raw as { toolbarIconOnly?: unknown }).toolbarIconOnly === true;
  const rawOrders = (raw as { taskOrder?: unknown }).taskOrder;
  if (rawOrders && typeof rawOrders === "object") {
    for (const [key, value] of Object.entries(rawOrders as Record<string, unknown>)) {
      if (Array.isArray(value)) {
        out.taskOrder![key] = value.filter((v) => typeof v === "number" && Number.isFinite(v));
      }
    }
  }
  return out;
}

/** Preview-only task priority order for a project (line numbers). */
export function getTaskOrder(settings: BoardSettings, id: string): number[] {
  return (settings.taskOrder && settings.taskOrder[id]) || [];
}

/** Persist a preview-only task order; never touches the source note. */
export function setTaskOrder(settings: BoardSettings, id: string, lines: number[]): void {
  if (!settings.taskOrder) settings.taskOrder = {};
  settings.taskOrder[id] = lines.filter((v) => typeof v === "number" && Number.isFinite(v));
}

// ------------------------------------------------------------------ //
// pinned summary (v0.0.9)
// ------------------------------------------------------------------ //

export function pinTask(settings: BoardSettings, projectId: string, line: number, text: string): boolean {
  if (!settings.pinned) settings.pinned = [];
  if (settings.pinned.some((p) => p.projectId === projectId && p.line === line)) return false;
  settings.pinned.push({ id: makeId(), projectId, line, text: String(text || ""), anchor: String(text || "") });
  return true;
}

export function unpinTask(settings: BoardSettings, projectId: string, line: number): boolean {
  if (!settings.pinned) return false;
  const before = settings.pinned.length;
  settings.pinned = settings.pinned.filter((p) => !(p.projectId === projectId && p.line === line));
  return settings.pinned.length !== before;
}

export function isPinned(settings: BoardSettings, projectId: string, line: number): boolean {
  return getPinned(settings).some((p) => p.kind !== "project" && p.projectId === projectId && p.line === line);
}

/** 0.1.6: pin a whole project / subproject into the summary list. */
export function pinProject(settings: BoardSettings, projectId: string, text: string): boolean {
  if (!projectId) return false;
  if (!settings.pinned) settings.pinned = [];
  if (settings.pinned.some((p) => p.kind === "project" && p.projectId === projectId)) return false;
  settings.pinned.push({ id: makeId(), projectId, line: -1, text: String(text || ""), kind: "project" });
  return true;
}

export function unpinProject(settings: BoardSettings, projectId: string): boolean {
  if (!settings.pinned) return false;
  const before = settings.pinned.length;
  settings.pinned = settings.pinned.filter((p) => !(p.kind === "project" && p.projectId === projectId));
  return settings.pinned.length !== before;
}

/**
 * 0.2.3: a pin stores the original task text as `anchor`. When the source
 * note gains/loses lines the stored line goes stale; re-locate by exact text
 * (then trimmed text) within the same project and write the new line back.
 * `exists(line)` asks the caller whether the stored line still holds a task.
 */
export function relocatePinned(
  settings: BoardSettings,
  exists: (projectId: string, line: number) => boolean,
  taskLines: (projectId: string) => Array<{ line: number; text: string }>
): number {
  let fixed = 0;
  for (const p of getPinned(settings)) {
    if (p.kind === "project" || !p.anchor) continue;
    if (exists(p.projectId, p.line)) continue;
    const candidates = taskLines(p.projectId);
    const want = p.anchor.trim();
    const hit = candidates.find((c) => c.text.trim() === want)
      || candidates.find((c) => c.text.trim() === want.replace(/^[-*+]\s+\[[ xX\/?>!-]\]\s*/, "").trim());
    if (!hit) continue;
    p.line = hit.line;
    p.text = hit.text;
    fixed += 1;
  }
  return fixed;
}

/** 0.1.9: remove a pinned entry by stable id (works for stale refs too). */
export function unpinById(settings: BoardSettings, id: string): boolean {
  if (!settings.pinned) return false;
  const before = settings.pinned.length;
  settings.pinned = settings.pinned.filter((p) => p.id !== id);
  return settings.pinned.length !== before;
}

export function isProjectPinned(settings: BoardSettings, projectId: string): boolean {
  return getPinned(settings).some((p) => p.kind === "project" && p.projectId === projectId);
}

/** Reorder pinned summary entries by their stable id (display priority only). */
export function reorderPinned(settings: BoardSettings, fromId: string, toId: string): boolean {
  if (!fromId || fromId === toId) return false;
  const list = getPinned(settings);
  const from = list.findIndex((p) => p.id === fromId);
  const to = list.findIndex((p) => p.id === toId);
  if (from < 0 || to < 0) return false;
  const [moved] = list.splice(from, 1);
  list.splice(to, 0, moved);
  settings.pinned = list;
  return true;
}

/** Replace only auto-generated heading children, keeping manual children. */
export function setAutoChildren(item: ProjectItem, children: ProjectItem[]): void {
  const manual = item.children.filter((c) => !c.auto);
  item.children = children.concat(manual);
  item.collapsed = false;
}

// ------------------------------------------------------------------ //
// 0.1.0 — heading snapshot / archive / trash / rename repair
// ------------------------------------------------------------------ //

function cloneTree(list: ProjectItem[]): ProjectItem[] {
  return JSON.parse(JSON.stringify(list || [])) as ProjectItem[];
}

function containsId(item: ProjectItem, id: string): boolean {
  if (item.id === id) return true;
  return (item.children || []).some((c) => containsId(c, id));
}

function dropPinsFor(settings: BoardSettings, item: ProjectItem): void {
  if (!settings.pinned) return;
  settings.pinned = settings.pinned.filter((p) => !containsId(item, p.projectId));
}

/** Save the pre-expansion tree once, so turning the switch off restores it. */
export function snapshotBeforeHeadings(settings: BoardSettings): boolean {
  if (settings.headingBefore && settings.headingBefore.length) return false;
  settings.headingBefore = cloneTree(settings.projects);
  return true;
}

/** Restore the saved tree. Returns false when no snapshot exists. */
export function restoreBeforeHeadings(settings: BoardSettings): boolean {
  if (!settings.headingBefore) return false;
  settings.projects = cloneTree(settings.headingBefore);
  settings.headingBefore = null;
  return true;
}

/** Fallback: keep only the top level of auto-generated heading/task children. */
export function collapseAutoChildren(settings: BoardSettings): number {
  let n = 0;
  const walk = (list: ProjectItem[]): void => {
    for (const it of list) {
      if (it.children.length) {
        const kept = it.children.filter((c) => !c.auto);
        if (kept.length !== it.children.length) n += 1;
        it.children = kept;
      }
      walk(it.children);
    }
  };
  walk(settings.projects);
  return n;
}

export function getArchived(settings: BoardSettings): ProjectItem[] {
  return Array.isArray(settings.archived) ? settings.archived : [];
}

export function getDeleted(settings: BoardSettings): TrashedProject[] {
  return Array.isArray(settings.deleted) ? settings.deleted : [];
}

/** Right-click -> archive: hide from the board but keep for later restore. */
export function archiveProject(settings: BoardSettings, id: string): boolean {
  const hit = locate(settings.projects, id);
  if (!hit) return false;
  const [item] = hit.arr.splice(hit.idx, 1);
  if (!settings.archived) settings.archived = [];
  settings.archived.push(item);
  dropPinsFor(settings, item);
  return true;
}

export function restoreArchived(settings: BoardSettings, id: string): boolean {
  const list = getArchived(settings);
  const idx = list.findIndex((it) => it.id === id || containsId(it, id));
  if (idx < 0) return false;
  const [item] = list.splice(idx, 1);
  settings.projects.push(item);
  return true;
}

/** Delete button: move into a timestamped trash instead of dropping data. */
export function trashProject(settings: BoardSettings, id: string, now = Date.now()): boolean {
  const hit = locate(settings.projects, id);
  if (!hit) return false;
  const [item] = hit.arr.splice(hit.idx, 1);
  if (!settings.deleted) settings.deleted = [];
  settings.deleted.push({ item, at: now });
  dropPinsFor(settings, item);
  return true;
}

/** Drop trashed projects older than the retention window (0 = keep forever). */
export function pruneDeleted(settings: BoardSettings, now = Date.now()): number {
  const list = getDeleted(settings);
  const days = typeof settings.deletedRetentionDays === "number" ? settings.deletedRetentionDays : 30;
  if (days <= 0) return 0;
  const cutoff = now - days * 86_400_000;
  const keep = list.filter((d) => d.at >= cutoff);
  const dropped = list.length - keep.length;
  settings.deleted = keep;
  return dropped;
}

export function restoreDeleted(settings: BoardSettings, id: string): boolean {
  const list = getDeleted(settings);
  const idx = list.findIndex((d) => d.item.id === id || containsId(d.item, id));
  if (idx < 0) return false;
  const [entry] = list.splice(idx, 1);
  settings.projects.push(entry.item);
  return true;
}

/** Every project tree that can hold a wikilink (board, snapshot, archive, trash). */
/**
 * 0.1.5: a top-level project's linked notes become sibling auto children,
 * while the parent KEEPS its own link so the row still shows aggregate
 * progress (collectStats de-duplicates identical note+line tasks).
 * Idempotent: an auto child with the same link is never added twice.
 */
export function migrateNoteChildren(settings: BoardSettings): number {
  const re = /\[\[([^\]]+)\]\]/g;
  let changed = 0;
  for (const top of settings.projects) {
    const links: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(String(top.link || ""))) !== null) {
      const inner = m[1].split("|")[0].trim();
      if (inner) links.push("[[" + inner + "]]");
    }
    if (!links.length) continue;
    for (const link of links) {
      // Treat an existing auto child pointing at the SAME note (path/name before
      // #heading) as coverage: heading-expanded trees already represent the
      // note, and adding a whole-note twin would duplicate every row.
      const target = link.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].split("#")[0].trim().replace(/\.md$/i, "");
      const exists = (top.children || []).some((c) => {
        if (!c.auto || !c.link) return false;
        const t = c.link.replace(/^\[\[/, "").replace(/\]\]$/, "").split("|")[0].split("#")[0].trim().replace(/\.md$/i, "");
        return t === target;
      });
      if (exists) continue;
      top.children.push(newProject("", link, true));
      changed += 1;
    }
  }
  return changed;
}

/** Strip a wikilink to its path part, for rename repair. */
function linkPath(link: string): string {
  const m = /^\[\[([^\]]+)\]\]$/.exec(String(link || "").trim());
  if (!m) return "";
  const inner = m[1].split("|")[0].split("#")[0].trim();
  return stripMd(inner);
}

/**
 * 0.1.5: repair links by full path first, then bare basename. Returns the
 * number of wikilinks changed. All trees (projects, pre-heading snapshot,
 * archived and trashed) are covered.
 */
export function renameLinkedNotesIn(settings: BoardSettings, oldPath: string, newPath: string): number {
  const oldFull = stripMd(oldPath);
  const newFull = stripMd(newPath);
  const oldBase = oldFull.split("/").pop() || oldFull;
  const newBase = newFull.split("/").pop() || newFull;
  if (!oldFull || !newFull || oldFull === newFull) return 0;
  let changed = 0;
  const rewrite = (link: string): string => {
    const m = /^\[\[([^\]]+)\]\]$/.exec(String(link || "").trim());
    if (!m) return link;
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
  const walk = (list: ProjectItem[]): void => {
    for (const it of list) {
      if (it.link) it.link = rewrite(it.link);
      walk(it.children || []);
    }
  };
  for (const tree of allProjectTrees(settings)) walk(tree);
  // Pinned refs carry no wikilink, but keep their fallback text in sync.
  return changed;
}

export function allProjectTrees(settings: BoardSettings): ProjectItem[][] {
  const out: ProjectItem[][] = [settings.projects];
  if (settings.headingBefore) out.push(settings.headingBefore);
  if (settings.archived) out.push(settings.archived);
  for (const d of getDeleted(settings)) out.push([d.item]);
  return out;
}

function stripMd(p: string): string {
  return String(p || "").replace(/\.md$/i, "");
}

/**
 * Repair wikilinks after Obsidian renames/moves a note. Keeps #heading / ^block
 * / |alias and the original path style (short name vs full path).
 */
export function renameLinkedNotes(settings: BoardSettings, oldPath: string, newPath: string): number {
  const oldFull = stripMd(oldPath);
  const newFull = stripMd(newPath);
  const oldBase = oldFull.split("/").pop() || oldFull;
  const newBase = newFull.split("/").pop() || newFull;
  if (!oldFull || !newFull || oldFull === newFull) return 0;
  let changed = 0;
  const rewrite = (link: string): string => {
    const m = /^\[\[([^\]]+)\]\]$/.exec(String(link || "").trim());
    if (!m) return link;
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
  const walk = (list: ProjectItem[]): void => {
    for (const it of list) {
      if (it.link) it.link = rewrite(it.link);
      walk(it.children || []);
    }
  };
  for (const tree of allProjectTrees(settings)) walk(tree);
  return changed;
}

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
  /** Original project id (where the task really lives). */
  projectId: string;
  /** 0-based line in the source note. */
  line: number;
  /** Fallback text if the line moved. */
  text: string;
}

export interface BoardSettings {
  projects: ProjectItem[];
  /** Preview-only task priority: project id -> ordered source line numbers. Never written to notes. */
  taskOrder?: Record<string, number[]>;
  /** "include" (default): show empty items and let them be edited. "exclude": skip them. */
  emptyTaskMode?: EmptyTaskMode;
  /** Show unfinished tasks first, group finished ones last. Default false. */
  sortDoneLast?: boolean;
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
    expandHeadings: false,
    pinned: [],
    headingBefore: null,
    archived: [],
    deleted: [],
    deletedRetentionDays: 30,
    syncNote: "Task List Projector设置同步",
    syncNotePath: "",
    syncAt: 0,
  };
}

export function getEmptyTaskMode(s: BoardSettings): EmptyTaskMode {
  return s.emptyTaskMode === "exclude" ? "exclude" : "include";
}

export function getSortDoneLast(s: BoardSettings): boolean {
  return s.sortDoneLast === true;
}

export function getExpandHeadings(s: BoardSettings): boolean {
  return s.expandHeadings === true;
}

export function getPinned(s: BoardSettings): PinnedRef[] {
  return Array.isArray(s.pinned) ? s.pinned : [];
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
  out.sortDoneLast = (raw as { sortDoneLast?: unknown }).sortDoneLast === true;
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
  const rawPinned = (raw as { pinned?: unknown }).pinned;
  if (Array.isArray(rawPinned)) {
    const seen = new Set<string>();
    for (const v of rawPinned) {
      if (!v || typeof v !== "object") continue;
      const o = v as Partial<PinnedRef>;
      const pid = typeof o.projectId === "string" ? o.projectId : "";
      const line = typeof o.line === "number" && Number.isFinite(o.line) ? Math.max(0, Math.floor(o.line)) : -1;
      if (!pid || line < 0) continue;
      const id = typeof o.id === "string" && o.id && !seen.has(o.id) ? o.id : makeId();
      seen.add(id);
      out.pinned!.push({ id, projectId: pid, line, text: typeof o.text === "string" ? o.text : "" });
    }
  }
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
  settings.pinned.push({ id: makeId(), projectId, line, text: String(text || "") });
  return true;
}

export function unpinTask(settings: BoardSettings, projectId: string, line: number): boolean {
  if (!settings.pinned) return false;
  const before = settings.pinned.length;
  settings.pinned = settings.pinned.filter((p) => !(p.projectId === projectId && p.line === line));
  return settings.pinned.length !== before;
}

export function isPinned(settings: BoardSettings, projectId: string, line: number): boolean {
  return getPinned(settings).some((p) => p.projectId === projectId && p.line === line);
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

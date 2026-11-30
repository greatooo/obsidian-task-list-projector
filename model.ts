/**
 * TaskList 0.0.2 — project tree model (pure logic, no Obsidian dependency).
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
  /** Project-level custom-column notes: column key -> value (stored in data.json). */
  notes?: Record<string, string>;
}

/** How custom columns are surfaced in the board. */
export type ColumnDisplayMode = "hover" | "inline";

/** A user-defined column whose value is read from a gogoga note `key：value`. */
export interface CustomColumn {
  id: string;
  /** Exact note key, e.g. "负责人". */
  key: string;
  /** Header label; defaults to key. */
  label: string;
  /** Whether this column participates in display (hover detail / inline table). */
  visible?: boolean;
  /** Historical keys for lazy migration after a rename (most recent first). */
  previousKeys?: string[];
}

/** Checklist items whose text is empty (e.g. `- [ ] ` with nothing after it). */
export type EmptyTaskMode = "include" | "exclude";

export interface BoardSettings {
  projects: ProjectItem[];
  /** Preview-only task priority: project id -> ordered source line numbers. Never written to notes. */
  taskOrder?: Record<string, number[]>;
  /** "include" (default): show empty items and let them be edited. "exclude": skip them. */
  emptyTaskMode?: EmptyTaskMode;
  /** Show unfinished tasks first, group finished ones last. Default false. */
  sortDoneLast?: boolean;
  /** User-defined columns read from gogoga notes. */
  columns?: CustomColumn[];
  /** "hover" (Ctrl+hover / long-press detail) or "inline" (extra table columns). */
  columnDisplayMode?: ColumnDisplayMode;
}

export function makeSettings(): BoardSettings {
  return {
    projects: [],
    taskOrder: {},
    emptyTaskMode: "include",
    sortDoneLast: false,
    columns: [],
    columnDisplayMode: "inline",
  };
}

export function getColumnDisplayMode(s: BoardSettings): ColumnDisplayMode {
  return s.columnDisplayMode === "hover" ? "hover" : "inline";
}

export function getColumns(s: BoardSettings): CustomColumn[] {
  return Array.isArray(s.columns) ? s.columns : [];
}

/** Columns that actually participate in display (visible !== false). */
export function getVisibleColumns(s: BoardSettings): CustomColumn[] {
  return getColumns(s).filter((c) => c.visible !== false);
}

export function getEmptyTaskMode(s: BoardSettings): EmptyTaskMode {
  return s.emptyTaskMode === "exclude" ? "exclude" : "include";
}

export function getSortDoneLast(s: BoardSettings): boolean {
  return s.sortDoneLast === true;
}

let counter = 0;
export function makeId(): string {
  counter += 1;
  return "p" + Date.now().toString(36) + counter.toString(36);
}

export function newProject(name: string, link: string): ProjectItem {
  return { id: makeId(), name: String(name || "").trim(), link: String(link || "").trim(), children: [], collapsed: false };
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
      const notes: Record<string, string> = {};
      if (o.notes && typeof o.notes === "object") {
        for (const [k, v] of Object.entries(o.notes as Record<string, unknown>)) {
          if (typeof k === "string" && k && typeof v === "string") notes[k] = v;
        }
      }
      arr.push({
        id,
        name: typeof o.name === "string" ? o.name : "",
        link: typeof o.link === "string" ? o.link : "",
        children: Array.isArray(o.children) ? clean(o.children, seen) : [],
        collapsed: o.collapsed === true,
        notes,
      });
    }
    return arr;
  };
  out.projects = clean(src.projects, new Set<string>());
  const rawMode = (raw as { emptyTaskMode?: unknown }).emptyTaskMode;
  out.emptyTaskMode = rawMode === "exclude" ? "exclude" : "include";
  out.sortDoneLast = (raw as { sortDoneLast?: unknown }).sortDoneLast === true;
  out.columnDisplayMode = (raw as { columnDisplayMode?: unknown }).columnDisplayMode === "hover"
    ? "hover"
    : "inline";
  const rawCols = (raw as { columns?: unknown }).columns;
  if (Array.isArray(rawCols)) {
    const seenIds = new Set<string>();
    for (const v of rawCols) {
      if (!v || typeof v !== "object") continue;
      const o = v as Partial<CustomColumn>;
      let id = typeof o.id === "string" && o.id ? o.id : makeId();
      if (seenIds.has(id)) id = makeId();
      seenIds.add(id);
      const key = typeof o.key === "string" ? o.key.trim() : "";
      if (!key) continue;
      const prev = Array.isArray(o.previousKeys)
        ? (o.previousKeys as unknown[]).filter((k): k is string => typeof k === "string" && !!k)
        : [];
      out.columns!.push({
        id,
        key,
        label: typeof o.label === "string" && o.label ? o.label : key,
        visible: o.visible !== false,
        previousKeys: prev,
      });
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
// custom columns (v0.0.8)
// ------------------------------------------------------------------ //

export function addColumn(settings: BoardSettings, key: string, label?: string): CustomColumn | null {
  const k = String(key || "").trim();
  if (!k) return null;
  if (!settings.columns) settings.columns = [];
  if (settings.columns.some((c) => c.key === k)) return null;
  const col: CustomColumn = {
    id: makeId(),
    key: k,
    label: (label && String(label).trim()) || k,
    visible: true,
    previousKeys: [],
  };
  settings.columns.push(col);
  return col;
}

export function removeColumn(settings: BoardSettings, id: string): boolean {
  const cols = getColumns(settings);
  const idx = cols.findIndex((c) => c.id === id);
  if (idx < 0) return false;
  cols.splice(idx, 1);
  return true;
}

/**
 * Rename a column key. The old key is remembered in previousKeys so existing
 * notes keep displaying their value until the task is edited (lazy migration).
 */
export function renameColumn(settings: BoardSettings, id: string, newKey: string): string | null {
  const col = getColumns(settings).find((c) => c.id === id);
  const k = String(newKey || "").trim();
  if (!col || !k || col.key === k) return null;
  const old = col.key;
  if (!col.previousKeys) col.previousKeys = [];
  if (!col.previousKeys.includes(old)) col.previousKeys.unshift(old);
  col.key = k;
  if (!col.label || col.label === old) col.label = k;
  return old;
}

export function setColumnVisible(settings: BoardSettings, id: string, visible: boolean): boolean {
  const col = getColumns(settings).find((c) => c.id === id);
  if (!col) return false;
  col.visible = visible !== false;
  return true;
}

/** Drag & drop: move column `fromId` to the position of `toId`. */
export function reorderColumns(settings: BoardSettings, fromId: string, toId: string): boolean {
  if (fromId === toId) return false;
  const cols = getColumns(settings);
  const from = cols.findIndex((c) => c.id === fromId);
  const to = cols.findIndex((c) => c.id === toId);
  if (from < 0 || to < 0) return false;
  const [moved] = cols.splice(from, 1);
  cols.splice(to, 0, moved);
  return true;
}

/** Set / clear a project-level note value in data.json (no source-note write). */
export function setProjectNote(settings: BoardSettings, projectId: string, key: string, value: string): boolean {
  const hit = locate(settings.projects, projectId);
  if (!hit) return false;
  if (!hit.item.notes) hit.item.notes = {};
  const v = String(value ?? "").trim();
  if (v) hit.item.notes[key] = v;
  else delete hit.item.notes[key];
  return true;
}

/** Rename a note key in a project's own notes (data.json). */
export function renameProjectNoteKey(settings: BoardSettings, projectId: string, from: string, to: string): boolean {
  const hit = locate(settings.projects, projectId);
  if (!hit || !hit.item.notes || !from || !to || from === to) return false;
  if (!Object.prototype.hasOwnProperty.call(hit.item.notes, from)) return false;
  const v = hit.item.notes[from];
  delete hit.item.notes[from];
  hit.item.notes[to] = v;
  return true;
}

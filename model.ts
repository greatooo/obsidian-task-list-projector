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
}

export function makeSettings(): BoardSettings {
  return { projects: [], taskOrder: {}, emptyTaskMode: "include", sortDoneLast: false };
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
      arr.push({
        id,
        name: typeof o.name === "string" ? o.name : "",
        link: typeof o.link === "string" ? o.link : "",
        children: Array.isArray(o.children) ? clean(o.children, seen) : [],
        collapsed: o.collapsed === true,
      });
    }
    return arr;
  };
  out.projects = clean(src.projects, new Set<string>());
  const rawMode = (raw as { emptyTaskMode?: unknown }).emptyTaskMode;
  out.emptyTaskMode = rawMode === "exclude" ? "exclude" : "include";
  out.sortDoneLast = (raw as { sortDoneLast?: unknown }).sortDoneLast === true;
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

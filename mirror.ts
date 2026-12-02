/**
 * Task List Projector 0.1.0 — markdown mirror of data.json.
 * Pure serialisation / parsing, no Obsidian dependency (unit-testable).
 */

import {
  BoardSettings,
  ProjectItem,
  allProjectTrees,
  getArchived,
  getBarColorDone,
  getBarColorTodo,
  getDeleted,
  getPinned,
  normalizeBarColor,
} from "./model";

export const DEFAULT_SYNC_NOTE = "Task List Projector设置同步.md";
const ID_MARK = /<!--\s*tlp:id=([A-Za-z0-9_-]+)\s*-->/;
const WIKI = /\[\[([^\]]+)\]\]/;

export interface MirrorRow {
  id: string;
  link: string;
  indent: number;
  text: string;
  at: number;
}

export interface MirrorData {
  pinned: MirrorRow[];
  current: MirrorRow[];
  archived: MirrorRow[];
  deleted: MirrorRow[];
  headingBefore: MirrorRow[];
  retentionDays: number;
  colorDone?: string;
  colorTodo?: string;
  fontSize?: number;
}

function rows(list: ProjectItem[], depth: number, out: MirrorRow[]): void {
  for (const it of list) {
    out.push({
      id: it.id,
      link: it.link || "",
      indent: depth * 2,
      text: it.name || "",
      at: 0,
    });
    rows(it.children || [], depth + 1, out);
  }
}

function line(row: MirrorRow, prefix = ""): string {
  const body = row.link || (row.text ? "（手工行：" + row.text + "）" : "（手工行）");
  return "-".repeat(1) + " ".repeat(1 + row.indent) + body + " <!-- tlp:id=" + row.id + " -->" + prefix;
}

/**
 * Keep the target note's YAML frontmatter when rewriting the mirror body.
 * Without this, picking a note that already has properties silently
 * destroys them on the first mirror write.
 */
export function preserveFrontmatter(existing: string, body: string): string {
  const old = String(existing || "");
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(old);
  if (!m) return body;
  const nl = old.indexOf("\r\n") >= 0 ? "\r\n" : "\n";
  return m[0].replace(/\r?\n/g, nl) + body.replace(/\n/g, nl);
}

/** Render the whole settings mirror as readable Chinese markdown. */
export function serializeMirror(settings: BoardSettings): string {
  const cur: MirrorRow[] = [];
  rows(settings.projects, 0, cur);
  const arc: MirrorRow[] = [];
  rows(getArchived(settings), 0, arc);
  const before: MirrorRow[] = [];
  rows(settings.headingBefore || [], 0, before);
  const del: MirrorRow[] = getDeleted(settings).map((d) => {
    const o: MirrorRow[] = [];
    rows([d.item], 0, o);
    return { ...o[0], at: d.at };
  });
  const pinned: Array<MirrorRow & { pinId?: string; isProject?: boolean }> = getPinned(settings).map((p) => ({
    id: p.projectId,      // projectId for the human-readable "原项目" part
    pinId: p.id,          // 0.2.3: pin identity goes in tlp:id
    link: "",
    indent: 0,
    text: p.text || "",
    at: p.line,
    isProject: p.kind === "project",
  }));
  const days = typeof settings.deletedRetentionDays === "number" ? settings.deletedRetentionDays : 30;
  const out = [
    "# Task List Projector 设置同步",
    "",
    "> 本笔记由插件自动写入，仅作备份：手动改这里不会写回 data.json。笔记/子项目改名由插件监听 Obsidian rename 事件自动维护关联；`<!-- tlp:id=... -->` 是匹配用的身份标记，请勿删除。",
    "",
    "## 置顶项目",
  ];
  if (!pinned.length) out.push("（无）");
  for (const p of pinned) {
    // 0.2.3: give each pin a stable tlp:id so the mirror can restore it on
    // another device. p.id is the pin's own id; text carries the task anchor.
    out.push("- 原项目 `" + p.id + "` · " + (p.isProject ? "子项目" : "行 " + (p.at + 1)) + " · " + (p.text || "（任务文本缺失）")
      + " <!-- tlp:id=" + (p.pinId || p.id) + " -->");
  }
  out.push("", "## 当前项目");
  if (!cur.length) out.push("（无）");
  for (const r of cur) out.push(line(r));
  out.push("", "## 存档项目");
  if (!arc.length) out.push("（无）");
  for (const r of arc) out.push(line(r));
  out.push("", "## 已删除项目（保留 " + days + " 天，0 = 永久保留）");
  if (!del.length) out.push("（无）");
  for (const r of del) {
    out.push(line({ ...r, indent: 0 }, " · 删除于 " + new Date(r.at).toLocaleDateString("zh-CN")));
  }
  out.push("", "## 标题拆分前状态");
  if (!before.length) out.push("（无）");
  for (const r of before) out.push(line(r));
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

/** Parse the mirror note back into rows keyed by section. */
export function parseMirror(text: string): MirrorData {
  const out: MirrorData = {
    pinned: [], current: [], archived: [], deleted: [], headingBefore: [], retentionDays: 30,
  };
  const lines = String(text || "").split(/\r?\n/);
  let section = "";
  for (const raw of lines) {
    if (/^##\s+/.test(raw)) {
      section = raw.replace(/^##\s+/, "").trim();
      continue;
    }
    if (section.indexOf("设置") >= 0) {
      const cm = /已完成颜色[:：]\s*(\S+)/.exec(raw);
      if (cm) out.colorDone = cm[1];
      const tm = /未完成颜色[:：]\s*(\S+)/.exec(raw);
      if (tm) out.colorTodo = tm[1];
      const fm = /看板字体大小[:：]\s*(\d+(?:\.\d+)?)\s*px/.exec(raw);
      if (fm) out.fontSize = Math.max(12, Math.min(24, Math.round(Number(fm[1]))));
    }
    const idm = ID_MARK.exec(raw);
    if (!idm) continue;
    const wm = WIKI.exec(raw);
    const row: MirrorRow = {
      id: idm[1],
      link: wm ? "[[" + wm[1] + "]]" : "",
      indent: Math.max(0, (raw.match(/^\s*/) || [""])[0].replace(/\t/g, "  ").length - 2),
      text: "",
      at: 0,
    };
    if (section.indexOf("置顶项目") >= 0) {
      // 0.2.3: `- 原项目 `<pid>` · 行 N · <anchor> <!-- tlp:id=... -->`
      const pm = /原项目\s+`([^`]+)`\s*·\s*(子项目|行\s*(\d+))\s*·\s*(.*)$/.exec(raw);
      out.pinned.push({
        id: idm[1],
        link: pm ? pm[1] : "", // reused: link field carries the original project id
        indent: pm && pm[2] === "子项目" ? -1 : 0,
        text: pm ? pm[4].replace(/\s*<!--\s*tlp:id=.*$/, "").trim() : "",
        at: pm && pm[3] ? Number(pm[3]) - 1 : 0,
      });
    } else if (section.indexOf("当前项目") >= 0) out.current.push(row);
    else if (section.indexOf("存档项目") >= 0) out.archived.push(row);
    else if (section.indexOf("已删除项目") >= 0) out.deleted.push(row);
    else if (section.indexOf("标题拆分前状态") >= 0) out.headingBefore.push(row);
  }
  const dm = /保留\s*(\d+)\s*天/.exec(String(text || ""));
  if (dm) out.retentionDays = Number(dm[1]);
  return out;
}

function findProject(list: ProjectItem[], id: string): ProjectItem | null {
  for (const it of list) {
    if (it.id === id) return it;
    const deep = findProject(it.children || [], id);
    if (deep) return deep;
  }
  return null;
}

function rebuildTree(rows: MirrorRow[]): ProjectItem[] {
  const root: ProjectItem[] = [];
  const stack: Array<{ indent: number; children: ProjectItem[] }> = [{ indent: -2, children: root }];
  for (const r of rows) {
    while (stack.length > 1 && stack[stack.length - 1].indent >= r.indent) stack.pop();
    const item: ProjectItem = {
      id: r.id,
      name: "",
      link: r.link,
      children: [],
      collapsed: false,
      auto: false,
    };
    stack[stack.length - 1].children.push(item);
    stack.push({ indent: r.indent, children: item.children });
  }
  return root;
}

/** Apply a manually edited mirror note. Only wikilinks are trusted from the md. */
export function applyMirror(settings: BoardSettings, text: string): string[] {
  const data = parseMirror(text);
  const changes: string[] = [];
  const apply = (rows: MirrorRow[], trees: ProjectItem[][]): void => {
    for (const r of rows) {
      if (!r.link) continue;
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
  // 0.2.3: restore pins that exist in the mirror but not locally (e.g. a
  // device whose data.json was lost). Never overwrite an existing pin.
  const localPins = getPinned(settings);
  const localIds = new Set(localPins.map((p) => p.id));
  for (const row of data.pinned) {
    if (!row.link || localIds.has(row.id)) continue;
    const isProject = row.indent < 0;
    settings.pinned = settings.pinned || [];
    settings.pinned.push(isProject
      ? { id: row.id, projectId: row.link, line: -1, text: row.text, kind: "project" }
      : { id: row.id, projectId: row.link, line: Math.max(0, row.at), text: row.text, anchor: row.text });
    localIds.add(row.id);
    changes.push("置顶已恢复 " + row.text);
  }
  // The pre-expansion snapshot is a backup: restore it only when absent.
  if (!settings.headingBefore && data.headingBefore.length) {
    settings.headingBefore = rebuildTree(data.headingBefore);
    changes.push("标题拆分前状态已恢复");
  }
  if (data.retentionDays !== settings.deletedRetentionDays) {
    settings.deletedRetentionDays = data.retentionDays;
    changes.push("保留天数 " + data.retentionDays);
  }
  const done = normalizeBarColor(data.colorDone, "");
  if (done && done !== getBarColorDone(settings)) {
    settings.barColorDone = done;
    changes.push("已完成颜色 " + done);
  }
  if (typeof data.fontSize === "number" && data.fontSize !== settings.fontSize) {
    settings.fontSize = data.fontSize;
    changes.push("字体大小 " + data.fontSize + "px");
  }
  const todo = normalizeBarColor(data.colorTodo, "");
  if (todo && todo !== getBarColorTodo(settings)) {
    settings.barColorTodo = todo;
    changes.push("未完成颜色 " + todo);
  }
  return changes;
}

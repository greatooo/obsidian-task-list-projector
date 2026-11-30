# Task List Projector

Obsidian 插件：把散落在多篇笔记里的清单任务，投影到一张 Bases（Obsidian 原生数据库视图）风格的多列表格里，集中查看进度、就地编辑并写回源笔记。

- 插件 id：`tasklist-projector`
- 安装目录名：`task-list-projector`
- 当前版本：**0.0.8**（见 [`manifest.json`](manifest.json) / [`versions.json`](versions.json)）
- 最低 Obsidian 版本：1.8.7

## 功能

- **手工项目树**：在插件设置里添加项目 / 子项目，每个项目可关联一篇笔记、某个标题或某个块。
- **自动统计**：按 `[[笔记]]`、`[[笔记#标题]]`、`[[笔记#^块ID]]` 范围汇总清单任务，显示「完成数 / 总数」与双色胶囊进度条（绿=已完成，红=未完成）。
- **层级序号**：项目与任务都按 `1 / 1.1 / 1.1.1` 编号，子任务扁平展示，不缩进成卡片。
- **任务预览**：点完成数或进度条展开任务列表；勾选、改文字直接写回源笔记对应行（保留缩进与 `^块ID`）。
- **拖拽排序**：项目行与任务行前的六点抓手 `⠿` 可拖动调序，桌面鼠标与手机触摸均可；顺序只存在插件设置里，不改源笔记。
- **右键插入**：任务行右键（手机长按）可「插入任务（同级）」或「插入子任务（下一级）」，直接写源笔记。
- **跳转与高亮**：每个任务可跳到源笔记那一行；笔记里的 `<span style="background:#…">` 高亮按最终渲染显示，不显示 HTML 源码。
- **笔记选择器**：添加 / 编辑项目时可输入 `[[` 或关键词搜索库内笔记，支持选整篇、内部标题或块 ID（如 `[[2026-11-29#明日安排]]`）。
- **自定义列（0.0.8）**：从项目 / 任务的 gogoga 备注（`列名：值`，如 `负责人：张三`）读取额外信息；支持主看板直接加列、或 Ctrl+悬浮（手机长按）弹详情栏两种展示；可勾选显示项、拖动列排序、点击编辑写回备注；父级备注作为子级默认值（子级手写优先），列名改名可懒迁移或右键批量同步。
- **可选项**：空清单项处理（纳入可编辑 / 不纳入）、未完成优先自动排序、自定义列展示方式。

## 安装

### 方式一：手动安装

1. 从 [GitHub Releases](https://github.com/greatooo/obsidian-task-list-projector/releases) 下载 `main.js`、`manifest.json`、`styles.css`、`versions.json` 四个文件。
2. 放进 vault 的 `.obsidian/plugins/task-list-projector/` 目录（目录名要与插件 id 区分：文件夹带连字符）。
3. 重启 Obsidian，在「设置 → 第三方插件」中启用 **Task List Projector**。

### 方式二：从源码构建

需要 Node.js 与 esbuild：

```bash
npm install esbuild        # 或设置 ESBUILD_PATH 指向已有 esbuild
node build.js              # 默认输出到 ./task-list-projector/
# 或直接构建到你的 vault：
TASKLIST_OUT=/path/to/vault/.obsidian/plugins/task-list-projector node build.js
```

`build.js` 会打包 TypeScript、复制 manifest / styles / versions，并做语法与版本映射校验。

## 使用

1. 命令面板执行 **Task List Projector: 打开任务看板（新标签页）**。
2. 在设置页（或表格行末的 `＋子项 / ✎ / ×`）添加项目并关联笔记。
3. 表格基础四列：层级序号 / 项目名（可跳转）/ 完成数·总数 / 进度条；「直接加列」模式下还会在右侧追加自定义列。
4. 点项目名跳到已存在的笔记（不会新建）；点完成数或进度条展开任务预览。
5. 任务行点文字进入编辑、点 `↗` 跳到源笔记行；右键插入同级或子任务。
6. 抓手拖动调序；项目行首 `▾/▸` 展开 / 收起子项目。

配置保存在插件自己的 `data.json`。任务勾选、文字与自定义列值写在源笔记；项目级自定义列值存在 `data.json`（项目没有源笔记行）。

### 自定义列

在设置页「＋ 添加自定义列」输入列名（如 `负责人`、`截止`），然后在笔记的任务下按 gogoga 约定写备注：

```markdown
- [ ] 写方案
	> 负责人：张三
	> 截止：11-30
	- [ ] 收集资料
```

- 列名**精确匹配**备注里的键：`负责人` 只认 `负责人：`，不认 `owner:`。
- **继承**：父项备注作为子项默认值，子项手写值优先；父项不读取子项的值。项目也能备注（写在插件设置里）。
- 列值可点击编辑并写回源笔记（保留缩进 / `> ` / 块 ID）；自定义列本身只读显示，要改值请在笔记里改备注或在看板里点值编辑。
- 列名改名后旧备注照常显示，编辑对应任务时自动同步为新列名；也可在项目 / 任务上右键「更新备注名到本级及子级」批量同步。

## 发布与验证状态

- 仓库：[greatooo/obsidian-task-list-projector](https://github.com/greatooo/obsidian-task-list-projector)
- 最新版本：**0.0.8**，tag `v0.0.8`；Releases 提供 `main.js` / `manifest.json` / `styles.css` / `versions.json` 四个安装文件。
- 回归验证：core 81/81、plugin 30/30；发布资产与部署目录的 `main.js` sha256 一致。
- 0.0.7 及更早版本均已推送到 master，历史不再只留在本地。

## 从源码升版

每改进一版 +0.0.1，各级十进制（0.0.9 → 0.1.0）：

```bash
node bump.js          # dry-run，只打印下一版本
node bump.js --run    # 写 manifest.json / versions.json / CHANGELOG.md
node build.js
```

## 目录说明

| 文件 | 作用 |
|---|---|
| `main.ts` | 插件入口、视图、统计与交互 |
| `model.ts` | 项目树与设置的纯逻辑 |
| `core.ts` | 任务解析与范围定位的纯逻辑 |
| `build.js` / `bump.js` | 构建与升版脚本 |
| `main.js` | 构建产物（已打包，可直接使用） |
| `styles.css` | Bases 风格多列表格、进度条与悬浮详情栏样式 |
| `manifest.json` / `versions.json` | Obsidian 插件清单与版本映射 |
| `CHANGELOG.md` | 变更记录 |

本仓库不包含任何个人笔记、配置数据（`data.json`）或测试夹具。

## 许可

见仓库 LICENSE（如有）。

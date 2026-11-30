# Task List Projector

Obsidian 插件：把散落在多篇笔记里的清单任务，投影到一张 Bases（Obsidian 原生数据库视图）风格的多列表格里，集中查看进度、就地编辑并写回源笔记。

- 插件 id：`tasklist-projector`
- 安装目录名：`task-list-projector`
- 当前版本：**0.1.2**（见 [`manifest.json`](manifest.json) / [`versions.json`](versions.json)）
- 最低 Obsidian 版本：1.8.7

## 功能

- **手工项目树**：在插件设置里添加项目 / 子项目，每个项目可关联一篇笔记、某个标题或某个块；多个 `[[笔记]]` 无分隔写法会自动建成多个子项。
- **父项汇总子树**：项目行的「完成/总数」与进度条按上下级关系包含**所有手工与自动子项**的任务（折叠也算），按「笔记路径 + 源行号」去重，整篇笔记父项与标题子项不会重复计数。
- **自动统计**：按 `[[笔记]]`、`[[笔记#标题]]`、`[[笔记#^块ID]]` 范围汇总清单任务，显示双色胶囊进度条（绿=已完成，红=未完成）与百分比。
- **层级序号**：项目与任务都按 `1 / 1.1 / 1.1.1` 编号，超过 3 级显示「前两级...最后一级」（`5.1.1.1` → `5.1...1`）；任务扁平展示，不缩进成卡片。
- **任务预览**：点完成数或进度条展开任务列表；勾选、改文字直接写回源笔记对应行（保留缩进与 `^块ID`）；勾选父任务级联到全部后代，后代全完成时父任务自动勾选。
- **拖拽排序**：项目行与任务行前的六点抓手 `⠿` 可拖动调序，桌面鼠标与手机触摸均可；任务顺序只存在插件设置里，不改源笔记。
- **右键插入与置顶**：任务行右键（手机长按）可插入同级 / 子任务、置顶到汇总；汇总行里 Ctrl+鼠标左键点击跳回原项目并定位任务。
- **跳转与高亮**：任务可跳到源笔记那一行；笔记里的 `<span style="background:#…">` 高亮按最终渲染显示，不显示 HTML 源码。
- **笔记选择器**：添加 / 编辑项目时可输入 `[[` 或关键词搜索库内笔记，支持选整篇、内部标题或块 ID。
- **标题拆子项**：设置开启后按 Markdown 标题层级展开嵌套子项；整节没有清单任务的标题不显示为子项目；关闭开关可恢复打开前的项目树。
- **存档与回收站**：项目行右键存档；删除移入带时间戳的「已删除项目」，可设保留天数并单个恢复。
- **md 镜像同步**：可指定一篇笔记镜像 `data.json` 设置（保留原有 YAML 属性区），也可从 md 反向恢复；同步笔记栏支持关键词搜索、回车关联（字段只显示纯笔记名）。
- **改名不断联**：Obsidian 中重命名 / 移动笔记时自动修复所有项目的 wikilink，保留 `#标题`、`^块`、`|别名` 与路径写法。
- **可选项**：空清单项处理（纳入可编辑 / 不纳入）、未完成优先自动排序、自定义列已在 0.0.9 移除。

## 安装

### 方式一：手动安装

1. 从 [GitHub Releases](https://github.com/greatooo/obsidian-task-list-projector/releases) 下载 `main.js`、`manifest.json`、`styles.css`、`versions.json` 四个文件。
2. 放进 vault 的 `.obsidian/plugins/task-list-projector/` 目录（目录名带连字符，与插件 id `tasklist-projector` 区分）。
3. 重启 Obsidian，在「设置 → 第三方插件」中启用 **Task List Projector**，命令面板执行「打开任务看板（新标签页）」。

### 方式二：从源码构建

需要 Node.js 与 esbuild：

```bash
npm install esbuild        # 或设置 ESBUILD_PATH 指向已有 esbuild
node build.js              # 默认输出到 ./task-list-projector/
TASKLIST_OUT=/path/to/vault/.obsidian/plugins/task-list-projector node build.js
```

`build.js` 会打包 TypeScript、复制 manifest / styles / versions，并做语法与版本映射校验。

## 关联笔记的写法

| 写法 | 统计范围 |
|---|---|
| `[[笔记名]]` | 整篇笔记正文的全部任务（含缩进子任务） |
| `[[笔记名#标题]]` | 该标题下到下一个同级 / 更高级标题之间的任务 |
| `[[笔记名#^块ID]]` | 该块所在行及其缩进子树；块本身是任务行时也计入 |
| `[[笔记甲]][[笔记乙]]` | 自动建成该项目的两个子项，无需分隔符 |
| 留空 | 手工行；自身不计任务，但仍汇总子项 |

统计口径：`- [x]` / `- [X]` 计已完成，`- [ ]` 及其他状态（`/` `-` `>` `!`）计未完成；代码围栏与引用行不参与统计。

配置保存在插件自己的 `data.json`（项目树、顺序、置顶与镜像设置）。任务的勾选与文字写在源笔记对应行；**项目配置不会写进笔记**。

## 发布与验证状态

- 仓库：[greatooo/obsidian-task-list-projector](https://github.com/greatooo/obsidian-task-list-projector)
- 最新版本：**0.1.2**，tag `v0.1.2`；Releases 提供 `main.js` / `manifest.json` / `styles.css` / `versions.json` 四个安装文件。
- 回归验证：core 94/94、plugin 43/43；发布资产与部署目录的 `main.js` sha256 一致。
- 0.0.8 及更早版本均已推送到 master，历史不再只留在本地。

## 从源码升版

每改进一版 +0.0.1，各级十进制（0.0.9 → 0.1.0 → 0.1.1 → 0.1.2）：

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
| `mirror.ts` | md 镜像序列化 / 解析与 YAML 保留 |
| `build.js` / `bump.js` | 构建与升版脚本 |
| `main.js` | 构建产物（已打包，可直接使用） |
| `styles.css` | Bases 风格多列表格与双色进度条样式 |
| `manifest.json` / `versions.json` | Obsidian 插件清单与版本映射 |
| `CHANGELOG.md` | 变更记录 |

本仓库不包含任何个人笔记、配置数据（`data.json`）或测试夹具。

## 许可

见仓库 LICENSE（如有）。

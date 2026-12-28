# ai-obsidian

这是 ai-obsidian 的共享源码与原生 Marketplace 分发包，包含 1 个可复用插件。
Claude Code、Codex 与 WisCode 使用同一仓库；Skill、脚本及资源只维护一份，原生入口由上游自动生成。

## 内容概览

| 插件 | 版本 | 说明 |
| --- | --- | --- |
| `ai-obsidian` | `3.4.3` | Obsidian workflow toolkit for vault setup, task management, reporting, PMS report sync, research, and multi-host session scanning. |

## 安装

前置条件：支持插件的 AI 客户端及 Git；执行脚本/MCP 时需要 Node.js 20+。私有仓库需先具备 Git 读取权限。以下单行命令可在 PowerShell、Bash 或 zsh 执行。

### Codex：按仓库安装

```bash
codex plugin marketplace add https://github.com/baimax159-tech/ai-obsidian
codex plugin add ai-obsidian@ai-obsidian
```

### Claude Code：按仓库安装

```bash
claude plugin marketplace add https://github.com/baimax159-tech/ai-obsidian
claude plugin install ai-obsidian@ai-obsidian
```

### WisCode：按仓库或本地目录安装

WisCode 读取仓库根目录的 `.agents/plugins/marketplace.json`，并识别各插件根目录的 `wiscode-plugin.json`。在 WisCode 的插件市场中选择添加本仓库地址（或本地检出目录），然后安装下列插件：`ai-obsidian`。

上述三个宿主不需要手动克隆、执行 prepare-install 或修改宿主清单；仓库获取、插件缓存及启停由对应客户端管理。安装后按客户端提示刷新插件或新开会话。

### Cursor / Antigravity / WisCode 或离线准备

其他宿主或需要本地适配包时再克隆仓库：

```bash
git clone https://github.com/baimax159-tech/ai-obsidian
cd ai-obsidian
```

### cursor

```bash
node scripts/prepare-install.js --host cursor
cd dist/cursor/ai-obsidian
```

在 Cursor 的 Customize 中选择 Import from Disk，逐个选中下列插件目录（需允许本地导入）。

- `plugins/ai-obsidian`（适配包中的目录，不是仓库根目录下的源码）

### antigravity

```bash
node scripts/prepare-install.js --host antigravity
cd dist/antigravity/ai-obsidian
agy plugin install ./plugins/ai-obsidian
```

### wiscode

```bash
node scripts/prepare-install.js --host wiscode
cd dist/wiscode/ai-obsidian
```

在 WisCode 的插件管理或插件市场中选择添加本地插件市场，指向本目录（包含 .agents/plugins/marketplace.json），然后安装下列插件。

- `plugins/ai-obsidian`（适配包中的目录，不是仓库根目录下的源码）

`--host` 选择 AI 客户端，与 Shell 无关；也支持 codex/claude/wiscode 供离线准备，但不是日常安装更新的必经步骤。准备脚本只生成本地文件，不自动安装依赖或修改宿主配置；命令不可用时先检查客户端版本。

## 使用

安装完成后，可以直接描述目标，也可以使用下表中的 Skill 调用方式。

## ai-obsidian

Obsidian workflow toolkit for vault setup, task management, reporting, PMS report sync, research, and multi-host session scanning.

详细文档：plugins/ai-obsidian/README.md

| Skill | Codex | Claude Code | 说明 |
| --- | --- | --- | --- |
| `opensource-research` | `$ai-obsidian:opensource-research` | `/ai-obsidian:opensource-research` | Use when the user wants to research or evaluate an open-source tool/framework — e.g. "调研 X"、"研究下 X 这个开源项目"、"评估 X 是否值得用", or gives a GitHub repo URL to assess for adoption. Produces a structured Chinese research report at 调研/<项目名>.md. |
| `pms-sync` | `$ai-obsidian:pms-sync` | `/ai-obsidian:pms-sync` | 将 task-hub 已生成的日报或周报同步到 PMS。日报先交互选择条目，再维护每周一条的日报周表；周报同步到独立的周报项目，每周一条，存在则覆盖。用户要求把日周报同步、发布或更新到 PMS 时使用，不负责扫描工作或重新生成报告。 |
| `session-scan` | `$ai-obsidian:session-scan` | `/ai-obsidian:session-scan` | 扫描 Claude Code、Codex、DeepSeek Harness、WisCode、Namiwork 的本地 AI 会话，按日期收集开发、需求、设计、文档和排障工作证据，按项目整理实际推进。用户要求扫描工作记录、整理今日工作、从 AI 会话同步 Obsidian 任务或生成日报时使用。 |
| `task-hub` | `$ai-obsidian:task-hub` | `/ai-obsidian:task-hub` | 管理 Obsidian Markdown 任务与工作报告。支持创建、查询、修改、归档、旧格式整理，接收 AI 会话工作证据并整合已有任务，生成简短日报及周报、月报等周期总结。用户要求同步扫描结果、整理计划中任务、更新进展或生成工作报告时使用。 |
| `vault-init` | `$ai-obsidian:vault-init` | `/ai-obsidian:vault-init` | 初始化 Obsidian 顶级知识仓库：一次性铺好「全动态聚合仪表盘首页 + 子库骨架 + Inbox + 入口文件 + Homepage/Dataview 配置」，让空库开箱即有可用首页。当用户说"初始化 Obsidian 仓库/知识库"、"搭建 Obsidian 首页/仪表盘/dashboard"、"新建 Obsidian vault 骨架"、"给我的笔记库做个聚合首页"或使用 `$ai-obsidian:vault-init` 时触发。 |

## 更新与维护

Codex：刷新 Git Marketplace，再用插件 add 命令应用更新的插件快照；两步不可只做第一步。

```bash
codex plugin marketplace upgrade ai-obsidian
codex plugin add ai-obsidian@ai-obsidian
```

Claude Code：更新 Marketplace 后更新已安装插件。

```bash
claude plugin marketplace update ai-obsidian
claude plugin update ai-obsidian@ai-obsidian
```

按客户端提示重启或新开会话。通过客户端插件管理界面执行同类操作也可以；不要手工覆盖客户端缓存。首次迁移从本地目录安装的旧 Marketplace 时，先记录已安装插件，再用客户端移除旧 Marketplace 登记、按上面的 Git URL 重新添加并安装，不直接删除本机配置或凭据。

仅本地适配包用户需要回到克隆目录 `git pull --ff-only`，重新执行同一 `--host` 的准备命令并更新/导入。`dist/` 是可重新生成的本机产物，不提交到仓库；准备失败不会替换上一次可用安装包。

仓库地址：https://github.com/baimax159-tech/ai-obsidian

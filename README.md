# ai-obsidian

这是 ai-obsidian 的宿主无关源码分发包，包含 1 个可复用插件。
仓库保留插件元数据、Skill、脚本和资源；安装到具体宿主时，再按目标宿主生成原生安装包。

## 内容概览

| 插件 | 版本 | 说明 |
| --- | --- | --- |
| `ai-obsidian` | `3.4.0` | Obsidian workflow toolkit for vault setup, task management, reporting, research, and multi-host session scanning. |

## 安装

```bash
git clone https://github.com/baimax159-tech/ai-obsidian
cd ai-obsidian
```

前置条件：Git、Node.js 20+；以及你要使用的 AI 客户端。无需克隆主仓库。源码目录不能直接当作宿主原生插件安装，请先生成适配包。

### 指定 AI 终端 / 宿主

`--host` 指定 AI 客户端，不是 PowerShell/Bash。以下单行命令均可在 PowerShell、Bash 或 zsh 执行，插件清单只在本机安装准备时生成：

| AI 终端 / 宿主 | 参数 | 本地安装包 |
| --- | --- | --- |
| codex | `--host codex` | `dist/codex/ai-obsidian` |
| claude | `--host claude` | `dist/claude/ai-obsidian` |
| cursor | `--host cursor` | `dist/cursor/ai-obsidian` |
| antigravity | `--host antigravity` | `dist/antigravity/ai-obsidian` |

从本仓库根目录选择以下一种方式，不需要全部执行：

### codex

```bash
node scripts/prepare-install.js --host codex
cd dist/codex/ai-obsidian
codex plugin marketplace add .
codex plugin add ai-obsidian@ai-obsidian
```

### claude

```bash
node scripts/prepare-install.js --host claude
cd dist/claude/ai-obsidian
claude plugin marketplace add .
claude plugin install ai-obsidian@ai-obsidian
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

准备脚本只生成本地文件，不会运行宿主安装命令、自动安装依赖或修改你的宿主配置。原生安装需要对应客户端及其插件能力；如命令不可用，请先检查该客户端版本。安装后按宿主提示刷新插件或新开会话。

## 使用

下表为宿主无关的 Skill 标识；具体调用前缀请以生成安装包的 README.md 为准。安装后也可以直接描述目标。

## ai-obsidian

Obsidian workflow toolkit for vault setup, task management, reporting, research, and multi-host session scanning.

详细文档：plugins/ai-obsidian/README.md

| Skill | 调用 | 说明 |
| --- | --- | --- |
| `opensource-research` | `ai-obsidian:opensource-research` | Use when the user wants to research or evaluate an open-source tool/framework — e.g. "调研 X"、"研究下 X 这个开源项目"、"评估 X 是否值得用", or gives a GitHub repo URL to assess for adoption. Produces a structured Chinese research report at 调研/<项目名>.md. |
| `session-scan` | `ai-obsidian:session-scan` | 扫描 Claude Code、Codex、DeepSeek Harness 的本地 AI 会话，按日期收集开发、需求、设计、文档和排障工作证据，按项目整理实际推进。用户要求扫描工作记录、整理今日工作、从 AI 会话同步 Obsidian 任务或生成日报时使用。 |
| `task-hub` | `ai-obsidian:task-hub` | 管理 Obsidian Markdown 任务与工作报告。支持创建、查询、修改、归档、旧格式整理，接收 AI 会话工作证据并整合已有任务，生成简短日报及周报、月报等周期总结。用户要求同步扫描结果、整理计划中任务、更新进展或生成工作报告时使用。 |
| `vault-init` | `ai-obsidian:vault-init` | 初始化 Obsidian 顶级知识仓库：一次性铺好「全动态聚合仪表盘首页 + 子库骨架 + Inbox + 入口文件 + Homepage/Dataview 配置」，让空库开箱即有可用首页。当用户说"初始化 Obsidian 仓库/知识库"、"搭建 Obsidian 首页/仪表盘/dashboard"、"新建 Obsidian vault 骨架"、"给我的笔记库做个聚合首页"或使用 `$ai-obsidian:vault-init` 时触发。 |

## 更新与维护

更新时回到本仓库根目录执行 `git pull --ff-only`，再运行相同的 `node scripts/prepare-install.js --host <宿主>`，并按新安装包 README 更新或重新导入插件。只拉取源码不等于宿主安装副本已更新。`dist/` 是可重新生成的本机产物，不提交到仓库；准备失败不会替换上一次可用安装包。

仓库地址：https://github.com/baimax159-tech/ai-obsidian

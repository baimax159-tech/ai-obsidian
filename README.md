# ai-obsidian

这是 ai-obsidian 的宿主无关源码分发包，包含 1 个可复用插件。
仓库保留插件元数据、Skill、脚本和资源；安装到具体宿主时，再按目标宿主生成原生安装包。

## 内容概览

| 插件 | 版本 | 说明 |
| --- | --- | --- |
| `ai-obsidian` | `3.3.0` | Obsidian workflow toolkit for vault setup, task management, reporting, research, and multi-host session scanning. |

## 安装

```bash
git clone https://github.com/baimax159-tech/ai-obsidian
cd ai-obsidian
```

本仓库不绑定具体宿主，也不包含宿主专用 marketplace 或 manifest。需要安装到具体宿主时，请回到 agent-forge 主仓库生成对应 adapter 的安装包，或按目标宿主的本地插件导入方式选择下列目录：

- `plugins/ai-obsidian`

## 使用

安装完成后，可以直接描述目标，也可以使用下表中的 Skill 调用方式。

## ai-obsidian

Obsidian workflow toolkit for vault setup, task management, reporting, research, and multi-host session scanning.

详细文档：plugins/ai-obsidian/README.md

| Skill | 调用 | 说明 |
| --- | --- | --- |
| `opensource-research` | `ai-obsidian:opensource-research` | Use when the user wants to research or evaluate an open-source tool/framework — e.g. "调研 X"、"研究下 X 这个开源项目"、"评估 X 是否值得用", or gives a GitHub repo URL to assess for adoption. Produces a structured Chinese research report at 调研/<项目名>.md. |
| `session-scan` | `ai-obsidian:session-scan` | This skill should be used when the user asks to "扫描今天或昨天的 Claude Code/Codex/DeepSeek Harness/pi 工作记录", "按日期总结编码会话", "查看某天操作了哪些项目", "从 Claude、Codex、DeepSeek Harness 或 pi 会话整理诉求、决策、修改、测试和提交", "核对会话里的已完成和未完成事项", or explicitly asks to sync scanned results to Obsidian tasks through ai-obsidian:task-hub. |
| `task-hub` | `ai-obsidian:task-hub` | 管理 Obsidian Markdown 任务的统一入口，覆盖创建、查看/筛选、状态与时间调整、标题/备注/优先级修改、项目移动、父子结构、归档/恢复、旧格式迁移，以及日报、周报、月报、季度、半年、年度和任意日期范围工作总结。用户提出任务管理、查看任务、完成/延期/重命名任务、生成工作报告，或显式调用 `$ai-obsidian:task-hub` 时使用。 |
| `vault-init` | `ai-obsidian:vault-init` | 初始化 Obsidian 顶级知识仓库：一次性铺好「全动态聚合仪表盘首页 + 子库骨架 + Inbox + 入口文件 + Homepage/Dataview 配置」，让空库开箱即有可用首页。当用户说"初始化 Obsidian 仓库/知识库"、"搭建 Obsidian 首页/仪表盘/dashboard"、"新建 Obsidian vault 骨架"、"给我的笔记库做个聚合首页"或使用 `$ai-obsidian:vault-init` 时触发。 |

## 更新与维护

本仓库用于保存可复用的插件源码。上游版本更新后，重新拉取或同步本仓库即可；宿主适配在实际安装时完成。

仓库地址：https://github.com/baimax159-tech/ai-obsidian

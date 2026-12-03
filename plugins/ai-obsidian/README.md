# ai-obsidian — Obsidian 工作流

提供 Obsidian 任务管理、报告、知识库初始化、开源调研与编码会话扫描。

## Skill

| Skill | 触发方式 | 说明 |
|------|----------|------|
| **task-hub** | `$ai-obsidian:task-hub` | 统一管理任务、项目、归档和周期报告 |
| **opensource-research** | `$ai-obsidian:opensource-research` | 产出结构一致的中文开源调研报告 |
| **vault-init** | `$ai-obsidian:vault-init` | 初始化 Obsidian 顶级知识库和聚合首页 |
| **session-scan** | `$ai-obsidian:session-scan` | 扫描三宿主工作证据，整合已有任务与当天实际推进 |

## 安装

按仓库根目录的说明生成对应宿主的安装包，再安装 `ai-obsidian`。可安装插件的宿主与会话扫描器支持的日志来源是两个独立范围。

需要将报告同步到 PMS 时，另行安装 `forge-dev` 并使用 `$forge-dev:pms-sync`。仅生成 Obsidian 报告不会自动触发远端同步。

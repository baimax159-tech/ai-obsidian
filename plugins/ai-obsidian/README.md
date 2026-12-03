# ai-obsidian — Obsidian 工作流

提供 Obsidian 任务管理、报告、PMS 日周报同步、知识库初始化、开源调研与编码会话扫描。

## Skill

| Skill | 触发方式 | 说明 |
|------|----------|------|
| **task-hub** | `$ai-obsidian:task-hub` | 统一管理任务、项目、归档和周期报告 |
| **pms-sync** | `$ai-obsidian:pms-sync` | 将已有日报所选或编辑后的条目同步到 PMS 周表，周报同步到独立项目，每周一条 |
| **opensource-research** | `$ai-obsidian:opensource-research` | 产出结构一致的中文开源调研报告 |
| **vault-init** | `$ai-obsidian:vault-init` | 初始化 Obsidian 顶级知识库和聚合首页 |
| **session-scan** | `$ai-obsidian:session-scan` | 扫描三宿主工作证据，整合已有任务与当天实际推进 |

## 安装

按仓库根目录的说明生成对应宿主的安装包，再安装 `ai-obsidian`。可安装插件的宿主与会话扫描器支持的日志来源是两个独立范围。

## PMS 日周报同步

使用 `$ai-obsidian:pms-sync` 接收 task-hub 已生成的报告，日报使用常驻聊天多选/编辑窗口，确认后才同步；修改仅影响本次 PMS 内容，不反写源日报。周报同步到独立项目，每周一条，存在则覆盖。仅生成 Obsidian 报告不会自动触发远端同步。

需要 Node.js 20+ 和 npm，无需 Python。首次使用会检查企业认证 CLI，缺失时经用户确认自动安装到用户目录，不改项目依赖或全局环境；随后引导登录、配置日/周报项目链接及推推授权。配置与认证依赖仍保存在 `~/.agent-forge/pms-sync/`，迁移前的本机配置可继续使用。

---
name: session-scan
description: 扫描 Claude Code、Codex、DeepSeek Harness、WisCode、Namiwork 的本地 AI 会话，按日期收集开发、需求、设计、文档和排障工作证据，按项目整理实际推进。用户要求扫描工作记录、整理今日工作、从 AI 会话同步 Obsidian 任务或生成日报时使用。
allowed-tools: Read, Bash, Skill, AskUserQuestion
metadata:
  author: project
  version: "0.6.0"
---

# AI 会话工作收集

从会话提取证据并交给 task-hub；由 task-hub 先整理《计划中》，再基于其中的当天进展生成日报。扫描器只读，不绕过任务记录直接生成正式日报或写任务库。

## 1. 日期、来源和范围

- 默认当前北京时间自然日，`--timezone +08:00`；用户指定日期或时区优先。按逐条时间戳筛选，不按文件修改时间。
- 默认发现本机 Claude Code、Codex、DeepSeek Harness、WisCode、Namiwork 五个来源，不存在的默认目录跳过并报告；显式路径不存在时报错。用户指定宿主/路径时只扫描指定范围。
- 默认 `--scope all` 保留工作候选材料，由 AI 根据实际内容筛选；不能用开发关键词提前删掉需求、设计、普通文档或排障产出。`development` 仅作用户明确要求的兼容筛选。
- 排除调研、研究、工具选型、闲聊、生活问答、重复指令和无实质推进内容。需求与设计讨论可按实际决策纳入；混合会话只保留符合范围的实施或交付进展，不把调研部分带入任务和日报。
- 只有当前用户要求时才保存原始 JSON；默认读取 stdout，避免把原始会话写入任务库。

默认目录：

```text
~/.claude/projects
~/.codex/sessions
~/.dsh/sessions
~/.wiscode/codex-agents/sessions
~/.namiwork/projects
```

Claude 只读项目目录根级主会话；Codex 递归扫描 sessions，默认不含 archived_sessions；DSH 读取版本化 session JSONL/zstd；WisCode 递归读取 Codex-compatible rollout；Namiwork 读取 `<project-id>/sessions/<uid>/*.jsonl`，并结合 `projects.json` 还原项目名。文件发现和规范化见 `references/transcript-schema.md`。

## 2. 运行只读扫描

可靠定位已安装 Skill 目录后执行：

```bash
node "<skill-base-dir>/scripts/scan_sessions.mjs" --date YYYY-MM-DD
```

默认五宿主、北京时间、全候选范围。可按需限定：

```bash
node "<skill-base-dir>/scripts/scan_sessions.mjs" --date YYYY-MM-DD --host codex --host claude
node "<skill-base-dir>/scripts/scan_sessions.mjs" --date YYYY-MM-DD --dsh-sessions-root "<会话根目录>"
node "<skill-base-dir>/scripts/scan_sessions.mjs" --date YYYY-MM-DD --host wiscode --host namiwork
```

路径选项为 `--claude-projects-root` 或 `--claude-session-root`、`--codex-sessions-root`、`--dsh-sessions-root`、`--wiscode-sessions-root`、`--namiwork-sessions-root`；旧 `--projects-root` / `--session-root` 仍表示 Claude。

保存证据需用户指定 `--output <path>`；存在文件需取得覆盖确认后才用 `--force`。输出不得覆盖任何 transcript。扫描器会脱敏，不能回显凭据或隐藏推理。

## 3. 检查覆盖和跨日上下文

检查来源、发现文件数、当天记录数、匹配会话数、损坏/追加中读取、缺失结果、截断及 `context_requests_omitted`。

`context_requests` 保留此前最多20条真实请求，仅用于理解跨日目标；不足时按来源文件只读补充必要前文。它们不能当作当天推进。当天返回的跨日工具结果归返回日；工具结果仍未返回时不写成功。

空结果先检查日期、时区、来源和读取诊断，不直接断言当天没有工作。未发现的宿主与读取异常在预览中说明。

## 4. AI 整理工作主线

以用户目标、明确决策、工具结果、交付物和可见结论还原工作；Assistant 自述只作待核对材料，不自动成为实现证据。

- 同一目标的多轮、多会话、多宿主记录合并；后续明确结论覆盖早期方案，保留历史尝试与最终结果区别。
- 一次读取、一次确认或“继续”不是独立任务。按真实目标命名，不照抄用户首句或整段聊天。
- 项目结合路径、具体工作内容和原任务分区定位；未知项目、多个候选或跨项目记录无法判定时集中询问。共同目录不等于同一项目。
- 需求澄清、方案决策、文档交付、代码修改、验证及阻塞变化均可构成当天推进；只有安排没有执行的事项可以进入待办，但不能写成当天产出。
- AI 根据目标是否达成判断任务状态，能确认直接填写理由；无法确认才找用户。局部测试通过不等于全部目标完成，重试成功后不保留已解除的阻塞判断。
- 必要时只读核验当前项目，把“当前状态核验”和历史事实区分，不能用今天的状态重写过去。

## 5. 与 task-hub 交接

用户只要求查看工作时，直接在聊天按项目给出简短实际推进；证据限制另行说明。「扫描会话并生成今天日报」默认发起同一批有先后依赖的两项操作：先交给 task-hub 整理《计划中》，再基于整理后的任务生成当天《日报》，不能跳过任务整理直接从扫描结果输出正式日报。

用户明确说「只输出日报」「只在聊天展示」或「只预览」时保持只读，不写《计划中》或《日报》。其他扫描并生成日报/同步任务请求沿用 task-hub 的匹配、去重与写入契约：

1. 运行 `scripts/handoff.mjs` 构建 `session-scan/handoff/v2` 候选，保留符合范围的可见结论、工具记录及跨日上下文。
2. 交由 task-hub 只扫描所有年度的 `计划中.md` 原文，不读取归档或其他报告，再跨会话整合候选，复用既有任务。交接主线 ID 仅追溯本批来源，不能代替长期任务 ID。
3. 对齐目标后由 AI 填状态、`assessment_reason` 和可确认日期。缺计划日期可以留空；无法确认的状态保留 `needs_review` 并集中询问。
4. 按项目和工作目标匹配已有任务，同目标更新原任务的当日进展，确属新目标才新增；同日重跑整合原条目，不重复建任务。备注使用下方普通列表。
5. 先预览 task-hub 整理后的任务及当天进展，再展示基于这份拟更新任务生成的日报草稿，明确任务尚未写入；两项可一次确认。用户自然语言明确授权即可，不要求固定口令，也不能把初始生成请求视为对尚未展示内容的写入确认。
6. 确认后 task-hub 先写《计划中》并回读核验，再仅从回读任务中的当天进展生成正式日报；任务写入或核验失败就停止，不继续写日报。只授权任务时只写任务；只授权日报时仅使用已落盘任务，未入库扫描事实不得绕过依赖进入正式日报。
7. 同一日期已有日报时，预览说明将以整理后《计划中》为依据替换当天段落；确认后只替换该段，不追加第二份、不改其他日期，不自动同步 PMS。

```bash
node "<skill-base-dir>/scripts/handoff.mjs" EVIDENCE.json
node "<skill-base-dir>/scripts/handoff.mjs" REVIEWED-HANDOFF.json --validate
```

构建器只提取证据，不自动完成或阻塞整个目标。`needs_review` 候选不能直接当正式任务状态写入；交接字段见 `references/handoff-schema.md`。Skill 调用不可用时提供已校验的交接与预览，并说明未写入。

## 资源

- `scripts/scan_sessions.mjs`：五宿主只读扫描，输出 `session-scan/v2`。
- `scripts/handoff.mjs`：构建与校验 `session-scan/handoff/v2`。
- `references/transcript-schema.md`：来源、时间、去重及规范化。
- `references/handoff-schema.md`：字段与 AI 评估要求。
- `references/reporting-and-obsidian.md`：证据使用和任务/日报交接边界。

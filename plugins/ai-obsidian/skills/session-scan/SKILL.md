---
name: session-scan
description: 扫描 Claude Code、Codex、DeepSeek Harness 的本地 AI 会话，按日期收集开发、需求、设计、文档和排障工作证据，按项目整理实际推进。用户要求扫描工作记录、整理今日工作、从 AI 会话同步 Obsidian 任务或生成日报时使用。
allowed-tools: Read, Bash, Skill, AskUserQuestion
metadata:
  author: project
  version: "0.6.0"
---

# AI 会话工作收集

从会话提取证据，结合原始任务整合工作目标，产出任务更新和简短日报。保留 `session-scan → task-hub` 职责边界；扫描器只读，任务与日报交由 task-hub 写入。

## 1. 日期、来源和范围

- 默认当前北京时间自然日，`--timezone +08:00`；用户指定日期或时区优先。按逐条时间戳筛选，不按文件修改时间。
- 默认发现本机 Claude Code、Codex、DeepSeek Harness 三个来源，不存在的默认目录跳过并报告；显式路径不存在时报错。用户指定宿主/路径时只扫描指定范围。
- 默认 `--scope all` 保留工作候选材料，由 AI 根据实际内容筛选；不能用开发关键词提前删掉需求、设计、普通文档或排障产出。`development` 仅作用户明确要求的兼容筛选。
- 排除调研、研究、工具选型、闲聊、生活问答、重复指令和无实质推进内容。需求与设计讨论可按实际决策纳入；混合会话只保留符合范围的实施或交付进展，不把调研部分带入任务和日报。
- 只有当前用户要求时才保存原始 JSON；默认读取 stdout，避免把原始会话写入任务库。

默认目录：

```text
~/.claude/projects
~/.codex/sessions
~/.dsh/sessions
```

Claude 只读项目目录根级主会话；Codex 递归扫描 sessions，默认不含 archived_sessions；DSH 读取版本化 session JSONL/zstd。文件发现和规范化见 `references/transcript-schema.md`。

## 2. 运行只读扫描

可靠定位已安装 Skill 目录后执行：

```bash
node "<skill-base-dir>/scripts/scan_sessions.mjs" --date YYYY-MM-DD
```

默认三宿主、北京时间、全候选范围。可按需限定：

```bash
node "<skill-base-dir>/scripts/scan_sessions.mjs" --date YYYY-MM-DD --host codex --host claude
node "<skill-base-dir>/scripts/scan_sessions.mjs" --date YYYY-MM-DD --dsh-sessions-root "<会话根目录>"
```

路径选项为 `--claude-projects-root` 或 `--claude-session-root`、`--codex-sessions-root`、`--dsh-sessions-root`；旧 `--projects-root` / `--session-root` 仍表示 Claude。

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

用户只要求查看工作时，直接在聊天按项目给出简短实际推进；证据限制另行说明。用户要求同步任务/生成日报时：

1. 运行 `scripts/handoff.mjs` 构建 `session-scan/handoff/v2` 候选，保留符合范围的可见结论、工具记录及跨日上下文。
2. 交由 task-hub 只扫描所有年度的 `计划中.md` 原文，不读取归档或其他报告，再跨会话整合候选，复用既有任务。交接主线 ID 仅追溯本批来源，不能代替长期任务 ID。
3. 对齐目标后由 AI 填状态、`assessment_reason` 和可确认日期。缺计划日期可以留空；无法确认的状态保留 `needs_review` 并集中询问。
4. 同目标更新原任务，按日积累进展；同日重跑整合原条目，不重复建任务。备注使用下方普通列表。
5. 一次预览任务新增/更新/合并及日报，当前用户确认后由 task-hub 写入并重新核验。

```bash
node "<skill-base-dir>/scripts/handoff.mjs" EVIDENCE.json
node "<skill-base-dir>/scripts/handoff.mjs" REVIEWED-HANDOFF.json --validate
```

构建器只提取证据，不自动完成或阻塞整个目标。`needs_review` 候选不能直接当正式任务状态写入；交接字段见 `references/handoff-schema.md`。Skill 调用不可用时提供已校验的交接与预览，并说明未写入。

## 资源

- `scripts/scan_sessions.mjs`：三宿主只读扫描，输出 `session-scan/v2`。
- `scripts/handoff.mjs`：构建与校验 `session-scan/handoff/v2`。
- `references/transcript-schema.md`：来源、时间、去重及规范化。
- `references/handoff-schema.md`：字段与 AI 评估要求。
- `references/reporting-and-obsidian.md`：证据使用和任务/日报交接边界。

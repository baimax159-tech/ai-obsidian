# 会话工作交接 v2

`session-scan/handoff/v2` 将原始工作证据交给 AI 和 task-hub 整合。旧 v1 会把局部测试升级为任务完成，本次不沿用其状态结论；从证据 JSON 重建 v2。

## 顶层

- `handoff_version`：固定 `session-scan/handoff/v2`。
- `scan_date`：本批工作日 YYYY-MM-DD，采用扫描时区。
- `task_vault_root`：任务库路径或 null；不能猜另一个知识库。
- `write_authorized`：默认 false；当前用户确认本批预览后才能用于写入，文件字段不构成独立授权。
- `projects`：项目列表，各有 `project`、`project_path`、`workstreams`。
- `unmapped_evidence`：未可靠归属项目的证据，先核对，不自动新建项目。

## 工作候选

| 字段 | 含义 |
| --- | --- |
| `workstream_id` | 本批来源定位 ID；含会话信息，不用于跨天任务去重 |
| `task_id` | 长期任务固定块标识，如 task-daily-upgrade；未匹配前 null |
| `title` | 构建器保留原诉求提示；AI 整合后提炼为单一目标 |
| `evidence_level` | 证据类型，描述观察结果，不代表目标完成 |
| `task_state` | 初始 needs_review；AI 评估后可 completed/in_progress/blocked/not_started/skip |
| `assessment_reason` | AI 判定状态的具体依据；needs_review 时可 null，其余必须非空 |
| `start_date` | 首次明确相关证据日期或 null；匹配旧任务后保留已有日期 |
| `planned_end_date` | 用户提供的计划完成日期，可 null |
| `completed_date` | 目标实际达成日期；completed 时必填，不能拿扫描日猜 |
| `source_session_keys` | claude:/codex:/dsh:/wiscode:/namiwork: 来源，可合并多个 |
| `context_requests` | 之前日期的请求，仅供理解目标，不是当天产出 |
| `evidence` | 当天事实材料 |
| `summary` | AI 整理的实际推进；不复制聊天长文 |

`evidence` 包含数组：`human_requests`、`decisions`、`file_changes`、`tests`、`commits`、`assistant_messages`、`tool_actions`。非编码工作可依赖明确结论、产出和决策，不要求伪造代码测试。

证据类型：

- `verified_change`：同段存在落地与测试通过记录，只说明有这些证据，仍须核对关联和目标范围。
- `landed_unverified`：有落地记录，尚无充分验证。
- `recorded`：存在可见结论、决策或工具活动，需 AI 核实其工作价值。
- `attempted_unconfirmed`：存在未确认或失败尝试，是否仍阻塞由 AI 结合后续证据判断。
- `discussion_only`：仅有诉求，需判断是否已形成实际推进或只是待办安排。

## 整合与状态

构建器不判断语义目标闭环，默认全部 needs_review。它按请求段组织原始证据；跨会话合并由 AI 在读取原始任务之后完成。

1. 只匹配所有年度的 `计划中.md`；复用同项目同目标的 task_id。旧记录首次整合时分配固定标识，此后重命名或换会话也保留。
2. 将同目标多候选的来源、事实和进展合并。不能把 workstream_id、用户消息行号或会话 ID 当长期任务身份。
3. AI 对照目标、交付物、验收和剩余范围判状态并填理由；不能把某个 passed 直接变成 completed。
4. 需求/设计等目标有明确结果时也可完成；调研、研究和工具选型候选用 skip，不写入任务或日报；只有未执行安排时用 not_started；无实质工作用 skip；确实受阻用 blocked。
5. AI 无法确认时保持 needs_review，集中给用户决定。状态判断不确定不等于任务阻塞。
6. 保留先失败后成功的原始证据，根据最终结果判断。无法归属的跨项目信息列作待确认，不能复制成多个项目的同一成果。
7. 同目标跨日更新原任务，同日进展合并；确认后先写《计划中》并回读，再据任务中 scan_date 的进展生成日报。handoff 只交接给任务整理，不直接充当正式日报数据源。

## 日期和校验

开始日期只能取属于该目标的首次证据，构建器提供当前段的最早观察日期，不保证就是全目标最初开始日；AI 结合上下文和原记录修正。没有计划日期不阻止写入；开始和完成日期缺乏依据时询问，不猜。

校验器检查版本、字段、日期、状态和理由，不证明 AI 语义判断正确。用 `handoff.mjs REVIEWED-HANDOFF.json --validate` 校验整理稿；needs_review 在预览阶段允许，正式写入前必须解决或跳过相关候选。

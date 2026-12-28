# 多宿主会话记录结构

本参考定义 `scripts/scan_sessions.mjs` 的确定性解析契约。扫描器只提取证据，不判断业务任务是否真正完成。输出 schema 为 `session-scan/v2`。

默认 `scan.scope = all`，收集五宿主的工作候选，AI 根据用户目标及实质推进筛选内容；需求、设计和普通文档不因缺少开发信号丢弃；AI 整理时排除调研、研究和工具选型，不纳入任务或日报。

## 目录发现

### Claude Code

```text
~/.claude/projects/<project-slug>/<session-id>.jsonl
```

只读取 project 目录根级 `*.jsonl`。`<session-id>/subagents/agent-*.jsonl` 正文不并入主会话，仅读取可用 metadata，避免重复统计。

### Codex

```text
~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl
```

递归发现 Codex sessions root 下的 JSONL。默认不读取 `~/.codex/archived_sessions`；用户可将其他目录显式作为 `--codex-sessions-root`。

### DeepSeek Harness

```text
~/.dsh/sessions/<project-dir>/<session-dir>/session[.v<N>].jsonl[.zstd]
```

只在 project 目录下直接、按文件名模式 `session[.v<N>].jsonl[.zstd]` 发现会话文件：DSH 会随格式演进给会话文件加版本号（如 `session.v4.jsonl.zstd`），同一 session 目录存在多个候选时取「版本号最高、同版本压缩优先」的一个。`.jsonl.zstd` 是标准 Zstandard 帧拼接（首帧只含 header 行，其后为追加帧）；读取时逐帧解压后合并为逻辑 JSONL。一个 root 只属于一种编码，发现时优先识别 `.jsonl.zstd`，否则回落到 `.jsonl`。

### WisCode

```text
~/.wiscode/codex-agents/sessions/YYYY/MM/DD/rollout-*.jsonl
```

递归发现 WisCode sessions root 下的 JSONL。rollout 行结构与 Codex 同构（`timestamp/type/payload`），按 `wiscode` 宿主解析并复用 Codex 的 metadata、消息与工具规范化。

### Namiwork

```text
~/.namiwork/projects/<project-id>/sessions/<uid>/<session-uuid>.jsonl
```

会话按 project-id 和 uid 分层存放。项目名称从 `<projects-root>/<uid>/projects.json` 读取；缺失或损坏时回退 project-id。header 的 `cwd` 指向内置 nmcore 运行时（如 `.../bundled-nmcore/win32-x64`），不代表用户项目，因此不用于项目归类。

CLI 默认发现五个支持宿主；`--host` 或显式路径可以限定范围。缺失的默认目录直接跳过。用户显式指定但不存在的目录属于参数错误。

## 会话标识

- Claude Code：使用 envelope 顶层 `sessionId`。
- Codex：优先使用重复 `session_meta.payload.session_id`，其次 `payload.id`，最后使用文件名中的 UUID。
- WisCode：沿用 Codex 的 `session_meta` 元数据规则。
- DeepSeek Harness：使用 header 行顶层 `id`。
- Namiwork：使用 header `type=session` 的 `id`；缺失 header 时使用文件名去 `.jsonl` 作为回退，并保留首条消息。
- 分组键为 `session_key = <host>:<session_id>`，不能只按裸 session ID 合并。
- 每个 source 与 session 都保留 `host: claude | codex | dsh | wiscode | namiwork`。
- 使用 JSONL 行序保持单文件因果关系，不按 timestamp 重排。

## 本地日期

默认北京时间 `+08:00`。此前最多20条真实请求放入 `context_requests` 并标记 `context_only`；超出数量记录 `context_requests_omitted`，需要时只读补上下文。上下文不算当天产出。

当天返回的跨日工具结果纳入当天，动作上保留 `started_before_date`；可见 Assistant 内容只取当天片段，避免混入未来结论。

将每条 ISO 8601 `timestamp` 转到指定时区，再比较本地日期；DeepSeek Harness 的 `time` 与 Namiwork 回退使用的 `message.timestamp` 是整数毫秒 Unix epoch，直接当作 UTC 时刻转换。不要使用 UTC 日期、文件修改日期或会话开始日期代替逐条筛选。

## Claude Code 适配

### 真实用户消息

主判据：

```text
type == "user"
origin.kind == "human"
isMeta != true
```

过滤 tool result、system reminder、Skill 正文、task notification、local command caveat/stdout、Request interrupted 和子代理复制 prompt。包装与真实文本同记录时只删除已知包装，保留剩余文本。

### Assistant 与工具

- 用 `sessionId + message.id` 聚合 assistant fragment。
- 只拼接 `text`，只统计 thinking 数量，不输出 thinking 内容。
- 工具调用来自 `tool_use`；结果来自 `tool_result`。
- 始终用 `tool_use.id == tool_result.tool_use_id` 关联。
- AskUserQuestion 优先读取 `toolUseResult.answers`，再读取 result 中的结构化 answers 或文本。

## Codex 适配

Codex envelope 形如：

```json
{"timestamp":"...","type":"...","payload":{}}
```

### Metadata

重复的 `session_meta` 视为同一会话快照，提取 session ID、cwd 和 `git.branch`。`turn_context` 与 `thread_settings_applied` 的 approval 字段只表示配置，不自动生成用户决策。

### 用户和 Assistant 消息

- `response_item/message(role=user)` 是规范用户消息源。
- `response_item/message(role=assistant)` 是规范可见 Assistant 消息源。
- `role=developer` 不算用户消息。
- 相邻或小窗口内文本完全相同的 `event_msg/user_message`、`event_msg/agent_message` 视为 UI 双写并去重；找不到对应 response item 时保留为 fallback。
- `response_item/reasoning` 与 `event_msg/agent_reasoning` 只计数，不输出 summary、encrypted content 或 reasoning 文本。
- `event_msg/task_complete.last_agent_message` 不再生成第三份 Assistant 消息。

### Function 与 custom tool

- `response_item/function_call.arguments` 是 JSON 字符串，最佳努力解析；保留不能解析的 raw 值。
- `function_call_output` 通过 `call_id` 关联，output 支持 string 或 `[{type,text}]`。
- `shell_command`、`exec_command`（含命名空间前缀）映射为 Shell，读取 `command/cmd` 与 `workdir/cwd`。
- `exec` 中的 JavaScript 工具编排标为 `orchestration`；静态提取 `tools.exec_command(...)`、`tools.shell_command(...)` 与 `tools.apply_patch(...)` 子调用，保留独立调用 ID 和原调用关联。纯 Shell 文本保留原分类。
- 子命令只读取可静态确认的字符串/对象参数，不执行 transcript 代码，不从注释、字符串示例或嵌套程序正文提取工具调用。
- 只对完整顺序输出或带明确 `i` 的并行结果分别配对；用子调用退出码判断，包装器完成不证明子进程成功。仍在运行、动态参数、缺失或歧义结果保留未知/未确认，不推断测试通过。 后续 `write_stdin` 返回终态时按 `session_id` 关联原命令，避免把轮询当成新的测试。
- Shell 分类依据实际命令位置，字符串、文档与 here-string 中的测试或提交字样不构成执行证据。
- `request_user_input` 映射为问题/决策；委派类函数映射为 delegation。
- 未识别的 function/custom tool 保留为 `other`，不得导致扫描失败。

### Patch

`event_msg/patch_apply_end` 通过 `call_id` 与 custom call 关联。以 `success/status` 判定结果，按 `changes` map 生成文件修改证据；不能仅依赖 custom call 的 completed 状态。

## WisCode 适配

WisCode rollout 与 Codex envelope 同构，使用 `session_meta`、`response_item`、`event_msg`；`originator` 可为 `wiscode`。扫描器复用 Codex 的 metadata、消息去重、reasoning 隐藏、`function_call`/`custom_tool_call` 与 patch 证据规则，仅宿主标为 `wiscode`。

## DeepSeek Harness 适配

DeepSeek Harness envelope 形如：

```json
{"type":"...","seq":0,"time":1787054391074,"data":{}}
```

`time` 是整数毫秒 Unix epoch。第一条逻辑行是 header：`{ "type": "session", "version", "id", "createdAt", "cwd", "delegationDepth" }`；header 的 `id` 是会话 ID，`cwd` 是项目归属。子代理会话用 `origin`、`parentSession`、`delegationDepth` 标记，作为普通会话读取。

### 消息与思考

- `user/message` 且 `data.source.kind === "user"` 是真实用户消息，`data.id` 作为 uuid。
- `assistant/message` 是可见 Assistant 消息；`data.message.content` 中的 `reasoning` 块映射为 thinking（只计数不输出），`tool-call` 块忽略（工具调用来自独立事件）。
- `assistant/chunk` 及打包行（`text-chunks`/`reasoning-chunks`/`tool-call-chunks`）是流式增量，与 `assistant/message` 重复，读取时跳过不重建。
- `agent/inbox/spliced`、`request/header`、`request/context`、`approval/*`、`permission/preset`、`sandbox/mode`、`turn/*`、`step/*` 等为元数据，不生成用户或 Assistant 消息。

### 工具与 run_code 派发

- 顶层 `tool/call` 的 `name` 恒为 `run_code`（DSH 只暴露一个直接工具）；其 `arguments` 是 JSON 字符串，仅保留 `description`。`tool/result` 通过 `data.message.source.callId` 关联。
- 真实子工具来自 `tool/code-dispatch-start`（调用）与 `tool/code-dispatch`（结果），以 `subCallId` 配对；二者都携带 `name`、`arguments`（已是对象），结果额外带 `isError` 与 `content`。
- 子工具名映射到扫描器工具类别：`read/glob/grep/read_image/find_dsh_plugin` → read，`write` → file_write，`edit` → file_edit，`pwsh` → 按 `command` 归类为 shell/test/commit，`todo_write` → task_tracking，`ask_user_question` → question，`subagent/subagent_fork/workflow/ralph` → delegation，`skill` → skill_control，`run_code` → other。

### Zstandard 编码

- 每个 `.jsonl.zstd` 是标准 Zstandard 帧拼接，首帧只含 header 行。读取时按帧魔数 `0xFD2FB528` 切分后逐帧 `zstdDecompressSync` 解压。
- Node 运行时缺少 `node:zlib` 的 zstd 支持时，跳过该文件并报告 `dsh-zstd-unavailable`；未压缩的 `session.jsonl` 不受影响。

## Namiwork 适配

Namiwork envelope 形如：

```json
{"type":"message","timestamp":"...","message":{"role":"user|assistant|toolResult","content":[]}}
```

- 首行 `type=session` 提供会话 `id` 和 `sessionKey`；读取时消费 header，不产出消息。header 的 `cwd` 是 bundled nmcore 运行时路径，不作为项目路径；缺失 header 时按文件名回退 session id，且不丢弃首条 message。
- 后续 `type=message` 的 `message.role=user` 是真实用户消息；`assistant` 是可见 Assistant 消息；`toolResult` 通过 `message.toolCallId` 与 `toolCall.id` 关联，`isError` 作为结果状态。
- assistant content 的 `text` 输出为可见文本，`thinking` 只计数不输出正文，`toolCall` 映射为 `tool_use`（`arguments` 为输入），`task_guide` / `omitFromModelContext` 块忽略。
- 时间优先使用外层 ISO `timestamp`；缺少时回退 `message.timestamp` 的 Unix 毫秒时间戳。
- 项目分组使用 `<project-id>` 与 `projects.json` 名称，作为 `project_slug` 回退；不以 bundled `cwd` 归类。

## 结果状态

- `success`：结构化状态明确成功，或输出明确显示 exit code 0。
- `error`：错误标记、失败状态或非零 exit code。
- `unknown`：存在结果，但没有足够信息判定成败。
- `missing`：没有配对结果。
- `outside_date_window`：调用在目标日期，结果在日期外。

缺失或 unknown 不等同扫描器失败，也不得升级为成功。

## 项目归类

优先使用目标日期内的 session cwd，再使用工具 input 中的 `cwd/workdir`。Claude project slug 只作 fallback。外部文件修改进入 `external_path_evidence`，不自动创建新项目。

Namiwork 的 bundled `cwd` 不参与归类；没有可用绝对路径时，使用 `projects.json` 提供的项目名作为 `slug:<项目名>` fallback。

项目索引使用 `session_keys` 表达多宿主会话；`session_ids` 仅作兼容信息。
同一会话的 `cwd`、`workdir` 和 `file_changes` 路径先按路径包含关系归一到最上层 canonical root，子目录不单独提升为项目。

## 兼容的开发范围过滤（仅 --scope development）

会话在证据构建后、项目归类前判定。以下任一信号可保留会话：

- 源码、开发配置、插件/技能文件或常见仓库文件路径；
- 文件编辑、测试、构建、lint、Git 或常见开发命令；
- LSP、CodeGraph 等代码导航工具；
- 用户诉求或委派/确认输入中明确的开发语义；研究、采购、硬件选型、生活和媒体能力清单只有同时包含明确开发动作时才保留。Assistant 可见结论只能补充已命中的主题，不能单独把研究或生活会话提升为开发会话；研究性回答也不作为开发主题正文。

普通文档、图片/音视频、旅行生活问答和通用写作不会仅因发生在某个 cwd 下而视为开发工作。输出诊断记录 `sessions_examined`、`sessions_filtered_non_development` 和最终 `sessions_matched`；保留会话的 `diagnostics.development_signals` 记录命中的确定性信号。

## 派生证据

- `file_changes`：Write/Edit/NotebookEdit/Codex patch 的成功、失败或未确认状态；Codex `exec` 的静态补丁子调用保留补丁路径及对应结果，参数动态或路径未知时保留 `path: null`，结果无法配对时标为未确认。
- `tests`：识别测试、构建和 lint 命令及 exit code。
- `commits`：只有实际 commit 命令才算提交动作。
- `task_tracking`：记录任务状态，但 `proves_implementation=false`。
- `subagents`：Claude Code 只输出 metadata；Codex、WisCode 和 Namiwork 当前不递归合并子线程正文。

`git log`、`git show` 只证明观察到提交，不证明该会话创建了提交。

## 隐私和输出

- 递归脱敏 token、secret、password、authorization、cookie、credential、api_key、private_key 等结构化键。
- 对用户文本、Assistant 文本、命令和 result 做最佳努力自由文本脱敏。
- 不输出 thinking/reasoning 内容。
- 截断大型文本并记录原字符数。
- malformed JSONL 只记录路径、行号和错误，不复制原始行。
- 输出 UTF-8、稳定键序的 JSON。

# 多宿主会话记录结构

本参考定义 `scripts/scan_sessions.mjs` 的确定性解析契约。扫描器只提取证据，不判断业务任务是否真正完成。输出 schema 为 `session-scan/v2`。

默认 `scan.scope = development`，只输出具有确定性开发信号的会话；显式 `--scope all` 才保留当天全部匹配会话。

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

CLI 要求 `--host` 或显式会话目录，不默认选择宿主。缺失的默认目录直接跳过。用户显式指定但不存在的目录属于参数错误。

## 会话标识

- Claude Code：使用 envelope 顶层 `sessionId`。
- Codex：优先使用重复 `session_meta.payload.session_id`，其次 `payload.id`，最后使用文件名中的 UUID。
- DeepSeek Harness：使用 header 行顶层 `id`。
- pi：使用 session header 行顶层 `id`，默认目录为 `~/.pi/agent/sessions/`，可由 `PI_CODING_AGENT_SESSION_DIR`、`PI_CODING_AGENT_DIR/sessions` 或 `--pi-sessions-root` 覆盖。
- 分组键为 `session_key = <host>:<session_id>`，不能只按裸 session ID 合并。
- 每个 source 与 session 都保留 `host: claude | codex | dsh | pi`。
- 使用 JSONL 行序保持单文件因果关系，不按 timestamp 重排。

## 本地日期

将每条 ISO 8601 `timestamp` 转到指定时区，再比较本地日期；DeepSeek Harness 的 `time` 是整数毫秒 Unix epoch，直接当作 UTC 时刻转换。不要使用 UTC 日期、文件修改日期或会话开始日期代替逐条筛选。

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
- `shell_command`、`exec_command` 映射为 Shell，读取其 `command` 与 `workdir/cwd`。
- `custom_tool_call(name=exec)` 映射为 Shell，opaque input 作为 command 文本。
- `request_user_input` 映射为问题/决策；委派类函数映射为 delegation。
- 未识别的 function/custom tool 保留为 `other`，不得导致扫描失败。

### Patch

`event_msg/patch_apply_end` 通过 `call_id` 与 custom call 关联。以 `success/status` 判定结果，按 `changes` map 生成文件修改证据；不能仅依赖 custom call 的 completed 状态。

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

## pi 适配

pi session 文件是 JSONL，首行 header 为 `{ "type": "session", "version", "id", "timestamp", "cwd" }`。后续 `message` 行携带 `id`、`timestamp` 和 `message`，`message.role` 可以是 `user`、`assistant`、`toolResult` 或 `bashExecution`。

- `role: user` → 真实用户消息；`role: assistant` → 可见 Assistant 消息，其中 `text` 块拼接到 `assistant_visible_messages`，`thinking`/`reasoning` 只计数不输出。
- assistant content 中的 `toolCall` 块映射为 `tool_use`，以块 `id` 与 `toolResult.message.toolCallId` 配对；`toolResult.isError` 映射为错误状态。
- `bashExecution` 作为独立结果，带 `toolCallId`、`output`、`exitCode`、`cancelled`；非零 exit code 标记 error，cancelled 标记 unknown。
- header 顶点 `id` 是会话 ID，`cwd` 是项目归属；header 之外的文件名 UUID 仅作 fallback。
- 未知 entry type、未知 version 不崩溃，只作为 metadata 忽略；scanner 从不写回 session 文件。

pi 是会话来源，不是插件运行宿主；本仓库统一以 Codex 为运行与发布宿主。

## 结果状态

- `success`：结构化状态明确成功，或输出明确显示 exit code 0。
- `error`：错误标记、失败状态或非零 exit code。
- `unknown`：存在结果，但没有足够信息判定成败。
- `missing`：没有配对结果。
- `outside_date_window`：调用在目标日期，结果在日期外。

缺失或 unknown 不等同扫描器失败，也不得升级为成功。

## 项目归类

优先使用目标日期内的 session cwd，再使用工具 input 中的 `cwd/workdir`。Claude project slug 只作 fallback。外部文件修改进入 `external_path_evidence`，不自动创建新项目。

项目索引使用 `session_keys` 表达多宿主会话；`session_ids` 仅作兼容信息。
同一会话的 `cwd`、`workdir` 和 `file_changes` 路径先按路径包含关系归一到最上层 canonical root，子目录不单独提升为项目。

## 开发范围过滤

会话在证据构建后、项目归类前判定。以下任一信号可保留会话：

- 源码、开发配置、插件/技能文件或常见仓库文件路径；
- 文件编辑、测试、构建、lint、Git 或常见开发命令；
- LSP、CodeGraph 等代码导航工具；
- 用户诉求或委派/确认输入中明确的开发语义；研究、采购、硬件选型、生活和媒体能力清单只有同时包含明确开发动作时才保留。Assistant 可见结论只能补充已命中的主题，不能单独把研究或生活会话提升为开发会话；研究性回答也不作为开发主题正文。

普通文档、图片/音视频、旅行生活问答和通用写作不会仅因发生在某个 cwd 下而视为开发工作。输出诊断记录 `sessions_examined`、`sessions_filtered_non_development` 和最终 `sessions_matched`；保留会话的 `diagnostics.development_signals` 记录命中的确定性信号。

## 派生证据

- `file_changes`：Write/Edit/NotebookEdit/Codex patch 的成功、失败或未确认状态；Codex `exec` 包装中明确调用 `tools.apply_patch(...)` 时也记录为文件编辑证据（路径未知时保留 `path: null`）。
- `tests`：识别测试、构建和 lint 命令及 exit code。
- `commits`：只有实际 commit 命令才算提交动作。
- `task_tracking`：记录任务状态，但 `proves_implementation=false`。
- `subagents`：Claude Code 只输出 metadata；Codex 当前不递归合并子线程正文。

`git log`、`git show` 只证明观察到提交，不证明该会话创建了提交。

## 隐私和输出

- 递归脱敏 token、secret、password、authorization、cookie、credential、api_key、private_key 等结构化键。
- 对用户文本、Assistant 文本、命令和 result 做最佳努力自由文本脱敏。
- 不输出 thinking/reasoning 内容。
- 截断大型文本并记录原字符数。
- malformed JSONL 只记录路径、行号和错误，不复制原始行。
- 输出 UTF-8、稳定键序的 JSON。

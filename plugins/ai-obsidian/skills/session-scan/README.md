# Session Scan

收集 Claude Code、Codex、DeepSeek Harness、WisCode、Namiwork 的本地会话工作证据，支持编码、需求、设计、文档和排障。默认按北京时间自然日扫描五个可用来源，由 AI 整理实质推进。

## 使用

```text
$ai-obsidian:session-scan

扫描今天的工作记录，整合已有任务并生成日报，先预览。
```

脚本可独立运行：

```bash
node "<skill-base-dir>/scripts/scan_sessions.mjs" --date YYYY-MM-DD
```

默认五宿主、`+08:00`、`--scope all`；可用 `--host codex`、`--host wiscode`、`--host namiwork` 等限定来源，或显式指定对应会话根目录。缺失默认目录跳过，显式错误路径报错。DSH 压缩格式需要 Node 的 zstd 支持，缺失时报告诊断。Namiwork 项目名优先读取 `projects.json`，缺失时回退 project-id。

脚本保留候选材料，AI 排除闲聊和无实际推进内容；需要兼容的纯开发筛选时可显式使用 `--scope development`。此前请求只用来理解跨日目标，不算当天产出。

## 从工作证据到任务、日报

1. 扫描并核对来源、日期及异常。
2. 构建 handoff v2，保留需求/设计结论、工具记录和跨日上下文，排除调研与工具选型。
3. task-hub 只扫描所有年度的 `计划中.md` 原文，AI 按同项目同目标整合；跨天更新原任务，不重复新建。
4. AI 根据目标达成情况判断状态，无法确定时询问；有通过的局部测试不代表整个任务完成。
5. 先预览整理后的任务及其派生日报草稿；确认后 task-hub 先写《计划中》并回读，再据任务当天进展生成日报。同日任务进展整合成一条、日报替换当天段落，不直接拿扫描结果绕过任务库生成正式日报。

默认仅聊天展示；用户要求时才保存原始 JSON。不会自动归档，扫描脚本不写任务库。

## 交接工具

```bash
node "<skill-base-dir>/scripts/handoff.mjs" EVIDENCE.json
node "<skill-base-dir>/scripts/handoff.mjs" REVIEWED-HANDOFF.json --validate
```

构建器初始状态为 `needs_review`，由 AI 在目标匹配后评估；计划日期可空。字段见 [handoff-schema.md](references/handoff-schema.md)，完整流程见 [SKILL.md](SKILL.md)。

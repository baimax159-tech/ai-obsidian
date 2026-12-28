#!/usr/bin/env node
/** Read Claude Code, Codex, DeepSeek Harness, WisCode and Namiwork transcripts and emit evidence-oriented JSON. */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import zlib from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
import { nestedCalls, nestedResults, shellCommands } from "./nested-tools.mjs";

export const SCHEMA_VERSION = "session-scan/v2";
export const REDACTED = "<redacted>";
export const DSH_SESSION_FILE = "session.jsonl";
export const DSH_SESSION_ZSTD_FILE = "session.jsonl.zstd";
// DeepSeek Harness versions its session file name as the format evolves (for example session.v4.jsonl.zstd).
export const DSH_SESSION_FILE_PATTERN = /^session(?:\.v(\d+))?\.jsonl(\.zstd)?$/;
export const DSH_CHUNK_ROW_TYPES = new Set(["text-chunks", "reasoning-chunks", "tool-call-chunks"]);
export const DSH_ZSTD_MAGIC = 4247762216; // 0xFD2FB528 little-endian
export const DSH_HAS_ZSTD = typeof zlib.zstdDecompressSync === "function";
export const SENSITIVE_KEY = /(?:token|secret|password|authorization|cookie|credential|api[_-]?key|private[_-]?key)/i;
export const FIXED_OFFSET = /^([+-])(\d{2}):(\d{2})$/;
export const TEXT_REDACTIONS = [
  [/(\bauthorization\s*:\s*)[^\r\n]+/gim, "$1<redacted>"],
  [/(\bcookie\s*:\s*)[^\r\n]+/gim, "$1<redacted>"],
  [/(bearer\s+)[A-Za-z0-9._~+/-]+/gi, "$1<redacted>"],
  [
    /((?:["']?)(?:token|secret|password|authorization|cookie|credential|api[_-]?key|private[_-]?key)(?:["']?)\s*[:=]\s*)(["'])(.*?)\2/gi,
    "$1$2<redacted>$2",
  ],
  [
    /(\b(?:token|secret|password|authorization|cookie|credential|api[_-]?key|private[_-]?key)\b\s*[:=]\s*)([^\s,;]+)/gi,
    "$1<redacted>",
  ],
  [
    /(--(?:token|secret|password|authorization|cookie|credential|api[_-]?key|private[_-]?key)(?:=|\s+))(["'])(.*?)\2/gi,
    "$1$2<redacted>$2",
  ],
  [
    /(--(?:token|secret|password|authorization|cookie|credential|api[_-]?key|private[_-]?key)(?:=|\s+))([^\s]+)/gi,
    "$1<redacted>",
  ],
  [
    /([?&](?:token|secret|password|authorization|cookie|credential|api[_-]?key|private[_-]?key)=)([^&#\s]+)/gi,
    "$1<redacted>",
  ],
  [/(https?:\/\/[^:/\s]+:)([^@/\s]+)(@)/gi, "$1<redacted>$3"],
];
export const PRIVATE_KEY_BLOCK = /-----BEGIN [^-]*PRIVATE KEY-----.*?-----END [^-]*PRIVATE KEY-----/gs;
export const NOISE_BLOCKS = [
  "system-reminder",
  "local-command-caveat",
  "local-command-stdout",
  "task-notification",
  "environment_context",
];
export const NOISE_PREFIXES = [
  "Base directory for this skill:",
  "Skill /",
  "[Request interrupted by user",
];
export const INSTRUCTION_BLOCK_PATTERNS = [
  /(?:^|\n)#\s*AGENTS\.md instructions(?:\s+for [^\r\n]*)?\r?\n\s*<INSTRUCTIONS>[\s\S]*?<\/INSTRUCTIONS>/gi,
];
export const USEFUL_INPUT_KEYS = new Set([
  "file_path",
  "path",
  "command",
  "pattern",
  "query",
  "description",
  "cwd",
  "workdir",
  "session_id",
  "taskId",
  "task_id",
  "status",
  "skill",
  "args",
  "questions",
  "subagent_type",
  "run_in_background",
  "output_mode",
  "glob",
]);
export const TEST_PATTERNS = [
  "node --test",
  "go test",
  "pytest",
  "python -m unittest",
  "npm test",
  "npm run test",
  "pnpm test",
  "yarn test",
  "cargo test",
  "mvn test",
  "gradle test",
  "golangci-lint",
  "go build",
];
export const DEVELOPMENT_CODE_EXTENSIONS = new Set([
  ".c", ".cc", ".clj", ".cljs", ".cljc", ".cpp", ".cs", ".css", ".cxx", ".dart", ".ex", ".exs",
  ".fs", ".fsx", ".go", ".gql", ".graphql", ".groovy", ".h", ".hpp", ".hrl", ".html", ".java",
  ".js", ".jsx", ".kt", ".kts", ".lua", ".mjs", ".nix", ".php", ".proto", ".ps1", ".py", ".pyi",
  ".r", ".rb", ".rs", ".sass", ".scala", ".scss", ".sh", ".sol", ".sql", ".svelte", ".swift",
  ".tf", ".thrift", ".ts", ".tsx", ".vue", ".wasm", ".wat", ".zig", ".zsh",
]);
export const DEVELOPMENT_CONFIG_EXTENSIONS = new Set([
  ".conf", ".env", ".hcl", ".ini", ".json", ".jsonc", ".properties", ".toml", ".xml", ".yaml", ".yml",
]);
export const DEVELOPMENT_FILE_NAMES = new Set([
  ".dockerignore", ".editorconfig", ".gitattributes", ".gitignore", ".gitmodules", ".npmrc", ".nvmrc",
  "agents.md", "build.gradle", "build.gradle.kts", "cargo.lock", "cargo.toml", "changelog.md", "claude.md",
  "cmakelists.txt", "composer.json", "deno.json", "deno.jsonc", "docker-compose.yml", "docker-compose.yaml",
  "dockerfile", "eslint.config.js", "eslint.config.mjs", "gemfile", "go.mod", "go.sum", "gradle.properties",
  "gradlew", "gradlew.bat", "jest.config.js", "jest.config.ts", "makefile", "marketplace.json", "package-lock.json",
  "package.json", "pipfile", "plugin.json", "pnpm-lock.yaml", "pom.xml", "pyproject.toml", "readme.md",
  "requirements.txt", "setup.cfg", "setup.py", "skill.md", "tsconfig.json", "vite.config.js", "vite.config.ts",
  "vitest.config.js", "vitest.config.ts", "webpack.config.js", "webpack.config.ts", "yarn.lock",
]);
export const DEVELOPMENT_PATH_SEGMENTS = new Set([
  ".agents", ".claude", ".codex", ".github", "api", "app", "client", "config", "configs", "lib", "plugins",
  "scripts", "server", "skills", "spec", "specs", "src", "test", "tests",
]);
export const DEVELOPMENT_TEXT = /(?:代码|编码|编程|源码|程序|函数|方法|接口|前端|后端|服务端|客户端|数据库|脚本|配置文件|依赖|编译|构建|单元测试|集成测试|测试用例|重构|调试|排查|修复|缺陷|漏洞|仓库|分支|提交|合并请求|拉取请求|部署|容器|插件|命令行|架构|模块|组件|算法|数据结构|数据模型|中间件|微服务|技术方案|网页|网站|应用程序|开发(?:相关|环境|工具|流程|工作|任务|项目|功能|文档|规范|计划|者)|实现(?:功能|接口|模块|逻辑)|新增(?:功能|接口|模块)|修改(?:功能|接口|模块|逻辑))|\b(?:algorithm|api|architecture|backend|branch|bug|build|class|cli|code|coding|commit|compile|component|config(?:uration)?|container|data model|data structure|database|debug|dependency|deploy|docker|endpoint|fix|frontend|function|integration tests?|interface|merge request|method|microservice|middleware|migration|module|plugin|program(?:ming)?|pull request|refactor|repo(?:sitory)?|schema|script|sdk|source|sql|technical design|test cases?|unit tests?)\b/iu;
export const NON_DEVELOPMENT_TEXT = /(?:调研|研究|旅行|旅游|行程|生活问答|天气|菜谱|推荐|比较|申请|免费(?:服务器|资源|额度)?|文案|视频|音视频|转链|报价|选购|采购|商品|链接|性价比|电脑|硬件|设备|云服务器|云厂商|方案(?:一|二)?|\b(?:research|recommend(?:ation)?|compare|comparison|free server|cloud provider|video processing|copywriting|purchase|pricing|travel|lifestyle|product link|value for money|computer hardware)\b)/iu;
export const DEVELOPMENT_ACTION_TEXT = /(?:修复|修改|实现|新增|重构|调试|排查|测试|构建|编译|部署|安装|配置|迁移|提交|合并|发布|升级|开发|设计|技术方案|添加|删除|移除|重命名|编写(?:代码|脚本)|(?:写|改)代码|(?:写|改)脚本|运行(?:测试|命令))/iu;
const HARDWARE_RECOMMENDATION_TEXT = /(?:商品|链接|性价比|电脑|硬件|设备|云服务器|云厂商|\b(?:mac(?:\s+mini)?|gpu|cpu|computer hardware|product link|value for money)\b)/iu;
const STRONG_DEVELOPMENT_ACTION_TEXT = /(?:修复|修改|实现|新增|重构|调试|排查|测试|构建|编译|迁移|提交|合并|发布|升级|开发|设计|技术方案|添加|删除|移除|重命名|编写(?:代码|脚本)|(?:写|改)代码|(?:写|改)脚本|运行(?:测试|命令)|部署(?:脚本|服务|应用|模块|环境|项目)|配置(?:开发|运行|测试|构建|服务|模块|脚本|项目|环境)|安装(?:依赖|软件|服务|模块|工具|环境))/iu;
export const DEVELOPMENT_COMMAND = /(?:^|[\s;&|])(?:bash|bun|cargo|cmake|deno|docker|dotnet|eslint|git|go|golangci-lint|gradle|gradlew|java|javac|make|mvn|node|npm|npx|php|pnpm|powershell|prettier|psql|pwsh|py|pytest|python|ruby|sh|terraform|tsc|vite|vitest|webpack|yarn)(?:$|\s)/i;

function namiText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(isMapping)
    .map((block) => typeof block.text === "string" ? block.text : "")
    .filter(Boolean)
    .join("\n");
}

const HELP = `usage: scan_sessions.mjs [-h] --date DATE [--timezone TIMEZONE_NAME]
                         [--claude-projects-root ROOT | --claude-session-root ROOT]
                         [--codex-sessions-root ROOT]
                         [--dsh-sessions-root ROOT]
                         [--wiscode-sessions-root ROOT]
                         [--namiwork-sessions-root ROOT]
                         [--host HOST]
                         [--scope {development,all}]
                         [--output OUTPUT] [--force]
                         [--max-text-chars MAX_TEXT_CHARS]

Scan Claude Code, Codex, DeepSeek Harness, WisCode and Namiwork transcripts for work evidence.

options:
  -h, --help            show this help message and exit
  --date DATE           Local date: YYYY-MM-DD
  --timezone TIMEZONE_NAME
                        IANA timezone or fixed offset such as +08:00; defaults
                        to +08:00 (Beijing time)
  --claude-projects-root ROOT, --projects-root ROOT
                        Claude projects root; repeatable
  --claude-session-root ROOT, --session-root ROOT
                        One Claude project transcript directory; repeatable
  --codex-sessions-root ROOT
                        Codex sessions root; repeatable and recursively scanned
  --dsh-sessions-root ROOT
                        DeepSeek Harness sessions root (usually ~/.dsh/sessions);
                        repeatable
  --wiscode-sessions-root ROOT
                        WisCode sessions root (usually ~/.wiscode/codex-agents/sessions);
                        repeatable and recursively scanned
  --namiwork-sessions-root ROOT
                        Namiwork projects root (usually ~/.namiwork/projects);
                        repeatable; scans <project-id>/sessions/<uid>/*.jsonl
  --host HOST            Host to scan: codex, claude, dsh, wiscode or namiwork;
                         repeatable. Defaults to all five; explicit roots select their hosts.
  --scope {development,all}
                        Retain all work candidates (default), or explicitly select
                        development-related sessions only
  --output OUTPUT       Optional new UTF-8 JSON output path
  --force               Allow replacing an existing output file
  --max-text-chars MAX_TEXT_CHARS
                        Maximum characters retained per free-text evidence
                        field
`;

export function buildParser() {
  return {
    description: "Scan Claude Code, Codex, DeepSeek Harness, WisCode and Namiwork transcripts for work evidence.",
    help: HELP,
    parseArgs,
  };
}

export function parseDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new TypeError("date must use YYYY-MM-DD");
  }
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new TypeError("date must use YYYY-MM-DD");
  }
  return value;
}

function systemTimezone() {
  const name = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const resolved = new Intl.DateTimeFormat(undefined, { timeZone: name, timeZoneName: "long" })
    .formatToParts(new Date())
    .find((part) => part.type === "timeZoneName")?.value || name;
  return { name, resolved };
}

function validateIanaTimezone(value) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date(0));
  } catch (error) {
    if (error instanceof RangeError) {
      throw new Error(
        `IANA timezone ${JSON.stringify(value)} is unavailable; install tzdata or use a fixed offset such as +08:00`,
      );
    }
    throw error;
  }
}

export function resolveTimezone(value) {
  if (value == null) {
    const local = systemTimezone();
    return [{ kind: "iana", name: local.name }, local.resolved];
  }

  const match = FIXED_OFFSET.exec(value);
  if (match) {
    const [, sign, hoursText, minutesText] = match;
    const hours = Number(hoursText);
    const minutes = Number(minutesText);
    if (hours > 23 || minutes > 59) {
      throw new Error(`invalid timezone offset: ${value}`);
    }
    const direction = sign === "-" ? -1 : 1;
    return [{ kind: "fixed", name: value, offsetMinutes: direction * (hours * 60 + minutes) }, value];
  }

  validateIanaTimezone(value);
  return [{ kind: "iana", name: value }, value];
}

function expandUser(value) {
  if (value === "~") return os.homedir();
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

export function normalizePath(value) {
  const expanded = expandUser(String(value));
  let resolved = path.resolve(expanded);
  try {
    resolved = fs.realpathSync.native(resolved);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  return resolved.replaceAll("\\", "/");
}

function normcase(value) {
  return process.platform === "win32" ? value.toLowerCase() : value;
}

function sortedDirectoryEntries(root) {
  return fs.readdirSync(root, { withFileTypes: true }).sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  );
}

function addTranscript(discovered, transcript, descriptor) {
  const normalized = normalizePath(transcript);
  discovered.set(normcase(normalized), {
    host: descriptor.host,
    path: normalized,
    session_root: normalizePath(descriptor.sessionRoot),
    project_slug: descriptor.projectSlug ?? null,
    source_kind: descriptor.sourceKind,
  });
}

function discoverCodexFiles(discovered, root, sessionRoot) {
  for (const entry of sortedDirectoryEntries(root)) {
    const candidate = path.join(root, entry.name);
    if (entry.isDirectory()) {
      discoverCodexFiles(discovered, candidate, sessionRoot);
    } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      addTranscript(discovered, candidate, {
        host: "codex",
        sessionRoot,
        sourceKind: "codex-sessions-root",
      });
    }
  }
}

function discoverWiscodeFiles(discovered, root, sessionRoot) {
  for (const entry of sortedDirectoryEntries(root)) {
    const candidate = path.join(root, entry.name);
    if (entry.isDirectory()) {
      discoverWiscodeFiles(discovered, candidate, sessionRoot);
    } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      addTranscript(discovered, candidate, {
        host: "wiscode",
        sessionRoot,
        sourceKind: "wiscode-sessions-root",
      });
    }
  }
}

function dshSessionRank(name) {
  const match = DSH_SESSION_FILE_PATTERN.exec(name);
  const version = Number(match?.[1] ?? 0);
  const compressed = match?.[2] ? 1 : 0;
  return version * 2 + compressed;
}

function discoverDshFiles(discovered, root) {
  // DeepSeek Harness layout: <root>/<project-dir>/<session-dir>/session.jsonl[.zstd]
  for (const projectEntry of sortedDirectoryEntries(root)) {
    if (!projectEntry.isDirectory()) continue;
    const projectDir = path.join(root, projectEntry.name);
    for (const sessionEntry of sortedDirectoryEntries(projectDir)) {
      if (!sessionEntry.isDirectory()) continue;
      const sessionDir = path.join(projectDir, sessionEntry.name);
      const candidates = sortedDirectoryEntries(sessionDir)
        .filter((entry) => entry.isFile() && DSH_SESSION_FILE_PATTERN.test(entry.name))
        .sort((left, right) => dshSessionRank(right.name) - dshSessionRank(left.name));
      if (candidates.length === 0) continue;
      addTranscript(discovered, path.join(sessionDir, candidates[0].name), {
        host: "dsh",
        sessionRoot: projectDir,
        sourceKind: "dsh-sessions-root",
      });
    }
  }
}

function readNamiworkProjectNames(root) {
  const names = new Map();
  for (const entry of sortedDirectoryEntries(root)) {
    if (!entry.isDirectory()) continue;
    const projectsFile = path.join(root, entry.name, "projects.json");
    if (!fs.existsSync(projectsFile) || !fs.statSync(projectsFile).isFile()) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(projectsFile, "utf8"));
      if (!isMapping(parsed)) continue;
      for (const [projectId, project] of Object.entries(parsed)) {
        if (isMapping(project) && typeof project.name === "string" && project.name.trim()) {
          names.set(projectId, project.name.trim());
        }
      }
    } catch {
      // Keep discovery resilient: a damaged projects.json falls back to the project id.
    }
  }
  return names;
}

function discoverNamiworkFiles(discovered, root) {
  // Namiwork layout: <root>/<project-id>/sessions/<uid>/<session-uuid>.jsonl with
  // projects.json and session metadata alongside. Any JSONL session file is read;
  // the parsing contract tolerates header-less message-only files.
  const projectNames = readNamiworkProjectNames(root);
  for (const projectEntry of sortedDirectoryEntries(root)) {
    if (!projectEntry.isDirectory()) continue;
    const projectDir = path.join(root, projectEntry.name);
    const sessionsDir = path.join(projectDir, "sessions");
    if (!fs.existsSync(sessionsDir) || !fs.statSync(sessionsDir).isDirectory()) continue;
    for (const uidEntry of sortedDirectoryEntries(sessionsDir)) {
      if (!uidEntry.isDirectory()) continue;
      const uidDir = path.join(sessionsDir, uidEntry.name);
      for (const fileEntry of sortedDirectoryEntries(uidDir)) {
        if (!fileEntry.isFile() || !fileEntry.name.endsWith(".jsonl")) continue;
        addTranscript(discovered, path.join(uidDir, fileEntry.name), {
          host: "namiwork",
          sessionRoot: projectDir,
          projectSlug: projectNames.get(projectEntry.name) || projectEntry.name,
          sourceKind: "namiwork-sessions-root",
        });
      }
    }
  }
}

export function discoverTranscripts(
  projectsRoots,
  sessionRoots,
  codexSessionsRoots,
  dshSessionsRoots,
  selectedHosts = null,
  wiscodeSessionsRoots = [],
  namiworkSessionsRoots = [],
) {
  const discovered = new Map();
  const explicitHostSelection = selectedHosts != null;
  const allHosts = ["claude", "codex", "dsh", "wiscode", "namiwork"];
  const hosts = explicitHostSelection ? new Set(selectedHosts) : new Set(allHosts);
  const allRootParams = [...(projectsRoots || []), ...(sessionRoots || []), ...(codexSessionsRoots || []),
    ...(dshSessionsRoots || []), ...(wiscodeSessionsRoots || []), ...(namiworkSessionsRoots || [])];
  const noExplicitRoots = allRootParams.length === 0;
  if (noExplicitRoots || explicitHostSelection) {
    const defaultClaudeRoot = path.join(os.homedir(), ".claude", "projects");
    const defaultCodexRoot = path.join(os.homedir(), ".codex", "sessions");
    const defaultDshRoot = path.join(os.homedir(), ".dsh", "sessions");
    const defaultWiscodeRoot = path.join(os.homedir(), ".wiscode", "codex-agents", "sessions");
    const defaultNamiworkRoot = path.join(os.homedir(), ".namiwork", "projects");
    if (hosts.has("claude") && (!projectsRoots || projectsRoots.length === 0) && (!sessionRoots || sessionRoots.length === 0)) {
      projectsRoots = fs.existsSync(defaultClaudeRoot) ? [defaultClaudeRoot] : [];
    }
    if (hosts.has("codex") && (!codexSessionsRoots || codexSessionsRoots.length === 0)) {
      codexSessionsRoots = fs.existsSync(defaultCodexRoot) ? [defaultCodexRoot] : [];
    }
    if (hosts.has("dsh") && (!dshSessionsRoots || dshSessionsRoots.length === 0)) {
      dshSessionsRoots = fs.existsSync(defaultDshRoot) ? [defaultDshRoot] : [];
    }
    if (hosts.has("wiscode") && (!wiscodeSessionsRoots || wiscodeSessionsRoots.length === 0)) {
      wiscodeSessionsRoots = fs.existsSync(defaultWiscodeRoot) ? [defaultWiscodeRoot] : [];
    }
    if (hosts.has("namiwork") && (!namiworkSessionsRoots || namiworkSessionsRoots.length === 0)) {
      namiworkSessionsRoots = fs.existsSync(defaultNamiworkRoot) ? [defaultNamiworkRoot] : [];
    }
  }

  const claudeRoots = [];
  for (const rootValue of projectsRoots || []) {
    const root = expandUser(String(rootValue));
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
      throw new Error(`Claude projects root does not exist: ${rootValue}`);
    }
    for (const child of sortedDirectoryEntries(root)) {
      if (child.isDirectory()) claudeRoots.push([path.join(root, child.name), "projects-root"]);
    }
  }
  for (const rootValue of sessionRoots || []) {
    const root = expandUser(String(rootValue));
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
      throw new Error(`Claude session root does not exist: ${rootValue}`);
    }
    claudeRoots.push([root, "session-root"]);
  }

  for (const [root, sourceKind] of claudeRoots) {
    for (const entry of sortedDirectoryEntries(root)) {
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
      addTranscript(discovered, path.join(root, entry.name), {
        host: "claude",
        sessionRoot: root,
        projectSlug: path.basename(root),
        sourceKind,
      });
    }
  }

  for (const rootValue of codexSessionsRoots || []) {
    const root = expandUser(String(rootValue));
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
      throw new Error(`Codex sessions root does not exist: ${rootValue}`);
    }
    discoverCodexFiles(discovered, root, root);
  }

  for (const rootValue of dshSessionsRoots || []) {
    const root = expandUser(String(rootValue));
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
      throw new Error(`DSH sessions root does not exist: ${rootValue}`);
    }
    discoverDshFiles(discovered, root);
  }

  for (const rootValue of wiscodeSessionsRoots || []) {
    const root = expandUser(String(rootValue));
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
      throw new Error(`WisCode sessions root does not exist: ${rootValue}`);
    }
    discoverWiscodeFiles(discovered, root, root);
  }

  for (const rootValue of namiworkSessionsRoots || []) {
    const root = expandUser(String(rootValue));
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
      throw new Error(`Namiwork sessions root does not exist: ${rootValue}`);
    }
    discoverNamiworkFiles(discovered, root);
  }

  return [...discovered.keys()].sort().map((key) => discovered.get(key));
}

export function parseTimestamp(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return null;
    Object.defineProperty(parsed, "microsecond", {
      value: Math.round((((value % 1000) + 1000) % 1000) * 1000),
    });
    return parsed;
  }
  if (typeof value !== "string" || value.length === 0) return null;
  let candidate = value;
  if (/Z$/i.test(candidate)) candidate = `${candidate.slice(0, -1)}+00:00`;
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
  if (!hasTimezone) candidate = `${candidate}Z`;
  const milliseconds = Date.parse(candidate);
  if (Number.isNaN(milliseconds)) return null;
  const parsed = new Date(milliseconds);
  const fraction = /\.([0-9]+)/.exec(value)?.[1];
  const microsecond = fraction ? Number(fraction.slice(0, 6).padEnd(6, "0")) : 0;
  Object.defineProperty(parsed, "microsecond", { value: microsecond });
  return parsed;
}

function canonicalNumber(value) {
  if (Number.isNaN(value)) return "NaN";
  if (value === Infinity) return "Infinity";
  if (value === -Infinity) return "-Infinity";
  if (Object.is(value, -0)) return "-0.0";
  if (Number.isInteger(value)) return String(value);
  let rendered = String(value);
  if (/e/i.test(rendered)) {
    rendered = rendered.replace(/e([+-]?)(\d+)$/i, (_, sign, digits) => `e${sign || "+"}${digits.padStart(2, "0")}`);
  }
  return rendered;
}

function canonicalStringify(value) {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return canonicalNumber(value);
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(", ")}]`;
  if (isMapping(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}: ${canonicalStringify(value[key])}`).join(", ")}}`;
  }
  return JSON.stringify(String(value));
}

export function jsonSha256(value) {
  return crypto.createHash("sha256").update(canonicalStringify(value), "utf8").digest("hex");
}

export function truncate(text, limit) {
  const chars = [...text];
  if (chars.length <= limit) {
    return { text, truncated: false, original_chars: chars.length };
  }
  return {
    text: chars.slice(0, limit).join("") + "…",
    truncated: true,
    original_chars: chars.length,
  };
}

export function sanitizeText(value) {
  let redacted = value.replace(PRIVATE_KEY_BLOCK, "<redacted-private-key>");
  for (const [pattern, replacement] of TEXT_REDACTIONS) {
    pattern.lastIndex = 0;
    redacted = redacted.replace(pattern, replacement);
  }
  return redacted;
}

function isMapping(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function sanitize(value, depth = 0) {
  if (depth > 8) return "<max-depth>";
  if (isMapping(value)) {
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      const keyText = String(key);
      result[keyText] = SENSITIVE_KEY.test(keyText) ? REDACTED : sanitize(item, depth + 1);
    }
    return result;
  }
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitize(item, depth + 1));
  if (typeof value === "string") return sanitizeText(value);
  return value;
}

export function sanitizeToolInput(value) {
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    const keyText = String(key);
    if (USEFUL_INPUT_KEYS.has(keyText) || SENSITIVE_KEY.test(keyText)) {
      result[keyText] = SENSITIVE_KEY.test(keyText) ? REDACTED : sanitize(item, 1);
    }
  }
  return result;
}

export function extractText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((block) => isMapping(block) && block.type === "text")
      .map((block) => block.text || "")
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function codexText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(isMapping)
    .map((block) => typeof block.text === "string" ? block.text : "")
    .filter(Boolean)
    .join("\n");
}

function parseJsonObject(value) {
  if (isMapping(value)) return value;
  if (typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value);
    return isMapping(parsed) ? parsed : { value: parsed };
  } catch {
    return { raw: value };
  }
}

function codexOutcomeStatus(value) {
  const status = String(value || "").toLowerCase();
  if (new Set(["success", "succeeded", "completed", "ok"]).has(status)) return "success";
  if (new Set(["failed", "failure", "error", "denied"]).has(status)) return "error";
  return "unknown";
}

function codexFilenameSessionId(sourcePath) {
  const stem = path.basename(sourcePath, ".jsonl");
  return /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(stem)?.[1] ?? null;
}

function codexMetadata(rawEnvelopes, sourcePath) {
  const sessionIds = [];
  const cwdValues = [];
  const branchValues = [];
  for (const envelope of rawEnvelopes) {
    if (envelope?.type !== "session_meta" || !isMapping(envelope.payload)) continue;
    const payload = envelope.payload;
    const sessionId = payload.session_id || payload.id;
    if (typeof sessionId === "string" && sessionId) sessionIds.push(sessionId);
    if (typeof payload.cwd === "string" && payload.cwd) cwdValues.push(payload.cwd);
    if (typeof payload.git?.branch === "string" && payload.git.branch) branchValues.push(payload.git.branch);
  }
  return {
    sessionId: counterMostCommon(sessionIds) || codexFilenameSessionId(sourcePath),
    cwd: counterMostCommon(cwdValues),
    gitBranch: counterMostCommon(branchValues),
  };
}

function codexResponseMessages(rawEnvelopes) {
  const messages = [];
  rawEnvelopes.forEach((envelope, index) => {
    const payload = envelope?.payload;
    if (envelope?.type !== "response_item" || payload?.type !== "message") return;
    if (!new Set(["user", "assistant"]).has(payload.role)) return;
    const text = codexText(payload.content);
    if (text) messages.push({ index, role: payload.role, text });
  });
  return messages;
}

function hasNearbyCodexMessage(messages, index, role, text) {
  return messages.some((message) => message.role === role && message.text === text && Math.abs(message.index - index) <= 3);
}

function normalizeCodexEnvelope(envelope, sequence, metadata, responseMessages) {
  const payload = isMapping(envelope.payload) ? envelope.payload : {};
  const common = {
    sessionId: metadata.sessionId,
    cwd: metadata.cwd,
    gitBranch: metadata.gitBranch,
  };

  if (envelope.type === "session_meta") return { type: "codex_metadata", ...common };

  if (envelope.type === "response_item" && payload.type === "message") {
    if (payload.role === "developer") return { type: "codex_metadata", ...common };
    if (payload.role === "user") {
      return {
        type: "user",
        origin: { kind: "human" },
        uuid: payload.id || `codex-user-${sequence}`,
        message: { role: "user", content: codexText(payload.content) },
        ...common,
      };
    }
    if (payload.role === "assistant") {
      return {
        type: "assistant",
        message: {
          id: payload.id || `codex-assistant-${sequence}`,
          role: "assistant",
          content: codexText(payload.content) ? [{ type: "text", text: codexText(payload.content) }] : [],
        },
        ...common,
      };
    }
  }

  if (envelope.type === "event_msg" && new Set(["user_message", "agent_message"]).has(payload.type)) {
    const role = payload.type === "user_message" ? "user" : "assistant";
    const text = codexText(payload.message ?? payload.content ?? payload.text);
    if (!text || hasNearbyCodexMessage(responseMessages, sequence - 1, role, text)) {
      return { type: "codex_duplicate_message", ...common };
    }
    if (role === "user") {
      return {
        type: "user",
        origin: { kind: "human" },
        uuid: payload.id || `codex-event-user-${sequence}`,
        message: { role: "user", content: text },
        ...common,
      };
    }
    return {
      type: "assistant",
      message: {
        id: payload.id || `codex-event-assistant-${sequence}`,
        role: "assistant",
        content: [{ type: "text", text }],
      },
      ...common,
    };
  }

  if ((envelope.type === "response_item" && payload.type === "reasoning")
    || (envelope.type === "event_msg" && /reasoning/i.test(String(payload.type || "")))) {
    return {
      type: "assistant",
      message: {
        id: payload.id || `codex-reasoning-${sequence}`,
        role: "assistant",
        content: [{ type: "thinking" }],
      },
      ...common,
    };
  }

  if (envelope.type === "response_item" && payload.type === "function_call") {
    const parsedInput = parseJsonObject(payload.arguments);
    const isShell = new Set(["shell_command", "exec_command"]).has(String(payload.name).split(".").at(-1));
    return {
      type: "assistant",
      message: {
        id: payload.id || `codex-function-${sequence}`,
        role: "assistant",
        content: [{
          type: "tool_use",
          id: payload.call_id || payload.id || `codex-call-${sequence}`,
          name: isShell ? "Bash" : payload.name || "function_call",
          input: isShell ? {
            command: String(parsedInput.command || parsedInput.cmd || ""),
            ...(parsedInput.cwd != null ? { cwd: parsedInput.cwd } : {}),
            ...(parsedInput.workdir != null ? { workdir: parsedInput.workdir } : {}),
          } : parsedInput,
        }],
      },
      ...common,
    };
  }

  if (envelope.type === "response_item" && payload.type === "function_call_output") {
    return {
      type: "user",
      message: {
        role: "user",
        content: [{
          type: "tool_result",
          tool_use_id: payload.call_id || payload.id || `codex-result-${sequence}`,
          content: codexText(payload.output),
          is_error: payload.is_error === true,
        }],
      },
      toolUseResult: isMapping(payload.result) ? payload.result : undefined,
      resultStatus: payload.is_error === true
        ? "error"
        : payload.status != null ? codexOutcomeStatus(payload.status) : "success",
      ...common,
    };
  }

  if (envelope.type === "response_item" && payload.type === "custom_tool_call") {
    const isExec = payload.name === "exec";
    const code = String(payload.input ?? "");
    const wrapper = isExec && /\btools\s*\.|\b(?:const|let|var)\s|^\s*(?:text|image|notify)\s*\(/.test(code);
    return {
      type: "assistant",
      message: {
        id: payload.id || `codex-custom-${sequence}`,
        role: "assistant",
        content: [{
          type: "tool_use",
          id: payload.call_id || payload.id || `codex-custom-call-${sequence}`,
          name: wrapper ? "Orchestration" : isExec ? "Bash" : payload.name || "custom_tool_call",
          input: isExec ? { command: code } : { raw: payload.input },
        }],
      },
      ...common,
    };
  }

  if (envelope.type === "response_item" && payload.type === "custom_tool_call_output") {
    return {
      type: "user",
      message: {
        role: "user",
        content: [{
          type: "tool_result",
          tool_use_id: payload.call_id || payload.id || `codex-custom-result-${sequence}`,
          content: codexText(payload.output),
          is_error: payload.is_error === true,
        }],
      },
      toolUseResult: isMapping(payload.result) ? payload.result : undefined,
      resultStatus: payload.is_error === true
        ? "error"
        : payload.status != null ? codexOutcomeStatus(payload.status) : "success",
      ...common,
    };
  }

  if (envelope.type === "event_msg" && payload.type === "patch_apply_end") {
    const status = String(payload.status || "").toLowerCase();
    const success = payload.success === true || new Set(["success", "succeeded", "completed", "ok"]).has(status);
    const failure = payload.success === false || new Set(["failed", "failure", "error"]).has(status);
    return {
      type: "codex_patch_result",
      callId: payload.call_id || payload.id || `codex-patch-${sequence}`,
      changes: isMapping(payload.changes) ? payload.changes : {},
      patchStatus: success ? "success" : failure ? "error" : "unknown",
      output: codexText(payload.output ?? payload.message),
      ...common,
    };
  }

  return { type: "codex_metadata", ...common };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function stripTagBlock(text, tag) {
  const pattern = new RegExp(`<${escapeRegExp(tag)}(?:\\s[^>]*)?>.*?</${escapeRegExp(tag)}>`, "gis");
  return text.replace(pattern, "");
}

export function cleanHumanText(text) {
  const reasons = [];
  let cleaned = text;
  for (const tag of NOISE_BLOCKS) {
    const updated = stripTagBlock(cleaned, tag);
    if (updated !== cleaned) {
      reasons.push(tag);
      cleaned = updated;
    }
  }
  for (const tag of ["command-name", "command-message", "command-args"]) {
    cleaned = stripTagBlock(cleaned, tag);
  }
  for (const pattern of INSTRUCTION_BLOCK_PATTERNS) {
    const updated = cleaned.replace(pattern, "");
    if (updated !== cleaned) reasons.push("instruction-block");
    cleaned = updated;
  }
  cleaned = cleaned.trim();
  if (NOISE_PREFIXES.some((prefix) => cleaned.startsWith(prefix))) {
    reasons.push("synthetic-prefix");
    cleaned = "";
  }
  return [cleaned, reasons];
}

export function isRealHuman(record) {
  return record.type === "user" && isMapping(record.origin) && record.origin.kind === "human" && record.isMeta !== true;
}

function timezoneParts(date, timezone) {
  if (timezone.kind === "fixed") {
    const shifted = new Date(date.getTime() + timezone.offsetMinutes * 60_000);
    return {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      hour: shifted.getUTCHours(),
      minute: shifted.getUTCMinutes(),
      second: shifted.getUTCSeconds(),
      microsecond: date.microsecond ?? shifted.getUTCMilliseconds() * 1000,
      offsetMinutes: timezone.offsetMinutes,
    };
  }
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone.name,
    calendar: "gregory",
    numberingSystem: "latn",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const values = Object.fromEntries(
    formatter.formatToParts(date).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]),
  );
  const year = Number(values.year);
  const month = Number(values.month);
  const day = Number(values.day);
  const hour = Number(values.hour);
  const minute = Number(values.minute);
  const second = Number(values.second);
  const microsecond = date.microsecond ?? date.getUTCMilliseconds() * 1000;
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute, second, Math.floor(microsecond / 1000));
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    microsecond,
    offsetMinutes: Math.round((localAsUtc - date.getTime()) / 60_000),
  };
}

function pad(value, width = 2) {
  return String(value).padStart(width, "0");
}

export function localDateString(date, timezone) {
  if (!(date instanceof Date)) return null;
  const parts = timezoneParts(date, timezone);
  return `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}`;
}

export function localIso(date, timezone) {
  if (!(date instanceof Date)) return null;
  const parts = timezoneParts(date, timezone);
  const sign = parts.offsetMinutes < 0 ? "-" : "+";
  const absoluteOffset = Math.abs(parts.offsetMinutes);
  const fraction = parts.microsecond ? `.${pad(parts.microsecond, 6)}` : "";
  return `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}${fraction}${sign}${pad(Math.floor(absoluteOffset / 60))}:${pad(absoluteOffset % 60)}`;
}

function scanZstdFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (offset < buffer.length) {
    const start = offset;
    if (buffer.length - offset < 4) break;
    if (buffer.readUInt32LE(offset) !== DSH_ZSTD_MAGIC) {
      throw new Error(`invalid Zstandard frame magic at byte ${offset}`);
    }
    offset += 4;
    if (offset >= buffer.length) break;
    const descriptor = buffer.readUInt8(offset);
    offset += 1;
    const contentSizeFlag = descriptor >>> 6;
    const singleSegment = (descriptor & 32) !== 0;
    const checksum = (descriptor & 4) !== 0;
    const dictionaryFlag = descriptor & 3;
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag;
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : (1 << contentSizeFlag);
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes;
    if (buffer.length - offset < remainingHeaderBytes) break;
    offset += remainingHeaderBytes;
    for (;;) {
      if (buffer.length - offset < 3) return frames;
      const blockHeader = buffer.readUIntLE(offset, 3);
      offset += 3;
      const lastBlock = (blockHeader & 1) !== 0;
      const blockType = (blockHeader >>> 1) & 3;
      const blockSize = blockHeader >>> 3;
      if (blockType === 3) throw new Error(`reserved Zstandard block type at byte ${offset - 3}`);
      const payloadBytes = blockType === 1 ? 1 : blockSize;
      if (buffer.length - offset < payloadBytes) return frames;
      offset += payloadBytes;
      if (lastBlock) break;
    }
    if (checksum) {
      if (buffer.length - offset < 4) return frames;
      offset += 4;
    }
    frames.push({ start, end: offset });
  }
  return frames;
}

export function dshTimestamp(raw) {
  if (typeof raw?.time === "number" && Number.isFinite(raw.time)) {
    return new Date(raw.time);
  }
  return null;
}

function dshTextFromContent(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(isMapping)
    .map((block) => (typeof block.text === "string" ? block.text : ""))
    .filter(Boolean)
    .join("\n");
}

function dshToolResultText(data) {
  const message = isMapping(data) ? data.message : null;
  if (!isMapping(message) || !Array.isArray(message.content)) return "";
  const parts = [];
  for (const block of message.content) {
    if (!isMapping(block)) continue;
    if (block.type === "tool-result" && Array.isArray(block.content)) {
      parts.push(dshTextFromContent(block.content));
    } else if (typeof block.text === "string") {
      parts.push(block.text);
    }
  }
  return parts.filter(Boolean).join("\n");
}

export function normalizeDshEnvelope(raw, sequence, meta) {
  const data = isMapping(raw?.data) ? raw.data : {};
  const common = {
    sessionId: meta.sessionId,
    cwd: meta.cwd ?? null,
  };
  const type = raw?.type;

  if (type === "user/message") {
    if (data.source?.kind !== "user") return { type: "dsh_metadata", ...common };
    return {
      type: "user",
      origin: { kind: "human" },
      uuid: typeof data.id === "string" ? data.id : `dsh-user-${sequence}`,
      message: { role: "user", content: data.content ?? [] },
      ...common,
    };
  }

  if (type === "assistant/message") {
    const message = isMapping(data.message) ? data.message : {};
    const content = Array.isArray(message.content)
      ? message.content.filter(isMapping).map((block) =>
          block.type === "reasoning" ? { type: "thinking" } : block,
        )
      : [];
    return {
      type: "assistant",
      message: {
        id: typeof message.id === "string" ? message.id : `dsh-assistant-${sequence}`,
        role: "assistant",
        content,
      },
      ...common,
    };
  }

  if (type === "tool/call") {
    const callId = typeof data.callId === "string" ? data.callId : `dsh-call-${sequence}`;
    return {
      type: "assistant",
      message: {
        id: `dsh-toolcall-${callId}`,
        role: "assistant",
        content: [{
          type: "tool_use",
          id: callId,
          name: String(data.name || ""),
          input: parseJsonObject(data.arguments),
        }],
      },
      ...common,
    };
  }

  if (type === "tool/result") {
    const callId = typeof data.message?.source?.callId === "string" ? data.message.source.callId : null;
    if (!callId) return { type: "dsh_metadata", ...common };
    return {
      type: "user",
      message: {
        role: "user",
        content: [{
          type: "tool_result",
          tool_use_id: callId,
          content: dshToolResultText(data),
          is_error: false,
        }],
      },
      ...common,
    };
  }

  if (type === "tool/code-dispatch-start") {
    const subCallId = typeof data.subCallId === "string" ? data.subCallId : `dsh-sub-${sequence}`;
    return {
      type: "assistant",
      message: {
        id: `dsh-subcall-${subCallId}`,
        role: "assistant",
        content: [{
          type: "tool_use",
          id: subCallId,
          name: String(data.name || ""),
          input: isMapping(data.arguments) ? data.arguments : {},
        }],
      },
      ...common,
    };
  }

  if (type === "tool/code-dispatch") {
    const subCallId = typeof data.subCallId === "string" ? data.subCallId : null;
    if (!subCallId) return { type: "dsh_metadata", ...common };
    const isError = data.isError === true;
    return {
      type: "user",
      message: {
        role: "user",
        content: [{
          type: "tool_result",
          tool_use_id: subCallId,
          content: dshTextFromContent(data.content),
          is_error: isError,
        }],
      },
      resultStatus: isError ? "error" : "success",
      ...common,
    };
  }

  return { type: "dsh_metadata", ...common };
}

export function normalizeNamiEnvelope(raw, sequence, meta) {
  const common = {
    sessionId: meta.sessionId,
    cwd: meta.cwd ?? null,
  };
  if (raw?.type !== "message" || !isMapping(raw.message)) return { type: "nami_metadata", ...common };
  const message = raw.message;
  const role = message.role;
  const blocks = Array.isArray(message.content) ? message.content.filter(isMapping) : [];
  const content = [];
  for (const block of blocks) {
    if (block.omitFromModelContext === true) continue;
    if (block.type === "text" && typeof block.text === "string") content.push({ type: "text", text: block.text });
    else if (block.type === "thinking") content.push({ type: "thinking" });
    else if (block.type === "toolCall" && typeof block.id === "string") {
      content.push({
        type: "tool_use",
        id: block.id,
        name: String(block.name || "nami_tool_call"),
        input: isMapping(block.arguments) ? block.arguments : {},
      });
    }
  }
  if (role === "user") {
    return {
      type: "user",
      origin: { kind: "human" },
      uuid: typeof raw.id === "string" ? raw.id : `nami-user-${sequence}`,
      message: { role: "user", content },
      ...common,
    };
  }
  if (role === "assistant") {
    if (content.length === 0) return { type: "nami_metadata", ...common };
    return {
      type: "assistant",
      message: {
        id: typeof raw.id === "string" ? raw.id : `nami-assistant-${sequence}`,
        role: "assistant",
        content,
      },
      ...common,
    };
  }
  if (role === "toolResult") {
    const callId = typeof message.toolCallId === "string" ? message.toolCallId : null;
    if (!callId) return { type: "nami_metadata", ...common };
    const isError = message.isError === true;
    return {
      type: "user",
      message: {
        role: "user",
        content: [{
          type: "tool_result",
          tool_use_id: callId,
          content: namiText(message.content),
          is_error: isError,
        }],
      },
      resultStatus: isError ? "error" : "success",
      ...common,
    };
  }
  return { type: "nami_metadata", ...common };
}

function namiHeaderFromParsed(parsed, source, diagnostics) {
  if (parsed.length === 0) {
    diagnostics.push({ kind: "nami-empty", path: source.path });
    return { header: null, hasHeader: false };
  }
  const first = parsed[0].envelope;
  if (first?.type === "session" && typeof first.id === "string") {
    return {
      hasHeader: true,
      header: {
        sessionId: first.id,
        // Namiwork records the bundled engine runtime in `cwd`, not the user's
        // project directory. Project grouping comes from the project-id folder
        // and its projects.json entry instead.
        cwd: null,
      },
    };
  }
  // Older or truncated exports may start directly with message records; session
  // id falls back to the transcript file stem in that case.
  diagnostics.push({ kind: "nami-missing-header", path: source.path });
  return {
    hasHeader: false,
    header: {
      sessionId: path.basename(source.path, ".jsonl"),
      cwd: null,
    },
  };
}

export function readRecords(source, timezone, maxText) {
  const records = [];
  const diagnostics = [];
  const host = source.host || "claude";
  const before = fs.statSync(source.path, { bigint: true });
  const buffer = fs.readFileSync(source.path);
  let content;
  if (host === "dsh" && source.path.endsWith(".jsonl.zstd")) {
    if (!DSH_HAS_ZSTD) {
      diagnostics.push({
        kind: "dsh-zstd-unavailable",
        path: source.path,
        error: "this Node.js build lacks zstd support in node:zlib",
      });
      return [records, diagnostics];
    }
    let frames;
    try {
      frames = scanZstdFrames(buffer);
    } catch (error) {
      diagnostics.push({ kind: "dsh-corrupt-zstd", path: source.path, error: error.message });
      return [records, diagnostics];
    }
    if (frames.length === 0) {
      diagnostics.push({ kind: "dsh-empty", path: source.path });
      return [records, diagnostics];
    }
    const plaintexts = [];
    for (const frame of frames) {
      try {
        plaintexts.push(zlib.zstdDecompressSync(buffer.subarray(frame.start, frame.end)).toString("utf8"));
      } catch (error) {
        diagnostics.push({ kind: "dsh-corrupt-frame", path: source.path, error: error.message });
      }
    }
    content = plaintexts.join("\n");
  } else {
    content = buffer.toString("utf8");
  }

  const lines = content.split(/\n/);
  const parsed = [];
  let dshHeader = null;
  for (let index = 0; index < lines.length; index += 1) {
    const sequence = index + 1;
    const line = lines[index].endsWith("\r") ? lines[index].slice(0, -1) : lines[index];
    if (!line.trim()) continue;
    let value;
    try {
      value = JSON.parse(line);
    } catch {
      diagnostics.push({
        kind: "malformed-jsonl",
        path: source.path,
        line: sequence,
        error: "invalid JSON",
      });
      continue;
    }
    if (host === "dsh") {
      if (dshHeader === null) {
        if (value?.type === "session" && typeof value.id === "string") {
          dshHeader = { sessionId: value.id, cwd: typeof value.cwd === "string" ? value.cwd : null };
          continue;
        }
        diagnostics.push({ kind: "dsh-missing-header", path: source.path, line: sequence });
        return [records, diagnostics];
      }
      if (DSH_CHUNK_ROW_TYPES.has(value?.type)) continue;
    }
    parsed.push({ sequence, envelope: value });
  }
  if (host === "dsh" && dshHeader === null && content.trim().length === 0) {
    diagnostics.push({ kind: "dsh-empty", path: source.path });
    return [records, diagnostics];
  }

  let namiHeader = null;
  if (host === "namiwork") {
    const parsedHeader = namiHeaderFromParsed(parsed, source, diagnostics);
    namiHeader = parsedHeader.header;
    if (namiHeader === null) return [records, diagnostics];
    // Skip the session header row; it only supplies session identity metadata.
    if (parsedHeader.hasHeader) parsed.shift();
  }

  const rawEnvelopes = parsed.map((item) => item.envelope);
  const codexCompatible = host === "codex" || host === "wiscode";
  const metadata = codexCompatible ? codexMetadata(rawEnvelopes, source.path) : null;
  const responseMessages = codexCompatible ? codexResponseMessages(rawEnvelopes) : [];
  for (const item of parsed) {
    const raw = item.envelope;
    let envelope;
    if (codexCompatible) {
      envelope = normalizeCodexEnvelope(raw, item.sequence, metadata, responseMessages);
    } else if (host === "dsh") {
      envelope = normalizeDshEnvelope(raw, item.sequence, dshHeader);
    } else if (host === "namiwork") {
      envelope = normalizeNamiEnvelope(raw, item.sequence, namiHeader);
    } else {
      envelope = raw;
    }
    const timestampUtc = host === "dsh"
      ? dshTimestamp(raw)
      : parseTimestamp(raw.timestamp || raw.message?.timestamp || raw.createdAt);
    records.push({
      source: { ...source, host },
      sequence: item.sequence,
      envelope,
      timestamp_utc: timestampUtc,
      timestamp_local: timestampUtc,
      timezone,
      record_uuid: envelope.uuid,
      max_text: maxText,
    });
  }
  const after = fs.statSync(source.path, { bigint: true });
  if (before.size !== after.size || before.mtimeNs !== after.mtimeNs) {
    diagnostics.push({ kind: "unstable-read", path: source.path });
  }
  return [records, diagnostics];
}

export function recordInDate(record, selectedDate) {
  return record.timestamp_local instanceof Date && localDateString(record.timestamp_local, record.timezone) === selectedDate;
}

export function canonicalSessionId(record) {
  const value = record.envelope.sessionId;
  return typeof value === "string" && value ? value : null;
}

export function iterContentBlocks(record) {
  const message = record.envelope.message;
  if (!isMapping(message) || !Array.isArray(message.content)) return [];
  return message.content.filter(isMapping);
}

export function classifyCommand(command) {
  const commands = shellCommands(command).map(part => part.toLowerCase().replace(/\s+/g, " "));
  const git = commands.map(part => part.replace(/^git\s+(?:(?:-c|-C)\s+(?:"[^"]*"|'[^']*'|\S+)\s+)*/i, "git "));
  if (git.some(part => /^git commit(?:\s|$)/.test(part))) return "commit";
  if (git.some(part => /^git status(?:\s|$)/.test(part))) return "git_status";
  if (git.some(part => /^git diff(?:\s|$)/.test(part))) return "git_diff";
  if (commands.some(part => TEST_PATTERNS.some(pattern => part === pattern || part.startsWith(pattern + " ")))) return "test";
  return "shell";
}

export function classifyTool(name, toolInput) {
  const normalizedName = String(name || "").toLowerCase();
  if (normalizedName === "orchestration") return "orchestration";
  // DeepSeek Harness tools: the model calls run_code, which dispatches the real
  // sub-tools (read/write/edit/pwsh/...) as tool/code-dispatch events. These tools
  // use lowercase native names (bash/read/write/edit/...).
  if (normalizedName === "bash" || normalizedName === "shell") {
    const command = String(toolInput.command || toolInput.cmd || "");
    if (isNestedApplyPatchCommand(command)) return "file_edit";
    return classifyCommand(command);
  }
  if (new Set(["read", "glob", "grep", "read_image", "find_dsh_plugin"]).has(normalizedName)) return "read";
  if (normalizedName === "write") return "file_write";
  if (normalizedName === "edit") return "file_edit";
  if (normalizedName === "pwsh") return classifyCommand(String(toolInput.command || ""));
  if (normalizedName === "todo_write") return "task_tracking";
  if (normalizedName === "ask_user_question") return "question";
  if (normalizedName === "skill") return "skill_control";
  if (new Set(["subagent", "subagent_fork", "workflow", "ralph"]).has(normalizedName)) return "delegation";
  if (normalizedName === "run_code") return "other";
  if (new Set(["Read", "Glob", "Grep", "LSP", "ListMcpResourcesTool", "ReadMcpResourceTool"]).has(name)) return "read";
  if (name === "Write") return "file_write";
  if (new Set(["Edit", "NotebookEdit"]).has(name) || normalizedName.includes("apply_patch")) return "file_edit";
  if (new Set(["Bash", "PowerShell"]).has(name)) return classifyCommand(String(toolInput.command || ""));
  if (new Set(["TaskCreate", "TaskUpdate", "TaskList", "TaskGet"]).has(name)) return "task_tracking";
  if (name === "AskUserQuestion" || normalizedName === "ask_user_input" || normalizedName === "request_user_input") return "question";
  if (name === "Skill") return "skill_control";
  if (new Set(["Agent", "Workflow"]).has(name)
    || /(?:spawn|delegate|task|agent|send_input)/.test(normalizedName)) return "delegation";
  if (new Set(["PushNotification", "CronCreate", "CronDelete"]).has(name)) return "notification";
  return "other";
}

export function isDevelopmentPath(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  const normalized = value.replaceAll("\\", "/").split(/[?#]/, 1)[0].toLowerCase();
  const segments = normalized.split("/").filter(Boolean);
  const basename = segments.at(-1) || "";
  if (DEVELOPMENT_FILE_NAMES.has(basename) || basename === ".env" || basename.startsWith(".env.")) return true;
  const extension = path.posix.extname(basename);
  if (DEVELOPMENT_CODE_EXTENSIONS.has(extension)) return true;
  return DEVELOPMENT_CONFIG_EXTENSIONS.has(extension)
    && segments.slice(0, -1).some((segment) => DEVELOPMENT_PATH_SEGMENTS.has(segment));
}

export function isDevelopmentText(value) {
  if (typeof value !== "string" || !DEVELOPMENT_TEXT.test(value)) return false;
  if (NON_DEVELOPMENT_TEXT.test(value) && !DEVELOPMENT_ACTION_TEXT.test(value)) return false;
  return !HARDWARE_RECOMMENDATION_TEXT.test(value) || STRONG_DEVELOPMENT_ACTION_TEXT.test(value);
}

function isNestedApplyPatchCommand(command) {
  return typeof command === "string" && nestedCalls(command).some(call => call.name === "apply_patch");
}

function isDevelopmentCommand(command) {
  if (typeof command !== "string" || !command.trim()) return false;
  const normalized = command.toLowerCase();
  if (/\b(?:select-string|rg|grep|findstr|ripgrep|get-content|get-childitem)\b/.test(normalized)) return false;
  return DEVELOPMENT_COMMAND.test(command);
}

export function developmentSessionReasons(session) {
  const reasons = new Set();
  if ((session.tests || []).length > 0) reasons.add("test");
  if ((session.commits || []).length > 0) reasons.add("commit");

  for (const change of session.file_changes || []) {
    if (isDevelopmentPath(change.raw_path ?? change.path)) reasons.add("development-file");
  }
  for (const action of session.tool_actions || []) {
    if (new Set(["git_status", "git_diff", "test", "commit"]).has(action.category)) reasons.add(action.category);
    const normalizedName = String(action.name || "").toLowerCase();
    if (normalizedName === "lsp" || normalizedName.includes("codegraph")) reasons.add("code-navigation");
    const input = action.input || {};
    const pathKeys = ["file_path", "notebook_path", "path", "glob"];
    if (String(action.name || "").toLowerCase() === "glob") pathKeys.push("pattern");
    if (pathKeys.some((key) => isDevelopmentPath(input[key]))) {
      reasons.add("development-path");
    }
    if (isDevelopmentCommand(input.command)) reasons.add("development-command");
    if (isNestedApplyPatchCommand(input.command)) reasons.add("development-file");
    if (new Set(["question", "delegation"]).has(action.category) && isDevelopmentText(JSON.stringify(input))) {
      reasons.add("development-tool-context");
    }
  }
  for (const request of session.human_requests || []) {
    if (isDevelopmentText(request.content?.text)) reasons.add("development-request");
  }
  return [...reasons].sort();
}

function developmentAction(action) {
  if (!action) return false;
  if (new Set(["git_status", "git_diff", "test", "commit"]).has(action.category)) return true;
  const normalizedName = String(action.name || "").toLowerCase();
  if (normalizedName === "lsp" || normalizedName.includes("codegraph")) return true;
  const input = action.input || {};
  const pathKeys = ["file_path", "notebook_path", "path", "glob"];
  if (normalizedName === "glob") pathKeys.push("pattern");
  if (pathKeys.some((key) => isDevelopmentPath(input[key]))) return true;
  if (isDevelopmentCommand(input.command)) return true;
  if (isNestedApplyPatchCommand(input.command)) return true;
  return new Set(["question", "delegation"]).has(action.category)
    && isDevelopmentText(JSON.stringify(input));
}

function topicSpans(session) {
  const requests = [...(session.human_requests || [])]
    .filter((request) => Number.isInteger(request.line))
    .sort((left, right) => left.line - right.line);
  if (requests.length === 0) return [{ start: Number.NEGATIVE_INFINITY, end: Number.POSITIVE_INFINITY, request: null }];
  return requests.map((request, index) => ({
    start: request.line,
    end: requests[index + 1]?.line ?? Number.POSITIVE_INFINITY,
    request,
  }));
}

function spanForLine(spans, line) {
  return spans.find((span) => line >= span.start && line < span.end) || (line < spans[0].start ? spans[0] : spans.at(-1));
}

/**
 * Keep only development topics from a mixed session. The scanner still uses
 * the whole session to decide whether it is a development session, but the
 * handoff view must not expose unrelated user topics or their tool evidence.
 */
export function filterDevelopmentSession(session) {
  const spans = topicSpans(session);
  const actionById = new Map((session.tool_actions || []).map((action) => [action.tool_use_id, action]));
  for (const span of spans) {
    span.development = isDevelopmentText(span.request?.content?.text);
  }
  for (const action of session.tool_actions || []) {
    if (developmentAction(action)) spanForLine(spans, action.line).development = true;
  }
  const keepLine = (line) => spanForLine(spans, line)?.development === true;
  const keepActionId = (toolUseId) => keepLine(actionById.get(toolUseId)?.line ?? Number.NEGATIVE_INFINITY);
  const filteredCounts = { topics: 0, human_requests: 0, assistant_visible_messages: 0, tool_actions: 0 };
  const keptSpans = new Set(spans.filter((span) => span.development));
  filteredCounts.topics = spans.length - keptSpans.size;

  const humanRequests = (session.human_requests || []).filter((request) => {
    const keep = spanForLine(spans, request.line)?.development === true;
    if (!keep) filteredCounts.human_requests += 1;
    return keep;
  });
  const assistantMessages = (session.assistant_visible_messages || []).filter((message) => {
    const developmentToolUse = (message.tool_use_ids || []).some((toolUseId) => {
      const action = actionById.get(toolUseId);
      return action && developmentAction(action);
    });
    const developmentText = isDevelopmentText(message.visible_text?.text);
    const keep = keepLine(message.first_line) && (developmentToolUse || developmentText);
    if (!keep) filteredCounts.assistant_visible_messages += 1;
    return keep;
  });
  const toolActions = (session.tool_actions || []).filter((action) => {
    const keep = keepLine(action.line);
    if (!keep) filteredCounts.tool_actions += 1;
    return keep;
  });
  const filterByAction = (items) => items.filter((item) => keepActionId(item.tool_use_id));
  return {
    ...session,
    human_requests: humanRequests,
    assistant_visible_messages: assistantMessages,
    tool_actions: toolActions,
    decisions: filterByAction(session.decisions || []),
    file_changes: filterByAction(session.file_changes || []),
    tests: filterByAction(session.tests || []),
    commits: filterByAction(session.commits || []),
    task_tracking: filterByAction(session.task_tracking || []),
    diagnostics: {
      ...(session.diagnostics || {}),
      development_topic_filter: filteredCounts,
    },
  };
}

export function resultStatus(result, inDate) {
  if (result == null) return "missing";
  if (!inDate) return "outside_date_window";
  if (result.explicit_status === "error") return "error";
  const block = result.block || {};
  if (block.is_error === true) return "error";
  const outer = result.outer;
  if (isMapping(outer)) {
    for (const key of ["exitCode", "exit_code", "code"]) {
      if (Number.isInteger(outer[key])) return outer[key] === 0 ? "success" : "error";
    }
    const status = String(outer.status || "").toLowerCase();
    if (new Set(["failed", "failure", "error", "denied"]).has(status)) return "error";
    if (new Set(["completed", "success", "succeeded", "ok"]).has(status)) return "success";
  }
  const content = block.content;
  if (typeof content === "string") {
    if (/\b(?:Process running with session ID|Script running with cell ID)\b/i.test(content)) return "unknown";
    const match = /(?:exit code|exited with code|Process exited with code)\s*:?\s*(\d+)/i.exec(content);
    if (match) return Number(match[1]) === 0 ? "success" : "error";
  }
  if (result.explicit_status === "success") return "success";
  if (result.explicit_status === "unknown") return "unknown";
  return typeof content === "string" && content.length > 0 ? "success" : "unknown";
}

export function summarizeResult(result, maxText) {
  if (result == null) return null;
  const block = result.block || {};
  const content = block.content;
  const summary = typeof content === "string"
    ? truncate(sanitizeText(content.trim()), Math.min(maxText, 1200))
    : { text: "", truncated: false, original_chars: 0 };
  const outer = result.outer;
  return {
    line: result.sequence,
    timestamp_local: iso(result.timestamp_local, result.timezone),
    is_error: block.is_error ?? false,
    summary,
    structured_keys: isMapping(outer) ? Object.keys(outer).sort() : [],
  };
}

export function iso(value, timezone) {
  return value instanceof Date ? localIso(value, timezone) : null;
}

export function extractExitCode(result) {
  if (result == null) return null;
  const outer = result.outer;
  if (isMapping(outer)) {
    for (const key of ["exitCode", "exit_code", "code"]) {
      if (Number.isInteger(outer[key])) return outer[key];
    }
  }
  const content = result.block?.content;
  if (typeof content === "string") {
    const match = /(?:exit code|exited with code|Process exited with code)\s*:?\s*(\d+)/i.exec(content);
    if (match) return Number(match[1]);
  }
  return null;
}

export function extractDecisionAnswers(result) {
  if (result == null) return [null, null];
  const outer = result.outer;
  if (isMapping(outer) && isMapping(outer.answers) && Object.keys(outer.answers).length > 0) {
    return [sanitize(outer.answers), "toolUseResult.answers"];
  }
  const content = result.block?.content;
  let structured = content;
  if (typeof content === "string") {
    try {
      structured = JSON.parse(content);
    } catch {
      const stripped = content.trim();
      return stripped ? [{ _text: sanitizeText(stripped) }, "tool_result_text"] : [null, null];
    }
  }
  if (isMapping(structured) && isMapping(structured.answers) && Object.keys(structured.answers).length > 0) {
    return [sanitize(structured.answers), "tool_result.answers"];
  }
  return [null, null];
}

export function parseCommit(result) {
  if (result == null || typeof result.block?.content !== "string") return [null, null];
  const content = result.block.content;
  let match = /\[\S+\s+([0-9a-f]{7,40})\]\s+(.+)/.exec(content);
  if (match) return [match[1], match[2].trim()];
  match = /\b([0-9a-f]{40})\b/.exec(content);
  return match ? [match[1], null] : [null, null];
}

function isSafeSessionId(sessionId) {
  return typeof sessionId === "string"
    && sessionId.length > 0
    && !path.isAbsolute(sessionId)
    && !path.win32.isAbsolute(sessionId)
    && !path.posix.isAbsolute(sessionId)
    && !/[\\/]/.test(sessionId)
    && sessionId !== "."
    && sessionId !== "..";
}

export function subagentMetadata(sessionRoots, sessionId) {
  if (!isSafeSessionId(sessionId)) {
    return { mode: "metadata_only", count: 0, agents: [], duplicates_ignored: 0, invalid_session_id: true };
  }
  const agentsByKey = new Map();
  let duplicates = 0;
  for (const sessionRoot of sessionRoots) {
    const directory = path.join(sessionRoot, sessionId, "subagents");
    if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) continue;
    for (const entry of sortedDirectoryEntries(directory)) {
      if (!entry.isFile() || !/^agent-.*\.jsonl$/.test(entry.name)) continue;
      const transcript = path.join(directory, entry.name);
      const agentId = path.basename(entry.name, ".jsonl").replace(/^agent-/, "");
      const metaPath = transcript.slice(0, -".jsonl".length) + ".meta.json";
      let meta = {};
      if (fs.existsSync(metaPath) && fs.statSync(metaPath).isFile()) {
        try {
          const loaded = JSON.parse(fs.readFileSync(metaPath, "utf8"));
          if (isMapping(loaded)) meta = loaded;
        } catch {
          // Metadata is optional and intentionally ignored when unreadable.
        }
      }
      const key = String(meta.toolUseId || `${agentId}:${normalizePath(transcript)}`);
      if (agentsByKey.has(key)) {
        duplicates += 1;
        continue;
      }
      agentsByKey.set(key, {
        agent_id: agentId,
        agent_type: meta.agentType ?? null,
        description: typeof meta.description === "string" ? sanitizeText(meta.description) : null,
        spawn_tool_use_id: meta.toolUseId ?? null,
        spawn_depth: meta.spawnDepth ?? null,
        stopped_by_user: meta.stoppedByUser ?? false,
        transcript_path: normalizePath(transcript),
      });
    }
  }
  const agents = [...agentsByKey.keys()].sort().map((key) => agentsByKey.get(key));
  return { mode: "metadata_only", count: agents.length, agents, duplicates_ignored: duplicates };
}

function counterIncrement(counter, key) {
  counter.set(key, (counter.get(key) || 0) + 1);
}

function counterMostCommon(values) {
  const counts = new Map();
  const firstSeen = new Map();
  values.forEach((value, index) => {
    if (!firstSeen.has(value)) firstSeen.set(value, index);
    counts.set(value, (counts.get(value) || 0) + 1);
  });
  return [...counts.entries()].sort((left, right) => right[1] - left[1] || firstSeen.get(left[0]) - firstSeen.get(right[0]))[0]?.[0] ?? null;
}

export function buildSession(sessionId, records, selectedDate, maxText) {
  const selected = records.filter((record) => recordInDate(record, selectedDate));
  if (selected.length === 0) return null;

  const humanRequests = [];
  const contextRequests = [];
  const filtered = new Map();
  const unclassified = [];
  const assistantGroups = new Map();
  const toolUses = new Map();
  const toolResults = new Map();
  const patchResults = new Map();
  const cwdValues = [];
  const branchValues = [];

  for (const record of records) {
    const envelope = record.envelope;
    if (typeof envelope.cwd === "string" && recordInDate(record, selectedDate)) cwdValues.push(envelope.cwd);
    if (typeof envelope.gitBranch === "string" && recordInDate(record, selectedDate)) branchValues.push(envelope.gitBranch);

    const beforeDate = record.timestamp_local instanceof Date
      && localDateString(record.timestamp_local, record.timezone) < selectedDate;
    if (envelope.type === "user" && (recordInDate(record, selectedDate) || beforeDate)) {
      if (isRealHuman(envelope)) {
        const message = envelope.message;
        const content = isMapping(message) ? message.content : "";
        const [cleaned, reasons] = cleanHumanText(extractText(content));
        for (const reason of reasons) counterIncrement(filtered, reason);
        if (cleaned) {
          (beforeDate ? contextRequests : humanRequests).push({
            id: envelope.uuid != null ? sanitizeText(String(envelope.uuid)) : null,
            line: record.sequence,
            timestamp_local: iso(record.timestamp_local, record.timezone),
            source: envelope.promptSource ?? null,
            cwd: envelope.cwd ?? null,
            content: truncate(sanitizeText(cleaned), maxText),
            ...(beforeDate ? { context_only: true } : {}),
          });
        } else {
          counterIncrement(filtered, "empty-after-cleaning");
        }
      } else {
        const blocks = iterContentBlocks(record);
        if (blocks.some((block) => block.type === "tool_result")) counterIncrement(filtered, "tool-result-as-user");
        else if (envelope.isMeta === true) counterIncrement(filtered, "meta-user-record");
        else if (envelope.origin == null) unclassified.push({ line: record.sequence, type: envelope.type ?? null });
      }
    }

    if (envelope.type === "codex_patch_result" && typeof envelope.callId === "string") {
      patchResults.set(envelope.callId, {
        sequence: record.sequence,
        timestamp_local: record.timestamp_local,
        timezone: record.timezone,
        in_date: recordInDate(record, selectedDate),
        status: envelope.patchStatus,
        changes: envelope.changes,
        output: envelope.output,
      });
    }

    if (envelope.type === "assistant") {
      const message = envelope.message;
      if (isMapping(message) && typeof message.id === "string") {
        if (!assistantGroups.has(message.id)) assistantGroups.set(message.id, []);
        assistantGroups.get(message.id).push(record);
      }
      for (const block of iterContentBlocks(record)) {
        if (block.type === "tool_use" && typeof block.id === "string") {
          const existing = toolUses.get(block.id);
          if (existing == null || record.sequence < existing.sequence) {
            toolUses.set(block.id, {
              sequence: record.sequence,
              timestamp_local: record.timestamp_local,
              timezone: record.timezone,
              in_date: recordInDate(record, selectedDate),
              message_id: isMapping(message) ? message.id ?? null : null,
              block,
            });
          }
        }
      }
    }

    for (const block of iterContentBlocks(record)) {
      if (block.type === "tool_result" && typeof block.tool_use_id === "string") {
        toolResults.set(block.tool_use_id, {
          sequence: record.sequence,
          timestamp_local: record.timestamp_local,
          timezone: record.timezone,
          in_date: recordInDate(record, selectedDate),
          block,
          outer: envelope.toolUseResult,
          explicit_status: envelope.resultStatus,
        });
      }
    }
  }

  const assistantMessages = [];
  for (const [messageId, fragments] of assistantGroups.entries()) {
    if (!fragments.some((fragment) => recordInDate(fragment, selectedDate))) continue;
    const ordered = fragments.filter(fragment => recordInDate(fragment, selectedDate)).sort((left, right) => {
      const byPath = left.source.path < right.source.path ? -1 : left.source.path > right.source.path ? 1 : 0;
      return byPath || left.sequence - right.sequence;
    });
    const texts = [];
    let thinkingCount = 0;
    const ids = [];
    let model = null;
    let stopReason = null;
    for (const fragment of ordered) {
      const message = fragment.envelope.message || {};
      model = model || message.model || null;
      stopReason = message.stop_reason || stopReason;
      for (const block of iterContentBlocks(fragment)) {
        if (block.type === "text" && typeof block.text === "string") texts.push(block.text);
        else if (block.type === "thinking") thinkingCount += 1;
        else if (block.type === "tool_use" && typeof block.id === "string" && !ids.includes(block.id)) ids.push(block.id);
      }
    }
    assistantMessages.push({
      message_id: messageId,
      model,
      stop_reason: stopReason,
      first_line: Math.min(...ordered.map((item) => item.sequence)),
      last_line: Math.max(...ordered.map((item) => item.sequence)),
      timestamp_local: iso(ordered[0].timestamp_local, ordered[0].timezone),
      visible_text: truncate(sanitizeText(texts.join("\n")), maxText),
      thinking_block_count: thinkingCount,
      tool_use_ids: ids,
      crosses_date_window: fragments.some((item) => !recordInDate(item, selectedDate)),
    });
  }
  assistantMessages.sort((left, right) => left.first_line - right.first_line);

  const toolActions = [];
  const decisions = [];
  const fileChanges = [];
  const tests = [];
  const commits = [];
  const taskTracking = [];

  // Expand wrapper calls without executing their code. Unpaired results stay unknown.
  for (const [parentId, parent] of [...toolUses]) {
    if (parent.block.name !== "Orchestration") continue;
    const children = nestedCalls(parent.block.input.command);
    const result = toolResults.get(parentId);
    const outputs = nestedResults(result?.block.content, children.length);
    const onlyPatch = children.length === 1 && children[0].name === "apply_patch";
    if (onlyPatch && outputs[0] === null && result) {
      const content = result.block.content;
      if (/verification failed|^Script failed/m.test(content)) outputs[0] = { error: true };
      else if (/Success\. Updated the following files/.test(content)) outputs[0] = { output: content };
    }
    children.forEach((child, index) => {
      const id = parentId + ":" + (index + 1);
      const shell = child.name === "exec_command" || child.name === "shell_command";
      const patch = child.name === "apply_patch";
      const input = shell ? {
        command: String(child.input.cmd || child.input.command || ""),
        ...(child.input.workdir ? { workdir: child.input.workdir } : {}),
        ...(child.input.cwd ? { cwd: child.input.cwd } : {}),
      } : child.input;
      toolUses.set(id, { ...parent, parent_id: parentId, block: { id, name: shell ? "Bash" : child.name, input } });
      const output = outputs[index];
      const exitCode = output?.exit_code;
      const status = output?.error || output?.isError || (Number.isInteger(exitCode) && exitCode !== 0) ? "error"
        : Number.isInteger(exitCode) ? "success"
        : onlyPatch && outputs[0]?.output ? resultStatus(result, true)
        : patch && output !== null && typeof output === "object" && !output.content ? "success" : "unknown";
      if (result) toolResults.set(id, {
        ...result,
        block: { content: typeof output?.output === "string" ? output.output : "", is_error: status === "error" },
        outer: output,
        explicit_status: status,
      });
      if (patch) {
        const changes = Object.fromEntries([...String(input.patch || "").matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)]
          .map(match => [match[1].trim(), { type: "edit" }]));
        if (result) patchResults.set(id, { ...result, status, changes, output: "" });
      }
    });
  }

  // Polling outputs finish an earlier exec_command; they are not additional tests.
  const processOwners = new Map();
  const processId = result => result?.outer?.session_id
    ?? /Process running with session ID\s+(\d+)/.exec(result?.block.content || "")?.[1];
  for (const [id, call] of [...toolUses].sort((a, b) => a[1].sequence - b[1].sequence)) {
    const result = toolResults.get(id);
    if (String(call.block.name).split(".").at(-1) === "write_stdin") {
      const owner = processOwners.get(String(call.block.input.session_id));
      if (owner && result && resultStatus(result, true) !== "unknown") toolResults.set(owner, result);
    } else {
      const pid = processId(result);
      if (pid != null && classifyTool(call.block.name, call.block.input) !== "orchestration") processOwners.set(String(pid), id);
    }
  }

  for (const [toolUseId, call] of [...toolUses.entries()].sort((left, right) => left[1].sequence - right[1].sequence)) {
    const block = call.block;
    const name = String(block.name || "");
    const toolInput = isMapping(block.input) ? block.input : {};
    const result = toolResults.get(toolUseId) || null;
    const patchResult = patchResults.get(toolUseId) || null;
    if (!call.in_date && !result?.in_date && !patchResult?.in_date) continue;
    const effectiveResult = patchResult ? {
      sequence: patchResult.sequence,
      timestamp_local: patchResult.timestamp_local,
      timezone: patchResult.timezone,
      in_date: patchResult.in_date,
      block: { content: patchResult.output, is_error: patchResult.status === "error" },
      outer: { changes: patchResult.changes },
      explicit_status: patchResult.status,
    } : result;
    const status = resultStatus(effectiveResult, Boolean(effectiveResult && effectiveResult.in_date));
    const category = classifyTool(name, toolInput);
    const sanitizedInput = sanitizeToolInput(toolInput);
    toolActions.push({
      tool_use_id: toolUseId,
      ...(call.parent_id ? { parent_tool_use_id: call.parent_id } : {}),
      name,
      category,
      line: call.sequence,
      timestamp_local: call.in_date ? iso(call.timestamp_local, call.timezone)
        : iso(effectiveResult.timestamp_local, effectiveResult.timezone),
      started_before_date: !call.in_date,
      input: sanitizedInput,
      input_sha256: jsonSha256(sanitizedInput),
      status,
      result: summarizeResult(effectiveResult, maxText),
    });

    if (category === "question") {
      let answers = null;
      let answerSource = null;
      if (status === "success") [answers, answerSource] = extractDecisionAnswers(effectiveResult);
      let decisionStatus;
      if (answers) decisionStatus = "answered";
      else if (status === "error") decisionStatus = "error";
      else if (status === "outside_date_window") decisionStatus = "outside_date_window";
      else decisionStatus = "unanswered";
      decisions.push({
        tool_use_id: toolUseId,
        status: decisionStatus,
        questions: sanitize(toolInput.questions || []),
        answers,
        answer_source: answerSource,
      });
    }

    if (new Set(["file_write", "file_edit"]).has(category)) {
      if (patchResult) {
        const applied = patchResult.status === "success"
          ? "observed_applied"
          : patchResult.status === "error" ? "failed" : "attempted_unverified";
        for (const [filePath, details] of Object.entries(patchResult.changes)) {
          const change = {
            tool_use_id: toolUseId,
            path: sanitizeText(filePath),
            operation: "file_edit",
            status: applied,
            change: sanitize(details),
          };
          Object.defineProperty(change, "raw_path", { value: filePath, enumerable: false });
          fileChanges.push(change);
        }
        if (Object.keys(patchResult.changes).length === 0) {
          fileChanges.push({ tool_use_id: toolUseId, path: null, operation: "file_edit", status: applied });
        }
      } else {
        const filePath = toolInput.file_path || toolInput.path || toolInput.notebook_path || null;
        const applied = status === "success" ? "observed_applied" : status === "error" ? "failed" : "attempted_unverified";
        const change = {
          tool_use_id: toolUseId,
          path: typeof filePath === "string" ? sanitizeText(filePath) : filePath,
          operation: category,
          status: applied,
        };
        Object.defineProperty(change, "raw_path", { value: filePath, enumerable: false });
        fileChanges.push(change);
      }
    } else if (category === "test") {
      const exitCode = extractExitCode(effectiveResult);
      const testStatus = ({
        success: "passed",
        error: "failed",
        missing: "missing_result",
        outside_date_window: "outside_date_window",
      })[status] || "unknown";
      tests.push({
        tool_use_id: toolUseId,
        command: sanitizeText(String(toolInput.command || "")),
        status: testStatus,
        exit_code: exitCode,
      });
    } else if (category === "commit") {
      const [commitHash, subject] = parseCommit(effectiveResult);
      let commitStatus = status;
      if (status === "success" && commitHash == null) commitStatus = "attempted_unverified";
      commits.push({
        tool_use_id: toolUseId,
        command: sanitizeText(String(toolInput.command || "")),
        status: commitStatus,
        commit_hash: commitHash,
        subject: subject ? sanitizeText(subject) : null,
      });
    } else if (category !== "orchestration" && isNestedApplyPatchCommand(toolInput.command)) {
      const applied = status === "success" ? "observed_applied" : status === "error" ? "failed" : "attempted_unverified";
      fileChanges.push({
        tool_use_id: toolUseId,
        path: null,
        operation: "file_edit",
        status: applied,
      });
    } else if (category === "task_tracking") {
      taskTracking.push({
        tool_use_id: toolUseId,
        name,
        status,
        input: sanitizeToolInput(toolInput),
        proves_implementation: false,
      });
    }
  }

  const host = records[0]?.source.host || "claude";
  const sessionKey = `${host}:${sessionId}`;
  const cwd = counterMostCommon(cwdValues);
  const branch = counterMostCommon(branchValues);
  const sourcePaths = [...new Set(records.map((record) => record.source.path))].sort();
  const projectHints = [...new Set(records.map((record) => record.source.project_slug).filter(Boolean))].sort();
  const sessionRoots = [...new Set(records.map((record) => record.source.session_root))].sort();
  const subagents = host === "claude" && sessionRoots.length > 0
    ? subagentMetadata(sessionRoots, sessionId)
    : { mode: "metadata_only", count: 0, agents: [], duplicates_ignored: 0 };
  const selectedTimes = selected.filter((item) => item.timestamp_local instanceof Date).map((item) => iso(item.timestamp_local, item.timezone));

  return {
    host,
    session_key: sessionKey,
    session_id: sessionId,
    source_paths: sourcePaths,
    cwd,
    project_hints: projectHints,
    git_branch: branch,
    first_selected_at: selectedTimes.sort()[0],
    last_selected_at: selectedTimes.sort().at(-1),
    human_requests: humanRequests,
    context_requests: contextRequests.slice(-20),
    decisions,
    assistant_visible_messages: assistantMessages,
    tool_actions: toolActions,
    file_changes: fileChanges,
    tests,
    commits,
    task_tracking: taskTracking,
    subagents,
    diagnostics: {
      context_requests_omitted: Math.max(0, contextRequests.length - 20),
      filtered_counts: Object.fromEntries([...filtered.entries()].sort(([left], [right]) => left.localeCompare(right))),
      unclassified_user_records: unclassified,
    },
  };
}

function pathFlavor(value) {
  return /^[A-Za-z]:[\\/]/.test(value) || /^\\\\/.test(value) || value.includes("\\")
    ? "windows"
    : "posix";
}

function normalizedPathParts(value) {
  const flavor = pathFlavor(value);
  const normalized = flavor === "windows"
    ? path.win32.normalize(value.replaceAll("/", "\\"))
    : path.posix.normalize(value);
  const separator = flavor === "windows" ? /[\\/]+/ : /\/+/;
  const parts = normalized.split(separator).filter((part) => part && part !== ".");
  return {
    flavor,
    parts: flavor === "windows" ? parts.map((part) => part.toLowerCase()) : parts,
  };
}

export function windowsPathParts(value) {
  const normalized = path.win32.normalize(value.replaceAll("/", "\\"));
  return normalized.split(/[\\/]+/).filter(Boolean).map((part) => part.toLowerCase());
}

export function pathIsWithin(filePath, root) {
  const candidate = normalizedPathParts(filePath);
  const parent = normalizedPathParts(root);
  if (candidate.flavor !== parent.flavor) return false;
  return candidate.parts.length >= parent.parts.length
    && parent.parts.every((part, index) => candidate.parts[index] === part);
}

function isAbsoluteAnyPlatform(value) {
  return path.isAbsolute(value) || path.win32.isAbsolute(value) || path.posix.isAbsolute(value);
}

function basenameAnyPlatform(value) {
  return path.win32.basename(value.replaceAll("/", "\\"));
}

function ancestorRoots(values) {
  const unique = [...new Set(values)].sort((left, right) => left.length - right.length || left.localeCompare(right));
  return unique.filter((candidate) => !unique.some((other) => other !== candidate && pathIsWithin(candidate, other)));
}

export function projectIndex(sessions) {
  const sessionRoots = new Map();
  const observedRoots = [];
  for (const session of sessions) {
    const roots = [];
    if (session.cwd && isAbsoluteAnyPlatform(String(session.cwd))) roots.push(String(session.cwd).replaceAll("\\", "/"));
    for (const action of session.tool_actions || []) {
      for (const key of ["cwd", "workdir"]) {
        const value = action.input?.[key];
        if (typeof value === "string" && isAbsoluteAnyPlatform(value)) {
          roots.push(value.replaceAll("\\", "/"));
        }
      }
    }
    const canonical = ancestorRoots(roots);
    sessionRoots.set(session.session_key || `${session.host || "claude"}:${session.session_id}`, canonical);
    observedRoots.push(...canonical);
  }
  const knownRoots = ancestorRoots(observedRoots).sort((left, right) => right.length - left.length);
  const projects = new Map();
  const externalEvidence = [];

  for (const session of sessions) {
    const sessionKey = session.session_key || `${session.host || "claude"}:${session.session_id}`;
    const assigned = new Set([...sessionRoots.get(sessionKey) || []].map((candidate) =>
      knownRoots.find((root) => pathIsWithin(candidate, root)) || candidate,
    ));
    for (const change of session.file_changes || []) {
      const filePath = change.raw_path ?? change.path;
      if (typeof filePath !== "string" || !isAbsoluteAnyPlatform(filePath)) continue;
      const normalized = filePath.replaceAll("\\", "/");
      const matched = knownRoots.find((root) => pathIsWithin(normalized, root));
      if (matched) assigned.add(matched);
      else {
        externalEvidence.push({
          host: session.host || "claude",
          session_key: session.session_key || `${session.host || "claude"}:${session.session_id}`,
          session_id: session.session_id,
          path: sanitizeText(normalized),
          kind: "file_change_outside_known_project",
          tool_use_id: change.tool_use_id ?? null,
        });
      }
    }
    if (assigned.size === 0 && (session.project_hints || []).length === 1) {
      assigned.add(`slug:${session.project_hints[0]}`);
    }
    if (assigned.size === 0) assigned.add("<unknown>");

    const actionById = new Map((session.tool_actions || []).map((action) => [action.tool_use_id, action]));

    for (const projectPath of [...assigned].sort()) {
      const evidenceBelongsToProject = (item) => {
        const action = actionById.get(item.tool_use_id);
        const actionRoot = action?.input?.workdir || action?.input?.cwd || session.cwd;
        if (typeof actionRoot === "string") return pathIsWithin(actionRoot, projectPath);
        return projectPath.startsWith("slug:") && assigned.size === 1;
      };
      const key = normcase(projectPath);
      if (!projects.has(key)) {
        projects.set(key, {
          path: projectPath,
          display_name: projectPath.startsWith("slug:")
            ? projectPath.slice("slug:".length)
            : projectPath !== "<unknown>" ? basenameAnyPlatform(projectPath) : "unknown",
          session_keys: [],
          session_ids: [],
          counts: { human_requests: 0, decisions: 0, file_changes: 0, tests: 0, commits: 0 },
        });
      }
      const project = projects.get(key);
      if (!project.session_keys.includes(sessionKey)) project.session_keys.push(sessionKey);
      if (!project.session_ids.includes(session.session_id)) project.session_ids.push(session.session_id);
      project.counts.human_requests += (session.human_requests || []).filter((item) => !item.cwd || pathIsWithin(String(item.cwd), projectPath)).length;
      project.counts.decisions += (session.decisions || []).filter(evidenceBelongsToProject).length;
      project.counts.file_changes += (session.file_changes || []).filter((item) => {
        const filePath = item.raw_path ?? item.path;
        return typeof filePath === "string" && pathIsWithin(filePath, projectPath);
      }).length;
      project.counts.tests += (session.tests || []).filter(evidenceBelongsToProject).length;
      project.counts.commits += (session.commits || []).filter(evidenceBelongsToProject).length;
    }
  }
  return [[...projects.keys()].sort().map((key) => projects.get(key)), externalEvidence];
}

export function buildDocument(sources, selectedDate, timezone, timezoneRequested, timezoneResolved, maxText, scope = "all") {
  if (!new Set(["development", "all"]).has(scope)) throw new Error(`unsupported scan scope: ${scope}`);
  const grouped = new Map();
  const diagnostics = [];
  let recordsRead = 0;
  let recordsInDate = 0;
  for (const source of sources) {
    const [records, sourceDiagnostics] = readRecords(source, timezone, maxText);
    diagnostics.push(...sourceDiagnostics);
    recordsRead += records.length;
    recordsInDate += records.filter((record) => recordInDate(record, selectedDate)).length;
    for (const record of records) {
      const sessionId = canonicalSessionId(record);
      if (!sessionId) continue;
      const host = record.source.host || "claude";
      const sessionKey = `${host}:${sessionId}`;
      if (!grouped.has(sessionKey)) grouped.set(sessionKey, { host, sessionId, records: [] });
      grouped.get(sessionKey).records.push(record);
    }
  }

  const sessions = [];
  let sessionsExamined = 0;
  let sessionsFilteredNonDevelopment = 0;
  for (const { sessionId, records } of grouped.values()) {
    const session = buildSession(sessionId, records, selectedDate, maxText);
    if (!session) continue;
    sessionsExamined += 1;
    const developmentSignals = developmentSessionReasons(session);
    session.diagnostics.development_signals = developmentSignals;
    if (scope === "development" && developmentSignals.length === 0) {
      sessionsFilteredNonDevelopment += 1;
      continue;
    }
    sessions.push(scope === "development" ? filterDevelopmentSession(session) : session);
  }
  sessions.sort((left, right) => left.first_selected_at.localeCompare(right.first_selected_at) || left.session_key.localeCompare(right.session_key));
  const [projects, externalPathEvidence] = projectIndex(sessions);
  return {
    schema_version: SCHEMA_VERSION,
    scan: {
      date: selectedDate,
      timezone_requested: timezoneRequested ?? null,
      timezone_resolved: timezoneResolved,
      scope,
      subagent_mode: "metadata_only",
      hosts: [...new Set(sources.map((source) => source.host))].sort(),
      sources: [...sources],
    },
    diagnostics: {
      files_discovered: sources.length,
      records_read: recordsRead,
      records_in_date: recordsInDate,
      sessions_examined: sessionsExamined,
      sessions_filtered_non_development: sessionsFilteredNonDevelopment,
      sessions_matched: sessions.length,
      items: diagnostics,
    },
    projects,
    external_path_evidence: externalPathEvidence,
    sessions,
  };
}

function stablePrettyJson(value) {
  const sortRecursively = (item) => {
    if (Array.isArray(item)) return item.map(sortRecursively);
    if (isMapping(item)) {
      return Object.fromEntries(Object.keys(item).sort().map((key) => [key, sortRecursively(item[key])]));
    }
    return item;
  };
  return JSON.stringify(sortRecursively(value), null, 2);
}

export function writeDocument(document, output, sourcePaths, force) {
  const rendered = stablePrettyJson(document);
  if (output == null) {
    process.stdout.write(rendered + "\n");
    return;
  }
  const outputPath = expandUser(String(output));
  const normalizedOutput = normalizePath(outputPath);
  const normalizedSources = new Set([...sourcePaths].map(normcase));
  if (normalizedSources.has(normcase(normalizedOutput))) {
    throw new Error("output path must not overwrite a transcript source");
  }
  const parent = path.dirname(outputPath);
  if (!fs.existsSync(parent) || !fs.statSync(parent).isDirectory()) {
    throw new Error(`output parent does not exist: ${parent}`);
  }
  if (fs.existsSync(outputPath) && !force) {
    throw new Error(`output already exists; pass --force to replace it: ${outputPath}`);
  }
  const temporary = path.join(parent, `.${path.basename(outputPath)}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`);
  fs.writeFileSync(temporary, rendered + "\n", { encoding: "utf8", flag: "wx" });
  try {
    fs.renameSync(temporary, outputPath);
  } catch (error) {
    try {
      fs.unlinkSync(temporary);
    } catch (cleanupError) {
      if (cleanupError?.code !== "ENOENT") throw cleanupError;
    }
    throw error;
  }
}

function optionValue(argv, index, option) {
  const argument = argv[index];
  const equals = argument.indexOf("=");
  if (equals !== -1) return [argument.slice(equals + 1), index];
  if (index + 1 >= argv.length || argv[index + 1].startsWith("--")) {
    throw new Error(`argument ${option}: expected one argument`);
  }
  return [argv[index + 1], index + 1];
}

export function parseArgs(argv) {
  const args = {
    date: null,
    timezone_name: "+08:00",
    claude_projects_root: [],
    claude_session_root: [],
    codex_sessions_root: [],
    dsh_sessions_root: [],
    wiscode_sessions_root: [],
    namiwork_sessions_root: [],
    hosts: [],
    scope: "all",
    output: null,
    force: false,
    max_text_chars: 4000,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const option = argument.split("=", 1)[0];
    if (argument === "-h" || argument === "--help") {
      args.help = true;
    } else if (option === "--date") {
      let value;
      [value, index] = optionValue(argv, index, "--date");
      args.date = parseDate(value);
    } else if (option === "--timezone") {
      [args.timezone_name, index] = optionValue(argv, index, "--timezone");
    } else if (option === "--projects-root" || option === "--claude-projects-root") {
      let value;
      [value, index] = optionValue(argv, index, option);
      args.claude_projects_root.push(value);
    } else if (option === "--session-root" || option === "--claude-session-root") {
      let value;
      [value, index] = optionValue(argv, index, option);
      args.claude_session_root.push(value);
    } else if (option === "--codex-sessions-root") {
      let value;
      [value, index] = optionValue(argv, index, "--codex-sessions-root");
      args.codex_sessions_root.push(value);
    } else if (option === "--dsh-sessions-root") {
      let value;
      [value, index] = optionValue(argv, index, "--dsh-sessions-root");
      args.dsh_sessions_root.push(value);
    } else if (option === "--wiscode-sessions-root") {
      let value;
      [value, index] = optionValue(argv, index, "--wiscode-sessions-root");
      args.wiscode_sessions_root.push(value);
    } else if (option === "--namiwork-sessions-root") {
      let value;
      [value, index] = optionValue(argv, index, "--namiwork-sessions-root");
      args.namiwork_sessions_root.push(value);
    } else if (option === "--host") {
      let value;
      [value, index] = optionValue(argv, index, "--host");
      if (!["claude", "codex", "dsh", "wiscode", "namiwork"].includes(value)) {
        throw new Error(`argument --host: invalid choice: ${JSON.stringify(value)} (choose from 'claude', 'codex', 'dsh', 'wiscode', 'namiwork')`);
      }
      args.hosts.push(value);
    } else if (option === "--scope") {
      [args.scope, index] = optionValue(argv, index, "--scope");
      if (!new Set(["development", "all"]).has(args.scope)) {
        throw new Error(`argument --scope: invalid choice: ${JSON.stringify(args.scope)} (choose from 'development', 'all')`);
      }
    } else if (option === "--output") {
      [args.output, index] = optionValue(argv, index, "--output");
    } else if (argument === "--force") {
      args.force = true;
    } else if (option === "--max-text-chars") {
      let value;
      [value, index] = optionValue(argv, index, "--max-text-chars");
      if (!/^[+-]?\d+$/.test(value)) throw new Error(`argument --max-text-chars: invalid int value: ${JSON.stringify(value)}`);
      args.max_text_chars = Number(value);
    } else {
      throw new Error(`unrecognized arguments: ${argument}`);
    }
  }
  if (args.help) return args;
  if (args.date == null) throw new Error("the following arguments are required: --date");
  if (args.claude_projects_root.length > 0 && args.claude_session_root.length > 0) {
    throw new Error("argument --claude-session-root/--session-root: not allowed with argument --claude-projects-root/--projects-root");
  }
  args.projects_root = args.claude_projects_root;
  args.session_root = args.claude_session_root;
  return args;
}

export function selectedHosts(args) {
  if (args.hosts.length > 0) return new Set(args.hosts);
  const explicit = new Set();
  if (args.claude_projects_root.length > 0 || args.claude_session_root.length > 0) explicit.add("claude");
  if (args.codex_sessions_root.length > 0) explicit.add("codex");
  if (args.dsh_sessions_root.length > 0) explicit.add("dsh");
  if (args.wiscode_sessions_root.length > 0) explicit.add("wiscode");
  if (args.namiwork_sessions_root.length > 0) explicit.add("namiwork");
  return explicit.size ? explicit : new Set(["claude", "codex", "dsh", "wiscode", "namiwork"]);
}

function printCliError(message) {
  process.stderr.write("usage: scan_sessions.mjs [-h] --date DATE [--timezone TIMEZONE_NAME]\n");
  process.stderr.write("                         [--claude-projects-root ROOT | --claude-session-root ROOT]\n");
  process.stderr.write("                         [--codex-sessions-root ROOT]\n");
  process.stderr.write("                         [--dsh-sessions-root ROOT]\n");
  process.stderr.write("                         [--wiscode-sessions-root ROOT]\n");
  process.stderr.write("                         [--namiwork-sessions-root ROOT]\n");
  process.stderr.write("                         [--host HOST]\n");
  process.stderr.write("                         [--scope {development,all}]\n");
  process.stderr.write("                         [--output OUTPUT] [--force]\n");
  process.stderr.write("                         [--max-text-chars MAX_TEXT_CHARS]\n");
  process.stderr.write(`scan_sessions.mjs: error: ${message}\n`);
}

export function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
    if (args.help) {
      process.stdout.write(HELP);
      return 0;
    }
    if (args.max_text_chars <= 0) throw new Error("--max-text-chars must be greater than zero");
    const [timezone, timezoneResolved] = resolveTimezone(args.timezone_name);
    const hosts = selectedHosts(args);
    const explicitRootHosts = [
      ["claude", args.claude_projects_root.length > 0 || args.claude_session_root.length > 0],
      ["codex", args.codex_sessions_root.length > 0],
      ["dsh", args.dsh_sessions_root.length > 0],
      ["wiscode", args.wiscode_sessions_root.length > 0],
      ["namiwork", args.namiwork_sessions_root.length > 0],
    ];
    for (const [host, hasRoot] of explicitRootHosts) {
      if (hasRoot && !hosts.has(host)) throw new Error(`explicit ${host} root requires --host ${host}`);
    }
    const sources = discoverTranscripts(
      hosts.has("claude") ? args.claude_projects_root : [],
      hosts.has("claude") ? args.claude_session_root : [],
      hosts.has("codex") ? args.codex_sessions_root : [],
      hosts.has("dsh") ? args.dsh_sessions_root : [],
      hosts,
      hosts.has("wiscode") ? args.wiscode_sessions_root : [],
      hosts.has("namiwork") ? args.namiwork_sessions_root : [],
    );
    const document = buildDocument(
      sources,
      args.date,
      timezone,
      args.timezone_name,
      timezoneResolved,
      args.max_text_chars,
      args.scope,
    );
    writeDocument(document, args.output, new Set(sources.map((source) => source.path)), args.force);
    return 0;
  } catch (error) {
    printCliError(error.message);
    return 2;
  }
}

export {
  buildParser as build_parser,
  buildDocument as build_document,
  buildSession as build_session,
  canonicalSessionId as canonical_session_id,
  classifyCommand as classify_command,
  classifyTool as classify_tool,
  cleanHumanText as clean_human_text,
  discoverTranscripts as discover_transcripts,
  developmentSessionReasons as development_session_reasons,
  filterDevelopmentSession as filter_development_session,
  extractDecisionAnswers as extract_decision_answers,
  extractExitCode as extract_exit_code,
  extractText as extract_text,
  isRealHuman as is_real_human,
  isDevelopmentPath as is_development_path,
  isDevelopmentText as is_development_text,
  iterContentBlocks as iter_content_blocks,
  jsonSha256 as json_sha256,
  normalizePath as normalize_path,
  parseCommit as parse_commit,
  parseDate as parse_date,
  parseTimestamp as parse_timestamp,
  pathIsWithin as path_is_within,
  selectedHosts as selected_hosts,
  projectIndex as project_index,
  readRecords as read_records,
  recordInDate as record_in_date,
  scanZstdFrames as scan_zstd_frames,
  dshTimestamp as dsh_timestamp,
  resolveTimezone as resolve_timezone,
  resultStatus as result_status,
  sanitizeText as sanitize_text,
  sanitizeToolInput as sanitize_tool_input,
  stripTagBlock as strip_tag_block,
  subagentMetadata as subagent_metadata,
  summarizeResult as summarize_result,
  windowsPathParts as windows_path_parts,
  writeDocument as write_document,
};

function isCliEntry() {
  if (!process.argv[1]) return false;
  try {
    return pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
  } catch {
    return fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
  }
}

if (isCliEntry()) {
  process.exitCode = main();
}

#!/usr/bin/env node
// Node.js 20+, bundled rich-text dependencies. Preview is read-only; apply needs explicit confirmation.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { collaborativeContent, responsiveTables } from './richtext.mjs';

const API_BASE = 'https://pms-ba.agent-auth.qihoo.net/api';
const DEFAULT_CONFIG = path.join(os.homedir(), '.agent-forge/pms-sync/config.json');
const DEFAULT_RUNTIME = path.join(os.homedir(), '.agent-forge/pms-sync/runtime');
const hash = value => createHash('sha256').update(value).digest('hex');
const escape = text => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export class AuthorizationRequired extends Error {}
export class DependencyRequired extends Error {}

export function projectId(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('请提供有效的 PMS 项目链接。'); }
  const match = /^\/projects-detail\/([1-9]\d*)\/?$/.exec(url.pathname);
  if (!['http:', 'https:'].includes(url.protocol) || url.host !== 'pms.ba.qihoo.net' || url.username || url.password || !match || !Number.isSafeInteger(Number(match[1]))) {
    throw new Error('请提供有效的 PMS 项目链接：.../projects-detail/<项目ID>');
  }
  return Number(match[1]);
}

export function loadConfig(file = DEFAULT_CONFIG) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

export function saveConfig(file = DEFAULT_CONFIG, targets = {}) {
  const config = loadConfig(file);
  for (const key of ['daily_url', 'weekly_url']) {
    if (targets[key] !== undefined) { projectId(targets[key]); config[key] = targets[key]; }
  }
  if (config.daily_url && config.weekly_url && projectId(config.daily_url) === projectId(config.weekly_url)) {
    throw new Error('日报与周报需配置独立项目，不能竞争同一周的进展。');
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  return config;
}

function pathEntries(env, platform) {
  return (env.PATH || env.Path || '').split(platform === 'win32' ? ';' : ':').filter(Boolean).map(directory => directory.replace(/^"|"$/g, ''));
}
const managedSso = runtime => path.join(runtime, 'node_modules/@q/qihoo-sso-cli/bin/qihoo-sso-cli.js');

export function ssoCommand(env = process.env, platform = process.platform, runtime = DEFAULT_RUNTIME) {
  // npm's Windows .cmd cannot be spawned without a shell. Resolve its JS target instead.
  for (const directory of pathEntries(env, platform)) {
    if (platform !== 'win32') {
      const executable = path.resolve(directory, 'qihoo-sso-cli');
      try { fs.accessSync(executable, fs.constants.X_OK); return [executable]; } catch { continue; }
    }
    const shim = path.join(directory, 'qihoo-sso-cli.cmd');
    if (!fs.existsSync(shim)) continue;
    const match = /"%dp0%[\\/]([^"\r\n]+\.(?:c?js|mjs))"/i.exec(fs.readFileSync(shim, 'utf8'));
    if (match) {
      const script = path.resolve(path.dirname(shim), match[1].replaceAll('\\', path.sep));
      if (fs.existsSync(script)) return [process.execPath, script];
    }
  }
  const script = managedSso(runtime);
  if (fs.existsSync(script)) return [process.execPath, script];
  throw new DependencyRequired('未安装 qihoo-sso-cli；请运行 setup，取得用户安装确认后自动安装认证依赖。');
}

export function setupSso({ confirmed = false, env = process.env, platform = process.platform, runtime = DEFAULT_RUNTIME, run = spawnSync } = {}) {
  if (['PMS_SYNC_TOKEN', 'PMS_PROJECT_TOOLS_TOKEN', 'X_AGENT_AUTH'].some(key => env[key]?.trim())) return { status: 'ready', installed: false, authentication: 'environment' };
  let command; let installed = false;
  try { command = ssoCommand(env, platform, runtime); }
  catch (error) {
    if (!(error instanceof DependencyRequired)) throw error;
    if (!confirmed) throw error;
    let npm = ['npm'];
    if (platform === 'win32') {
      const entry = [...pathEntries(env, platform), path.dirname(process.execPath)]
        .map(directory => path.join(directory, 'node_modules/npm/bin/npm-cli.js')).find(file => fs.existsSync(file));
      if (!entry) throw new Error('未找到 npm，无法安装认证依赖；请修复 Node.js/npm 安装后重试。');
      npm = [process.execPath, entry];
    }
    // Keep dependencies out of projects and plugin caches; no global npm or PATH changes.
    fs.mkdirSync(runtime, { recursive: true });
    const result = run(npm[0], [...npm.slice(1), 'install', '--prefix', runtime, '--no-save', '--package-lock=false', '--no-audit', '--no-fund', '--ignore-scripts',
      '--registry=https://registry.qnpm.qihoo.net/', '@q/qihoo-sso-cli'], { encoding: 'utf8', windowsHide: true, timeout: 300000, env });
    if (result.status !== 0) throw new Error('认证依赖安装失败；请检查 npm、企业网络/VPN、企业源访问及用户目录权限，不自动重试。');
    if (!fs.existsSync(managedSso(runtime))) throw new Error('认证依赖安装后校验失败：未找到 CLI 入口，不继续授权。');
    command = [process.execPath, managedSso(runtime)]; installed = true;
  }
  const verified = run(command[0], [...command.slice(1), '--version'], { encoding: 'utf8', windowsHide: true, timeout: 30000, env });
  if (verified.status !== 0) throw new Error('认证 CLI 可执行校验失败；不自动覆盖既有安装，不继续授权。');
  return { status: 'ready', installed, command };
}

export function getToken(env = process.env, run = spawnSync) {
  for (const key of ['PMS_SYNC_TOKEN', 'PMS_PROJECT_TOOLS_TOKEN', 'X_AGENT_AUTH']) {
    if (env[key]?.trim()) return env[key].trim().replace(/^Bearer\s+/i, '');
  }
  const [command, ...prefix] = ssoCommand(env);
  const result = run(command, [...prefix, 'app', 'pms-ba', '-tool', env.PMS_SYNC_TOOL_NAME || 'pms-project-tools-skill', '--reason', '同步 task-hub 日周报到 PMS'],
    { encoding: 'utf8', windowsHide: true, timeout: 120000, env });
  let data;
  try { data = JSON.parse(result.stdout); } catch { throw new Error('统一认证未返回有效结果；请检查 qihoo-sso-cli 安装及登录状态。'); }
  if (data?.errcode === 408) throw new AuthorizationRequired('请在推推「智能体授权小助手」批准 PMS 授权，批准后重新运行同一命令。');
  if (result.status !== 0 || data?.errcode !== 0 || typeof data.app_token !== 'string' || !data.app_token.trim()) {
    throw new Error('PMS 授权失败；请检查登录、权限及工具注册。');
  }
  return data.app_token.trim().replace(/^Bearer\s+/i, '');
}

export class Pms {
  constructor(token = getToken(), request = fetch) { this.token = token; this.request = request; }
  async call(method, endpoint, payload) {
    let result;
    try {
      const url = new URL(API_BASE + endpoint);
      const options = { method, headers: { 'X-Agent-Auth': 'Bearer ' + this.token }, redirect: 'error', signal: AbortSignal.timeout(30000) };
      if (method === 'GET') url.search = new URLSearchParams(payload).toString();
      else { options.headers['Content-Type'] = 'application/json'; options.body = JSON.stringify(payload); }
      const response = await this.request(url, options);
      if (!response.ok) throw new Error('HTTP failure');
      result = await response.json();
    } catch {
      throw new Error(method === 'GET' ? 'PMS 查询失败。' : 'PMS 写入结果未确认；请先查询当前内容，不要直接重试创建。');
    }
    if (result?.code !== 0) {
      const code = Number.isInteger(result?.code) ? result.code : 'unknown';
      throw new Error(`PMS ${endpoint} 失败（业务 code=${code}）。`);
    }
    return result.data;
  }
  get(endpoint, params) { return this.call('GET', endpoint, params); }
  post(endpoint, payload) { return this.call('POST', endpoint, payload); }
}

function dateValue(day) {
  const value = new Date(day + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(value.getTime()) || value.toISOString().slice(0, 10) !== day) throw new Error('日期必须是有效的 YYYY-MM-DD。');
  return value;
}
function addDays(day, offset) { const value = dateValue(day); value.setUTCDate(value.getUTCDate() + offset); return value.toISOString().slice(0, 10); }
export function weekStart(day) { const value = dateValue(day); return addDays(day, -((value.getUTCDay() + 6) % 7)); }
const shortDay = day => day.slice(5).replace('-', '.');

export function extractReport(text, kind, day) {
  if (!['daily', 'weekly'].includes(kind)) throw new Error('报告类型必须为 daily 或 weekly。');
  const monday = weekStart(day);
  const wanted = kind === 'daily' ? `${day} 日报` : `${monday} ~ ${addDays(monday, 4)} 周报`;
  const matches = title => {
    if (kind === 'daily') return title === wanted;
    const range = /^(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})\s+周报$/.exec(title);
    if (!range || range[1] !== monday) return false;
    try { dateValue(range[2]); } catch { return false; }
    return range[2] >= monday && range[2] <= addDays(monday, 4);
  };
  const headings = [...text.matchAll(/^##[ \t]+([^\r\n]+)\r?$/gm)];
  const reports = headings.flatMap((heading, index) => matches(heading[1].trim())
    ? [text.slice(heading.index, headings[index + 1]?.index ?? text.length).trim()] : []);
  if (reports.length !== 1) throw new Error(`需恰好一份「${wanted}」，当前找到 ${reports.length} 份；请明确选择源报告。`);
  return reports[0];
}

export function dailyItems(report) {
  const items = report.split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith('【'));
  if (!items.length) throw new Error('日报没有可选择的「【项目】事项：进展」条目。');
  return items;
}
function chooseItems(report, selected, edits = {}) {
  const items = dailyItems(report);
  if (!Array.isArray(selected) || !selected.length || new Set(selected).size !== selected.length || selected.some(i => !Number.isInteger(i) || i < 1 || i > items.length)) {
    throw new Error('日报必须先交互选择有效且不重复的条目序号；未选择不执行同步。');
  }
  if (!edits || typeof edits !== 'object' || Array.isArray(edits) || Object.entries(edits).some(([id, text]) => !/^[1-9]\d*$/.test(id) || !selected.includes(Number(id)) || typeof text !== 'string' || !text.trim())) {
    throw new Error('编辑内容必须为已选条目的非空文本。');
  }
  return items.flatMap((text, index) => selected.includes(index + 1) ? [(edits[index + 1] ?? text).trim()] : []);
}

export function readSelection(selection, { date, report, source, url }) {
  if (!selection || selection.date !== date || selection.project_url !== url || typeof selection.source_file !== 'string'
      || path.resolve(selection.source_file) !== path.resolve(report) || selection.source_sha256 !== hash(source) || !Array.isArray(selection.selected_items)) {
    throw new Error('选择已过期或源报告/目标发生变化，请重新生成交互卡。');
  }
  const original = extractReport(source.toString('utf8'), 'daily', date);
  const items = dailyItems(original);
  const selected = selection.selected_items.map(item => item?.id);
  chooseItems(original, selected);
  const edits = {};
  for (const item of selection.selected_items) {
    if ((item.original_text ?? item.text) !== items[item.id - 1]) throw new Error('条目原文发生变化，请重新选择。');
    edits[item.id] = item.text;
  }
  chooseItems(original, selected, edits);
  return { selected, edits };
}

function plain(html) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return html.replace(/<[^>]*>/g, '').replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, entity) => {
    if (!entity.startsWith('#')) return entities[entity.toLowerCase()];
    const point = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return point <= 0x10ffff ? String.fromCodePoint(point) : whole;
  }).trim();
}

function tables(html) {
  // Retain raw offsets, including attributes containing '>'; never serialize surrounding HTML.
  const found = []; let depth = 0; let table; let row; let cell;
  for (const token of html.matchAll(/<!--[\s\S]*?-->|<\/?[a-z][a-z\d:-]*(?:\s+(?:[^'">]|"[^"]*"|'[^']*')*)?\s*\/?\s*>/gi)) {
    if (token[0].startsWith('<!--')) continue;
    const tag = /^<(\/?)([a-z][a-z\d:-]*)/i.exec(token[0]);
    const closing = !!tag[1]; const name = tag[2].toLowerCase();
    if (name === 'table' && !closing) { depth++; if (depth === 1) { table = []; found.push(table); } }
    if (depth === 1) {
      if (name === 'tr' && !closing) {
        if (row || cell) throw new Error('周表结构不完整，停止同步。');
        row = []; table.push(row);
      }
      if (['td', 'th'].includes(name)) {
        if (!closing) {
          if (!row || cell) throw new Error('周表结构不完整，停止同步。');
          cell = { start: token.index + token[0].length, tag: name, rowspan: Number(/\browspan="(\d+)"/i.exec(token[0])?.[1] || 1) }; row.push(cell);
        } else {
          if (!cell) throw new Error('周表结构不完整，停止同步。');
          cell.end = token.index; cell.text = plain(html.slice(cell.start, cell.end)); cell = undefined;
        }
      }
      if (name === 'tr' && closing) {
        if (!row?.length || cell) throw new Error('周表结构不完整，停止同步。');
        row.at(-1).rowEnd = token.index + token[0].length; row = undefined;
      }
      if (name === 'table' && closing && (row || cell)) throw new Error('周表结构不完整，停止同步。');
    }
    if (name === 'table' && closing) depth--;
  }
  if (depth !== 0 || row || cell) throw new Error('周表结构不完整，停止同步。');
  return found;
}

export function dailyTable(day) {
  const monday = weekStart(day);
  const rows = Array.from({ length: 5 }, (_, i) => `<tr><td>${shortDay(addDays(monday, i))}</td><td><p></p></td></tr>`).join('');
  return '<div class="node-table"><div class="scrollWrapper"><table class="styled-table"><tbody><tr><th>日期</th><th>进度</th></tr>' + rows + '</tbody></table></div></div>';
}

export function replaceDay(html, day, items) {
  const value = dateValue(day);
  const candidates = tables(html).filter(rows => rows[0]?.length === 2 && rows[0][0].text === '日期' && rows[0][1].text === '进度');
  if (candidates.length !== 1 || candidates[0].some(row => row.length !== 2)) throw new Error('当前进展不是唯一的「日期/进度」周表；请确认旧格式转换或目标记录。');
  const body = '<ul>' + items.map(item => '<li><p>' + escape(item).replace(/\r?\n/g, '<br>') + '</p></li>').join('') + '</ul>';
  const matches = candidates[0].slice(1).filter(row => [day, shortDay(day), `${value.getUTCMonth() + 1}.${value.getUTCDate()}`].includes(row[0].text));
  if (matches.length > 1) throw new Error('周表中当天出现多行，请先确认要更新的行。');
  if (matches.length) {
    const cell = matches[0][1]; return html.slice(0, cell.start) + body + html.slice(cell.end);
  }
  const insertion = candidates[0].at(-1).at(-1).rowEnd;
  return html.slice(0, insertion) + `<tr><td>${shortDay(day)}</td><td>${body}</td></tr>` + html.slice(insertion);
}

function inlineHtml(text) {
  const tags = [];
  let result = escape(text.replace(/<\/?(?:ul|ol|li|p|strong|em)>|<br\s*\/?>/gi, tag => { tags.push(tag); return `\0${tags.length - 1}\0`; }));
  result = result.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  return result.replace(/\0(\d+)\0/g, (_, index) => tags[Number(index)]);
}

function validateWeeklyTable(html) {
  // This is a restricted report format, not a general-purpose HTML sanitizer.
  const parents = { table: [], thead: ['table'], tbody: ['table'], tr: ['table', 'thead', 'tbody'], th: ['tr'], td: ['tr'],
    ul: ['td', 'th', 'li'], ol: ['td', 'th', 'li'], li: ['ul', 'ol'], p: ['td', 'th', 'li'],
    strong: ['td', 'th', 'li', 'p', 'strong', 'em'], em: ['td', 'th', 'li', 'p', 'strong', 'em'], br: ['td', 'th', 'li', 'p', 'strong', 'em'] };
  const stack = []; let offset = 0;
  const checkText = text => {
    if (/[<>]/.test(text) || (text.trim() && !['td', 'th', 'li', 'p', 'strong', 'em'].includes(stack.at(-1)))) throw new Error('周报 HTML 文本或表格结构无效。');
  };
  for (const token of html.matchAll(/<[^>]*>/g)) {
    checkText(html.slice(offset, token.index)); offset = token.index + token[0].length;
    const match = /^<(\/?)([a-z]+)((?:\s+(?:rowspan="[1-9]\d*"|style="[^"]*"))*)\s*(\/?)>$/i.exec(token[0]);
    if (!match) throw new Error('周报 HTML 只允许报告标签、rowspan 和内联样式，不允许脚本或事件属性。');
    const [, closing, rawName, rawAttrs, selfClosing] = match; const name = rawName.toLowerCase();
    const entries = [...rawAttrs.matchAll(/\s+(rowspan|style)="([^"]*)"/gi)].map(item => [item[1].toLowerCase(), item[2]]);
    const attrs = new Map(entries);
    if (attrs.size !== entries.length || (closing && attrs.size) || !Object.hasOwn(parents, name)
        || (attrs.has('rowspan') && name !== 'td') || (selfClosing && name !== 'br')) throw new Error('周报 HTML 标签或合并属性无效。');
    if (/[\\<>@]|\/\*|url\s*\(|expression\s*\(|(?:https?|javascript|vbscript)\s*:|(?:behavior|-moz-binding)\s*:/i.test(attrs.get('style') || '')) throw new Error('周报 HTML 样式不能包含外部资源或可执行内容。');
    if (closing) {
      if (name === 'br' || stack.pop() !== name) throw new Error('周报 HTML 标签未正确闭合。');
    } else {
      if (name === 'table' ? stack.length : !parents[name].includes(stack.at(-1))) throw new Error('周报 HTML 表格或列表层级无效。');
      if (name !== 'br') stack.push(name);
    }
  }
  checkText(html.slice(offset));
  if (stack.length) throw new Error('周报 HTML 标签未正确闭合。');
  const found = tables(html); const rows = found[0];
  if (found.length !== 1 || rows.length < 2 || JSON.stringify(rows[0].map(cell => cell.text)) !== JSON.stringify(['项目', '任务', '完成情况'])
      || rows[0].some(cell => cell.tag !== 'th' || cell.rowspan !== 1)) throw new Error('周报 HTML 表头必须为「项目 | 任务 | 完成情况」，且包含任务行。');
  let remaining = 0;
  for (const [index, row] of rows.slice(1).entries()) {
    const continued = remaining > 0;
    if (row.length !== (continued ? 2 : 3) || row.some(cell => cell.tag !== 'td' || cell.text === '^')
        || row.slice(continued ? 0 : 1).some(cell => cell.rowspan !== 1)) throw new Error('周报 HTML 仅项目列允许合并，其他两列每行独立填写。');
    remaining = continued ? remaining - 1 : row[0].rowspan - 1;
    if (!Number.isSafeInteger(remaining) || remaining > rows.length - index - 2) throw new Error('周报 HTML 项目合并超出任务行范围。');
  }
}

export function weeklyHtml(report) {
  const lines = report.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!lines[0]?.startsWith('## ')) throw new Error('周报需要 task-hub 的周期标题。');
  const wrap = table => '<h2>' + escape(lines[0].slice(3)) + '</h2><div class="node-table"><div class="scrollWrapper">' + table + '</div></div>';
  const sourceHtml = report.slice(report.indexOf('\n') + 1).trim();
  if (/^<table(?:\s|>)/i.test(sourceHtml)) {
    validateWeeklyTable(sourceHtml);
    return wrap(sourceHtml.replace(/^<table>/i, '<table class="styled-table">'));
  }
  if (lines.length < 4 || !lines[0].startsWith('## ') || lines.slice(1).some(line => !line.startsWith('|') || !line.endsWith('|'))) throw new Error('周报需要 task-hub 的周期标题与完整 Markdown 三列表格。');
  const rows = lines.slice(1).map(line => line.slice(1, -1).split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll('\\|', '|')));
  if (JSON.stringify(rows[0]) !== JSON.stringify(['项目', '任务', '完成情况']) || rows.some(row => row.length !== 3) || !rows[1].every(cell => /^:?-{3,}:?$/.test(cell))) throw new Error('周报表头必须为「项目 | 任务 | 完成情况」，且每行三列，分隔行有效。');
  const owners = [];
  const rendered = rows.slice(2).map(row => {
    if (row[0] !== '^') owners[2] = undefined;
    return row.flatMap((value, col) => {
      if (value === '^') {
        if (![0, 2].includes(col) || !owners[col]) throw new Error('周报续行标记缺少对应项目首行，不能跨项目合并。');
        owners[col].span++; return [];
      }
      const cell = { value: inlineHtml(value), span: 1 }; owners[col] = cell; return [cell];
    });
  });
  const body = rendered.map(row => '<tr>' + row.map(cell => `<td${cell.span > 1 ? ` rowspan="${cell.span}"` : ''}>${cell.value}</td>`).join('') + '</tr>').join('');
  return wrap('<table class="styled-table"><tbody><tr><th>项目</th><th>任务</th><th>完成情况</th></tr>' + body + '</tbody></table>');
}

export async function weekRecords(api, project, day, pageSize = 50) {
  const monday = weekStart(day); const found = []; const seen = new Set();
  for (let page = 1; ; page++) {
    const rows = await api.get('/project/progress/list', { project_id: project, page, size: pageSize });
    if (!Array.isArray(rows)) throw new Error('PMS 进展列表结构异常，停止同步。');
    for (const row of rows) {
      if (seen.has(row.id)) throw new Error('分页数据发生重复或变化，请重新预览。');
      seen.add(row.id);
      if (row.day && weekStart(row.day.slice(0, 10)) === monday && row.type === 1) found.push(row);
    }
    if (rows.length < pageSize) return found;
  }
}

function snapshot(record) {
  return record ? { ver: record.ver ?? null, update_time: record.update_time ?? null, content_hash: hash(record.content), file_ids: (record.all_files || []).map(file => file.id) } : null;
}

export async function buildPlan(api, url, kind, day, source, selected, edits = {}) {
  const report = extractReport(source, kind, day);
  const chosen = kind === 'daily' ? chooseItems(report, selected, edits) : null;
  const project = projectId(url);
  const info = await api.get('/project/info', { id: project });
  const rows = await weekRecords(api, project, day);
  if (rows.length > 1) throw new Error('本周存在多条项目进展，请先确认目标，不自动覆盖或删除。');
  const record = rows.length ? await api.get('/project/progress/info', { project_id: project, progress_id: rows[0].id }) : null;
  if (record ? !record.is_edit : !info.is_progress) throw new Error('没有新增或编辑该进展的权限。');
  const content = responsiveTables(kind === 'daily' ? replaceDay(record ? record.content : dailyTable(day), day, chosen) : weeklyHtml(report));
  return { schema: 'pms-sync/v1', kind, date: day, week_start: weekStart(day), project_url: url, project_id: project, project_title: info.title,
    progress_id: record?.id ?? null, before: snapshot(record), action: record ? (record.content === content ? 'unchanged' : 'update') : 'create',
    selected_items: chosen, content, file_ids: (record?.all_files || []).map(file => file.id) };
}

export async function applyPlan(api, plan) {
  if (plan.schema !== 'pms-sync/v1' || !['daily', 'weekly'].includes(plan.kind) || projectId(plan.project_url) !== plan.project_id || weekStart(plan.date) !== plan.week_start
      || !['create', 'update', 'unchanged'].includes(plan.action) || (plan.action === 'create') !== (plan.progress_id === null) || !Array.isArray(plan.file_ids) || typeof plan.content !== 'string') throw new Error('同步预览无效，请重新生成。');
  const rows = await weekRecords(api, plan.project_id, plan.date);
  if (JSON.stringify(rows.map(row => row.id)) !== JSON.stringify(plan.progress_id ? [plan.progress_id] : [])) throw new Error('本周记录已变化或出现冲突，请重新预览。');
  if (plan.progress_id) {
    const current = await api.get('/project/progress/info', { project_id: plan.project_id, progress_id: plan.progress_id });
    if (JSON.stringify(snapshot(current)) !== JSON.stringify(plan.before)) throw new Error('内容或版本已变化，请重新预览，避免覆盖他人修改。');
    if (!current.is_edit) throw new Error('当前没有编辑权限。');
  } else if (!(await api.get('/project/info', { id: plan.project_id })).is_progress) throw new Error('当前没有新增权限。');
  if (plan.action === 'unchanged') return { status: 'unchanged', progress_id: plan.progress_id };
  const payload = { project_id: plan.project_id, content: plan.content, content_yjs: collaborativeContent(plan.content), type: 1, no_notice: 1 };
  if (plan.file_ids.length) payload.file_ids = plan.file_ids;
  let progress = plan.progress_id;
  if (progress) { payload.id = progress; await api.post('/project/progress/edit', payload); }
  else {
    payload.day = plan.week_start;
    const result = await api.post('/project/progress/add', payload);
    if (!result?.id) throw new Error('新增结果未返回进展 ID，请先查询 PMS，不要重试创建。');
    progress = result.id;
  }
  let current;
  try { current = await api.get('/project/progress/info', { project_id: plan.project_id, progress_id: progress }); }
  catch { throw new Error(`写入已提交但回读失败（进展 ID=${progress}）；结果未确认，请先查询，不自动重试。`); }
  if (current.content !== plan.content) throw new Error('写入后正文回读不一致；结果待核验，不自动重试。');
  return { status: 'synced', action: plan.action, progress_id: progress, project_url: plan.project_url, date: plan.date };
}

export async function main(args = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    config: { type: 'string', default: DEFAULT_CONFIG }, 'daily-url': { type: 'string' }, 'weekly-url': { type: 'string' }, kind: { type: 'string' },
    date: { type: 'string', default: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10) }, report: { type: 'string' }, select: { type: 'string' }, selection: { type: 'string' }, out: { type: 'string' },
    plan: { type: 'string' }, confirmed: { type: 'boolean', default: false }, 'install-confirmed': { type: 'boolean', default: false }, help: { type: 'boolean' },
  } });
  if (values.help) return { usage: 'node pms_sync.mjs [--config PATH] setup [--install-confirmed] | targets | configure --daily-url URL --weekly-url URL | items/preview --kind daily|weekly --date YYYY-MM-DD --report FILE [--select 1,3 | --selection USER_SELECTION.json] [--out NEW_PLAN.json] | apply --plan PLAN.json --confirmed' };
  const command = positionals[0];
  if (positionals.length !== 1 || !['setup', 'targets', 'configure', 'items', 'preview', 'apply'].includes(command)) throw new Error('请指定 setup、targets、configure、items、preview 或 apply；使用 --help 查看用法。');
  if (command === 'setup') return setupSso({ confirmed: values['install-confirmed'] });
  if (command === 'targets') return { config_path: values.config, targets: loadConfig(values.config) };
  if (command === 'configure') {
    if (!values['daily-url'] && !values['weekly-url']) throw new Error('至少提供一个用户确认的日/周报 PMS 项目链接。');
    return saveConfig(values.config, { daily_url: values['daily-url'], weekly_url: values['weekly-url'] });
  }
  if (command === 'apply') {
    if (!values.confirmed) throw new Error('必须先向用户展示并确认同步预览，再传入 --confirmed。');
    if (!values.plan) throw new Error('缺少 --plan。');
    const plan = JSON.parse(fs.readFileSync(values.plan, 'utf8'));
    if (loadConfig(values.config)[plan.kind + '_url'] !== plan.project_url) throw new Error('目标配置发生变化，请重新预览。');
    if (hash(fs.readFileSync(plan.source_file)) !== plan.source_hash) throw new Error('源报告发生变化，请重新选择并预览。');
    return applyPlan(new Pms(), plan);
  }
  if (!values.report) throw new Error('缺少 --report。');
  const source = fs.readFileSync(values.report);
  const report = extractReport(source.toString('utf8'), values.kind, values.date);
  if (command === 'items') return values.kind === 'daily'
    ? { kind: values.kind, date: values.date, items: dailyItems(report).map((text, i) => ({ id: i + 1, text })) }
    : { kind: values.kind, date: values.date, report };
  if (!values.out || fs.existsSync(values.out)) throw new Error('--out 必须指定新的临时计划文件，不覆盖已有文件。');
  if (values.selection && values.select !== undefined) throw new Error('不能同时使用 --selection 和 --select。');
  if (values.selection && values.kind !== 'daily') throw new Error('--selection 仅用于日报选择及编辑。');
  let selected = values.select?.split(',').map(value => Number(value.trim()));
  let edits = {};
  if (values.kind === 'daily' && !values.selection) chooseItems(report, selected);
  if (values.kind === 'weekly') weeklyHtml(report);
  const url = loadConfig(values.config)[values.kind + '_url'];
  if (!url) throw new Error(`缺少 ${values.kind} 目标，请交互询问用户 PMS 项目链接后执行 configure。`);
  projectId(url);
  if (values.selection) ({ selected, edits } = readSelection(JSON.parse(fs.readFileSync(values.selection, 'utf8')), { date: values.date, report: values.report, source, url }));
  const plan = await buildPlan(new Pms(), url, values.kind, values.date, report, selected, edits);
  Object.assign(plan, { source_file: path.resolve(values.report), source_hash: hash(source) });
  fs.writeFileSync(values.out, JSON.stringify(plan, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  return { ...plan, plan_file: path.resolve(values.out) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(await main(), null, 2)); }
  catch (error) {
    const authorization = error instanceof AuthorizationRequired;
    const dependency = error instanceof DependencyRequired;
    console.log(JSON.stringify({ status: dependency ? 'dependency_required' : authorization ? 'authorization_required' : 'error', message: error.message }));
    process.exitCode = dependency ? 4 : authorization ? 3 : 1;
  }
}

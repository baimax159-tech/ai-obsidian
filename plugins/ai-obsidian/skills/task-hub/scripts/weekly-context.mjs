#!/usr/bin/env node
// Read-only evidence preparation, not an AI report generator or semantic quality judge.
import path from 'node:path';
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { indexTasks } from './index_tasks.mjs';

function isDate(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const value = new Date(day + 'T00:00:00Z');
  return Number.isFinite(value.getTime()) && value.toISOString().slice(0, 10) === day;
}
function addDays(day, offset) {
  const value = new Date(day + 'T00:00:00Z'); value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
}

export function collectWeeklyContext(root, day, asOf = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)) {
  if (!isDate(day) || !isDate(asOf)) throw new Error('日期必须为有效的 YYYY-MM-DD。');
  const weekday = new Date(day + 'T00:00:00Z').getUTCDay();
  const start = addDays(day, -((weekday + 6) % 7)); const end = addDays(start, 4);
  const cutoff = asOf < end ? asOf : end;
  if (cutoff < start) throw new Error('目标周尚未开始，不能生成未来工作事实。');
  const index = indexTasks(root);
  const plan = path.join(index.vault_root, '任务', day.slice(0, 4), '计划中.md');
  const headings = fs.existsSync(plan) ? [...fs.readFileSync(plan, 'utf8').matchAll(/^##\s+(.+?)\s*$/gm)].map(match => match[1]) : [];
  const project_order = [...new Set([...headings, ...index.tasks.map(task => task.project)].filter(Boolean))];
  const projectRanks = new Map(project_order.map((project, rank) => [project, rank]));
  const key = (file, line) => file + ':' + line;
  const byLocation = new Map(index.tasks.map(task => [key(task.file, task.line), task]));
  const parents = new Set(index.tasks.filter(task => task.parent_line).map(task => key(task.file, task.parent_line)));
  const candidates = []; const background = []; const warnings = [];
  const inWeek = date => isDate(date) && date >= start && date <= cutoff;
  function record(task, facts) {
    const ancestors = [];
    let parent = byLocation.get(key(task.file, task.parent_line));
    while (parent) {
      ancestors.unshift({ file: parent.file, line: parent.line, title: parent.title });
      parent = byLocation.get(key(parent.file, parent.parent_line));
    }
    return { file: task.file, line: task.line, project: task.project, task_id: task.task_id, title: task.title,
      current_status: task.status, dates: { start: task.start_date, planned_end: task.planned_end_date, completed: task.completed_date },
      facts, context_notes: task.notes.filter(note => !/^\d{4}-\d{2}-\d{2}[:：]/.test(note)), ancestors };
  }
  for (const task of index.tasks) {
    const warn = reason => warnings.push({ file: task.file, line: task.line, title: task.title, reason });
    for (const value of [task.start_date, task.planned_end_date, task.completed_date]) if (value && !isDate(value)) warn('invalid_date');
    if (task.status === 'x' && !task.completed_date) warn('missing_completion_date');
    if (task.completed_date && task.completed_date > cutoff) warn('completion_after_cutoff');
    const progress = [...task.progress];
    for (const note of task.notes) {
      const match = /^(\d{4}-\d{2}-\d{2})[:：]\s*(.+)$/.exec(note);
      if (match) progress.push({ date: match[1], text: match[2] });
    }
    const facts = [];
    if (task.status === 'x' && inWeek(task.completed_date)) facts.push({ type: 'completed', date: task.completed_date, text: task.title });
    const seen = new Set();
    for (const entry of progress) {
      const id = entry.date + ':' + entry.text;
      if (inWeek(entry.date) && !seen.has(id)) { facts.push({ type: 'progress', ...entry }); seen.add(id); }
    }
    // A start date can establish a start, not an outcome. Planned deadlines establish neither.
    if (task.status !== ' ' && inWeek(task.start_date)) facts.push({ type: 'started', date: task.start_date, text: task.title });
    if (facts.length) {
      if (!task.project) warn('missing_project');
      if (task.status === ' ') warn('status_needs_review');
      candidates.push(record(task, facts));
    } else {
      const container = parents.has(key(task.file, task.line)) && !task.start_date && !task.planned_end_date && !task.completed_date;
      if (!container && ['/', '?'].includes(task.status) && (!task.start_date || task.start_date <= cutoff)) background.push(record(task, []));
    }
  }
  const byProject = (a, b) => (projectRanks.get(a.project) ?? project_order.length) - (projectRanks.get(b.project) ?? project_order.length);
  candidates.sort(byProject); background.sort(byProject);
  return { schema: 'task-hub/weekly-context/v1', vault_root: index.vault_root, period: { start, end, cutoff }, project_order,
    counts: { indexed_tasks: index.tasks.length, candidates: candidates.length, background: background.length },
    candidates, background, warnings };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { date: { type: 'string' }, 'as-of': { type: 'string' } } });
    if (positionals.length !== 1 || !values.date) throw new Error('usage: weekly-context.mjs <task-vault-root> --date YYYY-MM-DD [--as-of YYYY-MM-DD]');
    console.log(JSON.stringify(collectWeeklyContext(positionals[0], values.date, values['as-of']), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

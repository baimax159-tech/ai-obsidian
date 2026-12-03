#!/usr/bin/env node
// Generate a local, persistent chat selection card. No authentication or PMS requests.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { dailyItems, extractReport, loadConfig, projectId } from './pms_sync.mjs';

const escape = text => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export function createSelectionCard({ date, report, out, config }) {
  if (!date || !report || !out) throw new Error('需要 --date、--report 和 --out。');
  const url = loadConfig(config).daily_url;
  if (!url) throw new Error('缺少日报目标，请先交互确认并配置 PMS 项目链接。');
  const project = projectId(url);
  const source = fs.readFileSync(report);
  const items = dailyItems(extractReport(source.toString('utf8'), 'daily', date)).map((text, index) => ({ id: index + 1, text }));
  const data = { date, project_url: url, project_id: project, source_file: path.resolve(report),
    source_sha256: createHash('sha256').update(source).digest('hex'), items };
  const template = fs.readFileSync(new URL('../assets/daily-selection.html', import.meta.url), 'utf8');
  const fields = {
    ROOT: 'pms-daily-' + randomUUID(), DATE: date, PROJECT: String(project),
    RECORDS: items.map(item => `<div class="pms-record"><label class="form-check"><input class="form-check-input" type="checkbox" value="${item.id}"><span class="form-check-label">${escape(item.text)}</span></label><textarea class="form-control" aria-label="编辑第${item.id}条日报" rows="3" hidden disabled>${escape(item.text)}</textarea></div>`).join('\n'),
    DATA: JSON.stringify(data).replaceAll('<', '\\u003c'),
  };
  const html = template.replace(/__PMS_(ROOT|DATE|PROJECT|RECORDS|DATA)__/g, (_, key) => fields[key]);
  fs.writeFileSync(out, html, { flag: 'wx', mode: 0o600 });
  return { card_file: path.resolve(out), date, project_url: url, items_count: items.length, source_sha256: data.source_sha256 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({ options: { date: { type: 'string' }, report: { type: 'string' }, out: { type: 'string' }, config: { type: 'string' } } });
    console.log(JSON.stringify(createSelectionCard(values), null, 2));
  } catch (error) {
    console.log(JSON.stringify({ status: 'error', message: error.message }));
    process.exitCode = 1;
  }
}

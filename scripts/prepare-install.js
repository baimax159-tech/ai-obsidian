#!/usr/bin/env node
'use strict';

// Runs inside a standalone source distribution. Only generates a local host bundle.
const fs = require('fs');
const path = require('path');
const { parseArgs } = require('util');
const { adapters, pluginManifest, marketplace, mcpConfig, repositoryManifest } = require('../.adapters');
const { check, pluginNames, walk } = require('./plugin-check');

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
function writeJson(root, file, value) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(value, null, 2) + '\n');
}
function child(parent, target) {
  if (path.dirname(path.resolve(target)) !== path.resolve(parent)) throw new Error(`拒绝访问输出目录之外的路径：${target}`);
}
function removeChild(parent, target) {
  child(parent, target);
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 4 });
}

function prepareInstall(root, host) {
  if (!Object.hasOwn(adapters, host) || host === 'source') throw new Error('必须用 --host 指定 codex、claude、cursor、antigravity 或 wiscode；不会根据 Shell 自动猜测。');
  const adapter = adapters[host];
  const descriptor = path.join(root, 'distribution.json');
  if (!fs.existsSync(descriptor)) throw new Error('请在已克隆的源码分发包中运行；缺少 distribution.json。');
  const target = readJson(descriptor);
  if (typeof target.marketplaceName !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(target.marketplaceName)) throw new Error('分发包名称无效。');
  const sourceErrors = check(root, adapters.source);
  if (sourceErrors.length) throw new Error(sourceErrors.join('\n'));
  const names = pluginNames(root);
  const parent = path.join(root, 'dist', host);
  fs.mkdirSync(parent, { recursive: true });
  if (fs.realpathSync(parent) !== path.join(fs.realpathSync(root), 'dist', host)) throw new Error('拒绝使用指向分发包之外的安装输出目录。');
  const output = path.join(parent, target.marketplaceName);
  child(parent, output);
  if (fs.lstatSync(output, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('拒绝覆盖符号链接安装目录。');
  const temp = fs.mkdtempSync(path.join(parent, '.prepare-'));
  const staged = path.join(temp, 'new'); const previous = path.join(temp, 'previous');
  try {
    const lines = [`# ${target.marketplaceName} — ${host}`, '', '已生成本地宿主安装包。以下命令以本目录为工作目录；生成本身没有安装插件或修改宿主配置。', '', '## 安装', ''];
    if (adapter.install) lines.push('```bash', ...adapter.install(target.marketplaceName, names), '```', '');
    else lines.push(adapter.instructions, '', ...names.map(name => `- plugins/${name}`), '');
    lines.push('## 使用', '', '| 插件 | Skill | 调用 |', '| --- | --- | --- |');
    for (const name of names) {
      const source = path.join(root, 'plugins', name); const dest = path.join(staged, 'plugins', name);
      walk(source, (file, parts, entry) => {
        if (!entry.isFile() || ['plugin.json', 'wiscode-plugin.json', 'mcp.source.json', '.mcp.codex.json', '.mcp.claude.json'].includes(parts.join('/')) || /^\.(?:codex|claude)-plugin$/.test(parts[0])) return;
        const out = path.join(dest, ...parts); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.copyFileSync(file, out);
      });
      const mcpFile = path.join(source, 'mcp.source.json'); const hasMcp = fs.existsSync(mcpFile);
      const sharedMcp = hasMcp ? readJson(mcpFile) : null;
      const sourceMeta = readJson(path.join(source, 'plugin.json'));
      writeJson(dest, adapter.manifest, pluginManifest(adapter, sourceMeta, hasMcp));
      if (hasMcp && !adapter.nativeHosts) writeJson(dest, adapter.mcp, mcpConfig(adapter, sharedMcp));
      if (adapter.nativeHosts) for (const nativeHost of adapter.nativeHosts) {
        writeJson(dest, adapters[nativeHost].manifest, repositoryManifest(nativeHost, sourceMeta, hasMcp));
        if (sharedMcp) writeJson(dest, `.mcp.${nativeHost}.json`, mcpConfig(adapters[nativeHost], sharedMcp));
      }
      for (const skill of fs.readdirSync(path.join(dest, 'skills'), { withFileTypes: true }).filter(entry => entry.isDirectory())) {
        lines.push(`| ${name} | ${skill.name} | \`${adapter.skill(name, skill.name)}\` |`);
      }
    }
    const installers = names.filter(name => fs.existsSync(path.join(staged, 'plugins', name, 'mcp', 'install.cjs')));
    if (installers.length) lines.push('', '## 首次使用 MCP', '', '先安装依赖，再按各插件 README 填写本机配置；以下命令以本目录为基准：', '', '```bash', ...installers.map(name => `node ./plugins/${name}/mcp/install.cjs`), '```');
    fs.writeFileSync(path.join(staged, 'README.md'), lines.join('\n') + '\n');
    if (adapter.marketplace) writeJson(staged, adapter.marketplace, marketplace(adapter, target, names));
    const errors = check(staged, adapter);
    if (errors.length) throw new Error(errors.join('\n'));
    child(temp, previous);
    if (fs.existsSync(output)) fs.renameSync(output, previous);
    try { fs.renameSync(staged, output); }
    catch (error) { if (fs.existsSync(previous)) fs.renameSync(previous, output); throw error; }
    removeChild(temp, previous);
  } finally {
    if (!fs.existsSync(previous)) removeChild(parent, temp);
  }
  return output;
}

if (require.main === module) {
  try {
    const { values } = parseArgs({ options: { host: { type: 'string' }, help: { type: 'boolean' } } });
    if (values.help) console.log('node scripts/prepare-install.js --host codex|claude|cursor|antigravity|wiscode\n只生成 dist/<host>/<分发包名>，之后按生成目录 README 安装。');
    else console.log(`生成完成：${prepareInstall(path.resolve(__dirname, '..'), values.host)}\n请按生成目录的 README.md 完成宿主安装；更新时 git pull 后重新执行同一命令。`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { prepareInstall };

#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('util');
const { adapters, marketplace, mcpConfig, repositoryHosts, repositoryManifest } = require('../.adapters');

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'target', 'build', 'test', 'tests', '__tests__']);
const TEXT_EXT = new Set(['.md', '.json', '.mjs', '.js', '.cjs', '.txt', '.yml', '.yaml', '.sh', '.mts', '.ts']);
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const assetReference = /(?:^|[\s`(（])(assets|references|scripts|templates|recommendations)\/([A-Za-z0-9._\u4e00-\u9fff/-]+\.(?:md|css|mjs|js|json|txt|yml|yaml|sh|toml))/g;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim() !== '';
const directories = root => fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort() : [];
const pluginNames = root => directories(path.join(root, 'plugins'));

function walk(root, callback, parts = []) {
  for (const entry of fs.readdirSync(path.join(root, ...parts), { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const rel = [...parts, entry.name];
    callback(path.join(root, ...rel), rel, entry);
    if (entry.isDirectory()) walk(root, callback, rel);
  }
}

function check(root, adapter) {
  const errors = [];
  const names = pluginNames(root);
  const read = file => {
    try {
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!object(value)) throw new Error('must be a JSON object');
      return value;
    } catch (error) { errors.push(`${path.relative(root, file)}: ${error.message}`); }
  };
  if (!names.length) errors.push('plugins directory must contain at least one plugin');
  const repository = adapter === adapters.source;
  const native = repository ? repositoryHosts.map(host => adapters[host]) : [];
  for (const host of Object.values(adapters)) {
    if (host !== adapter && !native.includes(host) && host.marketplace && fs.existsSync(path.join(root, host.marketplace))) errors.push(`unexpected marketplace: ${host.marketplace}`);
  }
  if (repository) for (const host of native) {
    const catalog = read(path.join(root, host.marketplace));
    if (catalog && (!text(catalog.name) || !isDeepStrictEqual(catalog, marketplace(host, { marketplaceName: catalog.name, owner: catalog.owner }, names)))) errors.push(`${host.marketplace}: invalid native marketplace`);
    const descriptor = read(path.join(root, 'distribution.json'));
    if (descriptor && catalog && (catalog.name !== descriptor.marketplaceName || !isDeepStrictEqual(catalog, marketplace(host, descriptor, names)))) errors.push(`${host.marketplace}: distribution identity mismatch`);
  }
  if (adapter?.marketplace) {
    const catalog = read(path.join(root, adapter.marketplace));
    if (catalog && (!text(catalog.name) || !isDeepStrictEqual(catalog, marketplace(adapter, { marketplaceName: catalog.name, owner: catalog.owner }, names)))) {
      errors.push(`${adapter.marketplace}: invalid marketplace or plugin entries`);
    }
    if (catalog && adapter.source && !text(catalog.owner?.name)) errors.push(`${adapter.marketplace}: owner.name is required`);
  }
  for (const name of names) {
    const plugin = path.join(root, 'plugins', name);
    const manifestName = adapter?.manifest || 'plugin.json';
    for (const file of new Set(Object.values(adapters).map(host => host.manifest))) {
      if (file !== manifestName && !native.some(host => host.manifest === file) && fs.existsSync(path.join(plugin, file))) errors.push(`${name}: unexpected manifest ${file}`);
    }
    const manifest = read(path.join(plugin, manifestName));
    const skills = directories(path.join(plugin, 'skills'));
    if (!skills.length) errors.push(`${name}: skills path does not exist or is empty`);
    for (const skill of skills) {
      const file = path.join(plugin, 'skills', skill, 'SKILL.md');
      if (!fs.existsSync(file)) errors.push(`${name}/${skill}: SKILL.md is required`);
      else if (/^disable-model-invocation:\s*true\s*$/m.test(fs.readFileSync(file, 'utf8'))) errors.push(`${name}/${skill}: disable-model-invocation must not be true`);
    }
    const mcpFile = path.join(plugin, adapter?.mcp || '.mcp.json');
    const hasMcp = fs.existsSync(mcpFile);
    if (repository) {
      if (fs.existsSync(path.join(plugin, '.mcp.json'))) errors.push(`${name}: implicit .mcp.json would conflict with native host configurations`);
      for (const host of repositoryHosts) {
        const actual = read(path.join(plugin, adapters[host].manifest));
        if (manifest && actual && !isDeepStrictEqual(actual, repositoryManifest(host, manifest, hasMcp))) errors.push(`${name}: native ${host} manifest differs from shared metadata`);
        const file = path.join(plugin, `.mcp.${host}.json`);
        if (hasMcp) {
          const shared = read(mcpFile); const config = read(file);
          if (shared && config && !isDeepStrictEqual(config, mcpConfig(adapters[host], shared))) errors.push(`${name}: native ${host} MCP config differs from shared source`);
        } else if (fs.existsSync(file)) errors.push(`${name}: unexpected native MCP config ${host}`);
      }
    }
    if (manifest) {
      if (manifest.name !== name) errors.push(`${name}: manifest name must match directory name`);
      if (!semver.test(manifest.version || '')) errors.push(`${name}: manifest version must use strict semver`);
      if (!text(manifest.description)) errors.push(`${name}: manifest description is required`);
      if (adapter !== adapters.antigravity && !text(manifest.author?.name)) errors.push(`${name}: manifest author.name is required`);
      if (!adapter || adapter === adapters.codex || repository) {
        for (const field of ['displayName', 'shortDescription', 'longDescription', 'developerName', 'category']) {
          if (!text(manifest.interface?.[field])) errors.push(`${name}: interface.${field} is required`);
        }
        const { capabilities, defaultPrompt } = manifest.interface || {};
        if (!Array.isArray(capabilities) || !capabilities.length || !capabilities.every(text)) errors.push(`${name}: interface.capabilities is required`);
        if (!Array.isArray(defaultPrompt) || !defaultPrompt.length || defaultPrompt.length > 3 || !defaultPrompt.every(prompt => text(prompt) && prompt.length <= 128)) {
          errors.push(`${name}: interface.defaultPrompt must contain 1-3 non-empty prompts of at most 128 characters`);
        }
      }
      if (adapter === adapters.codex && (manifest.skills !== './skills/' || manifest.mcpServers !== (hasMcp ? './.mcp.json' : undefined))) {
        errors.push(`${name}: invalid Codex skills or MCP declaration`);
      }
      if (adapter === adapters.antigravity && (!text(manifest.displayName) || manifest.skills !== './skills/' || !Array.isArray(manifest.suggestedPrompts))) {
        errors.push(`${name}: invalid Antigravity displayName or suggestedPrompts`);
      }
    }
    if (hasMcp) {
      const config = read(mcpFile);
      if (config && (!object(config.mcpServers) || !Object.keys(config.mcpServers).length)) errors.push(`${name}: mcpServers must define a server`);
      else if (config) for (const [key, server] of Object.entries(config.mcpServers)) {
        if (!object(server) || !text(server.command) || !Array.isArray(server.args) || !server.args.every(text)) {
          errors.push(`${name}: invalid MCP server ${key}`);
          continue;
        }
        const prefix = '${' + (adapter?.root || 'PLUGIN_ROOT') + '}/';
        for (const arg of server.args) {
          if (!arg.startsWith(prefix)) continue;
          const entry = path.resolve(plugin, arg.slice(prefix.length));
          if (!entry.startsWith(plugin + path.sep) || !fs.existsSync(entry)) errors.push(`${name}: MCP entry does not exist: ${arg}`);
        }
      }
    }
    walk(plugin, (file, parts, entry) => {
      if (names.some(pluginName => entry.name.startsWith(pluginName))) errors.push(`${name}: asset basename must not start with a plugin full name (${entry.name})`);
      if (entry.isSymbolicLink()) errors.push(`${name}: unexpected symlink ${parts.join('/')}`);
      if (!entry.isFile() || !TEXT_EXT.has(path.extname(file).toLowerCase())) return;
      const bases = [parts[0] === 'skills' ? path.join(plugin, 'skills', parts[1]) : path.dirname(file), plugin, ...skills.map(skill => path.join(plugin, 'skills', skill))];
      const refs = new Set([...fs.readFileSync(file, 'utf8').matchAll(assetReference)].map(match => `${match[1]}/${match[2]}`));
      for (const ref of refs) if (!bases.some(base => fs.existsSync(path.join(base, ref)))) errors.push(`${name}: dangling asset reference ${parts.join('/')} -> ${ref}`);
    });
  }
  return errors;
}

if (require.main === module) {
  const [dir, flag, host, ...extra] = process.argv.slice(2);
  if (flag && (flag !== '--adapter' || !Object.hasOwn(adapters, host) || extra.length)) {
    console.error('Usage: node scripts/plugin-check.js [directory [--adapter <host>]]');
    process.exitCode = 1;
  } else {
    const root = path.resolve(dir || path.join(__dirname, '..'));
    const errors = check(root, adapters[host]);
    if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
    else console.log(`Validation passed: ${root}`);
  }
}

module.exports = { check, pluginNames, TEXT_EXT, walk };

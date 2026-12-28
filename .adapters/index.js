'use strict';

const commonFields = ['name', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords'];

function localCatalog(target, names) {
  return {
    name: target.marketplaceName,
    interface: { displayName: target.marketplaceName },
    plugins: names.map(name => ({ name, source: { source: 'local', path: `./plugins/${name}` }, policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Productivity' })),
  };
}

const adapters = {
  source: {
    manifest: 'plugin.json', marketplace: null, mcp: 'mcp.source.json', root: 'PLUGIN_ROOT',
    nativeHosts: ['codex', 'claude'],
    plugin: meta => ({ ...meta }),
    instructions: '共享插件源码同时提供 Claude Code、Codex 与 WisCode 可直接识别的插件入口；其他宿主可按需生成本地适配包。',
    skill: (plugin, skill) => `${plugin}:${skill}`,
  },
  codex: {
    manifest: '.codex-plugin/plugin.json', marketplace: '.agents/plugins/marketplace.json', mcp: '.mcp.json', root: 'PLUGIN_ROOT',
    plugin: (meta, hasMcp) => ({ ...meta, skills: './skills/', ...(hasMcp ? { mcpServers: './.mcp.json' } : {}) }),
    catalog: localCatalog,
    install: (name, plugins) => ['codex plugin marketplace add .', ...plugins.map(plugin => `codex plugin add ${plugin}@${name}`)],
    skill: (plugin, skill) => `$${plugin}:${skill}`,
  },
  claude: {
    manifest: '.claude-plugin/plugin.json', marketplace: '.claude-plugin/marketplace.json', mcp: '.mcp.json', root: 'CLAUDE_PLUGIN_ROOT',
    source: name => `./plugins/${name}`,
    install: (name, plugins) => ['claude plugin marketplace add .', ...plugins.map(plugin => `claude plugin install ${plugin}@${name}`)],
    skill: (plugin, skill) => `/${plugin}:${skill}`,
  },
  cursor: {
    manifest: '.cursor-plugin/plugin.json', marketplace: '.cursor-plugin/marketplace.json', mcp: 'mcp.json', root: 'CURSOR_PLUGIN_ROOT',
    source: name => `plugins/${name}`,
    instructions: '在 Cursor 的 Customize 中选择 Import from Disk，逐个选中下列插件目录（需允许本地导入）。',
    skill: (_plugin, skill) => skill,
  },
  antigravity: {
    manifest: 'plugin.json', mcp: 'mcp_config.json', root: 'PLUGIN_ROOT',
    plugin: meta => ({
      $schema: 'https://antigravity.google/schemas/v1/plugin.json',
      name: meta.name, version: meta.version, description: meta.description,
      displayName: meta.interface.displayName, suggestedPrompts: meta.interface.defaultPrompt,
      skills: './skills/',
      ...(meta.author ? { author: meta.author } : {}),
      ...(meta.homepage ? { homepage: meta.homepage } : {}),
      ...(meta.repository ? { repository: meta.repository } : {}),
      ...(meta.license ? { license: meta.license } : {}),
      ...(meta.keywords ? { keywords: meta.keywords } : {}),
    }),
    install: (_name, plugins) => plugins.map(plugin => `agy plugin install ./plugins/${plugin}`),
    skill: (_plugin, skill) => `/${skill}`,
  },
  wiscode: {
    manifest: 'wiscode-plugin.json', marketplace: '.agents/plugins/marketplace.json', mcp: '.mcp.claude.json', root: 'CLAUDE_PLUGIN_ROOT',
    nativeHosts: ['codex', 'claude'],
    plugin: meta => ({
      name: meta.name,
      ...(meta.interface?.displayName ? { displayName: meta.interface.displayName } : {}),
      version: meta.version,
      description: meta.description,
      skills: './skills/',
      type: 'claude-plugin',
      capabilities: ['claude-plugin'],
      claudePlugin: { path: '.' },
    }),
    catalog: localCatalog,
    instructions: '在 WisCode 的插件管理或插件市场中选择添加本地插件市场，指向本目录（包含 .agents/plugins/marketplace.json），然后安装下列插件。',
    skill: (plugin, skill) => `${plugin}:${skill}`,
  },
};

function pluginManifest(adapter, meta, hasMcp) {
  if (adapter.plugin) return adapter.plugin(meta, hasMcp);
  return Object.fromEntries(commonFields.filter(field => Object.hasOwn(meta, field)).map(field => [field, meta[field]]));
}

function marketplace(adapter, target, names) {
  if (adapter.catalog) return adapter.catalog(target, names);
  return {
    name: target.marketplaceName,
    owner: target.owner || { name: target.marketplaceName },
    metadata: { description: `agent-forge ${adapter === adapters.claude ? 'Claude Code' : 'Cursor'} plugin marketplace` },
    plugins: names.map(name => ({ name, source: adapter.source(name) })),
  };
}

function mcpConfig(adapter, config) {
  const expand = value => value.replaceAll('${PLUGIN_ROOT}', '${' + adapter.root + '}');
  return { mcpServers: Object.fromEntries(Object.entries(config.mcpServers).map(([name, server]) => [name, {
    command: server.command,
    args: (server.args || []).map(expand),
    ...(server.env ? { env: Object.fromEntries(Object.entries(server.env).map(([key, value]) => [key, expand(value)])) } : {}),
    ...(adapter === adapters.codex ? { startup_timeout_sec: 30, tool_timeout_sec: 3600 } : {}),
  }])) };
}

// Native repository entries share one plugin directory, but never a host-default MCP file.
const repositoryHosts = ['codex', 'claude'];
function repositoryManifest(host, meta, hasMcp) {
  const manifest = pluginManifest(adapters[host], meta, hasMcp);
  if (hasMcp) manifest.mcpServers = `./.mcp.${host}.json`;
  return manifest;
}

module.exports = { adapters, pluginManifest, marketplace, mcpConfig, repositoryHosts, repositoryManifest };

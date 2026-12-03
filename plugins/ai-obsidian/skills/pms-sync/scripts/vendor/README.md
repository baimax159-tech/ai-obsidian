# 协同正文运行依赖

`richtext-deps.mjs` 是同步脚本直接加载的第三方运行库，随 Skill 分发，用户无需安装 npm 依赖。导出来自 Yjs 13.6.27 的 `Doc`、`XmlElement`、`XmlText`、`encodeStateAsUpdate`、`applyUpdate`，以及 parse5 7.3.0 的 `parseFragment`。许可证见 `LICENSE.txt`。

维护时在临时目录安装 `yjs@13.6.27`、`parse5@7.3.0`、`esbuild@0.25.12`，入口为：

```js
export { Doc, XmlElement, XmlText, encodeStateAsUpdate, applyUpdate } from 'yjs';
export { parseFragment } from 'parse5';
```

用 esbuild 构建该入口：`bundle: true, format: 'esm', platform: 'node', target: 'node20', minify: true, legalComments: 'eof'`。更新运行库时同步核对 Yjs、lib0、parse5 和 entities 的许可证，并运行 `node --test tests/ai-obsidian/pms-richtext.test.mjs tests/ai-obsidian/pms-sync.test.mjs`。网页编辑验证需另做，不能由离线测试替代。

import { Doc, XmlElement, XmlText, encodeStateAsUpdate, parseFragment } from './vendor/richtext-deps.mjs';

const inlineTypes = new Set(['text', 'hardBreak']);
const node = (type, content = [], attrs = {}) => ({ type, attrs, content });
const styles = value => Object.fromEntries((value || '').split(';').flatMap(part => {
  const colon = part.indexOf(':');
  return colon < 0 ? [] : [[part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).trim()]];
}));

function textWidth(value) {
  const text = value.replace(/<[^>]*>/g, ' ').replace(/&(?:amp|lt|gt|quot|#39);/g, 'x').replace(/\s+/g, ' ').trim();
  return [...text].reduce((sum, char) => sum + (/[^\x00-\xff]/.test(char) ? 16 : 8), 0);
}

function adaptiveWidths(body, count) {
  const observed = Array.from({ length: count }, () => 0);
  body.replace(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi, (_, cells) => {
    let column = 0;
    cells.replace(/<(?:th|td)\b([^>]*)>([\s\S]*?)<\/(?:th|td)>/gi, (cell, attrs, content) => {
      const span = Number(/\bcolspan="(\d+)"/i.exec(attrs)?.[1] || 1);
      observed[column] = Math.max(observed[column] || 0, textWidth(content) + 40);
      column += span;
      return cell;
    });
    return cells;
  });
  const minimum = count === 2 ? [200, 360] : count === 3 ? [160, 360, 320] : Array.from({ length: count }, () => 240);
  const maximum = count === 2 ? [260, 1200] : count === 3 ? [260, 760, 700] : Array.from({ length: count }, () => 720);
  const target = count === 2 || count === 3 ? 1095 : null;
  const widths = observed.map((value, index) => Math.min(maximum[index], Math.max(minimum[index], Math.ceil(value || minimum[index]))));
  if (target && widths.reduce((sum, value) => sum + value, 0) < target) {
    let remaining = target - widths.reduce((sum, value) => sum + value, 0);
    for (let index = count - 1; index > 0 && remaining > 0; index--) { widths[index] += Math.ceil(remaining / index); remaining = target - widths.reduce((sum, value) => sum + value, 0); }
  }
  const total = widths.reduce((sum, value) => sum + value, 0);
  if (target && total > target * 1.25) {
    const scale = (target * 1.25 - widths[0]) / Math.max(1, total - widths[0]);
    for (let index = 1; index < widths.length; index++) widths[index] = Math.max(minimum[index], Math.round(widths[index] * scale));
  }
  return widths;
}

// Rebuild widths from visible text so editor-saved widths cannot collapse the report.
export function responsiveTables(html) {
  const cleanStyle = value => value.split(';').map(part => part.trim()).filter(part =>
    part && !/^(?:(?:min-|max-)?width|table-layout|overflow(?:-x)?|overflow-wrap|word-break|white-space)\s*:/i.test(part),
  ).join('; ');
  const updateTag = (tag, extraStyle) => {
    let result = tag.replace(/\s+(?:colwidth|width)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    let style = '';
    result = result.replace(/\s+style\s*=\s*(["'])(.*?)\1/gi, (_, quote, value) => {
      style = cleanStyle(value); return '';
    });
    return result.slice(0, -1) + ` style="${[style, extraStyle].filter(Boolean).join('; ')}">`;
  };
  const wrapperStyle = 'width: 100%; max-width: 100%; overflow-x: auto;';
  let result = html.replace(/<colgroup\b[^>]*>[\s\S]*?<\/colgroup>/gi, '')
    .replace(/<div\b([^>]*class="[^"]*(?:tableWrapper|scrollWrapper|node-table)[^"]*"[^>]*)>/gi, tag => updateTag(tag, wrapperStyle));
  return result.replace(/<table\b([^>]*)>([\s\S]*?)<\/table>/gi, (whole, attrs, body) => {
    const columnCount = Math.max(1, [...(/<tr\b[^>]*>([\s\S]*?)<\/tr>/i.exec(body)?.[1] || '').matchAll(/<(?:th|td)\b/gi)].length);
    const pixelWidths = adaptiveWidths(body, columnCount);
    let normalizedBody = body.replace(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi, (row, rowAttrs, cells) => {
      let column = 0;
      const normalizedCells = cells.replace(/<(th|td)\b([^>]*)>/gi, (cell, name, cellAttrs) => {
        const colspan = Number(/\bcolspan="(\d+)"/i.exec(cellAttrs)?.[1] || 1);
        const whiteSpace = column === 0 && colspan === 1 ? 'nowrap' : 'normal';
        const width = Math.round(pixelWidths.slice(column, column + colspan).reduce((sum, value) => sum + value, 0));
        column += colspan;
        const tag = updateTag(`<${name}${cellAttrs}>`, `min-width: 0; max-width: 100%; white-space: ${whiteSpace}; overflow-wrap: anywhere; word-break: break-word;`);
        return tag.slice(0, -1) + ` colwidth="${width}">`;
      });
      return `<tr${rowAttrs}>${normalizedCells}</tr>`;
    });
    const tableWidth = pixelWidths.reduce((sum, value) => sum + value, 0);
    const table = updateTag(`<table${attrs}>`, `width: ${tableWidth}px; max-width: 100%; table-layout: fixed;`);
    const colgroup = '<colgroup>' + pixelWidths.map(width => `<col style="width: ${width}px;">`).join('') + '</colgroup>';
    return `${table}${colgroup}${normalizedBody}</table>`;
  });
}

// ProseMirror requires paragraphs around loose inline content in cells and list items.
function blocks(content) {
  const result = []; let pending = [];
  const flush = () => { if (pending.length) result.push(node('paragraph', pending)); pending = []; };
  for (const child of content) {
    if (inlineTypes.has(child.type)) pending.push(child);
    else { flush(); result.push(child); }
  }
  flush();
  return result.length ? result : [node('paragraph')];
}

export function editorDocument(html) {
  const root = parseFragment(html);
  function convert(element, marks = [], inInline = false) {
    if (element.nodeName === '#comment') return [];
    if (element.nodeName === '#text') {
      const text = element.value.replace(/\s+/g, ' ');
      return !text || (!inInline && !text.trim()) ? [] : [{ type: 'text', text, marks }];
    }
    const tag = element.tagName;
    const attrs = Object.fromEntries((element.attrs || []).map(a => [a.name, a.value]));
    const style = styles(attrs.style);
    const markName = { strong: 'bold', b: 'bold', em: 'italic', i: 'italic', u: 'underline', s: 'strike', del: 'strike', code: 'code', a: 'link' }[tag];
    const nextMarks = [...marks];
    if (markName) {
      const markAttrs = tag === 'a' ? { href: attrs.href || '', target: attrs.target || '_blank', rel: attrs.rel || 'noopener noreferrer nofollow' } : {};
      nextMarks.push({ type: markName, attrs: markAttrs });
    }
    const textStyle = Object.fromEntries(['color', 'font-size', 'font-family'].filter(key => style[key]).map(key => [{ color: 'color', 'font-size': 'fontSize', 'font-family': 'fontFamily' }[key], style[key]]));
    if (Object.keys(textStyle).length) nextMarks.push({ type: 'textStyle', attrs: textStyle });
    const inline = inInline || ['p', 'span', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'code', 'a', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(tag);
    const content = (element.childNodes || []).flatMap(child => convert(child, nextMarks, inline));
    if (!tag || ['div', 'section', 'article', 'tbody', 'thead', 'tfoot', 'span'].includes(tag) || markName) return content;
    if (['colgroup', 'col'].includes(tag)) return [];
    if (tag === 'p') return [node('paragraph', content, { textAlign: style['text-align'] || null })];
    if (/^h[1-6]$/.test(tag)) return [node('heading', content, { level: Number(tag[1]), collapsed: false, textAlign: style['text-align'] || null })];
    if (tag === 'br') return [node('hardBreak')];
    if (tag === 'hr') return [node('horizontalRule')];
    if (tag === 'table') return [node('table', content)];
    if (tag === 'tr') return [node('tableRow', content)];
    if (['th', 'td'].includes(tag)) {
      const widths = attrs.colwidth?.split(',').map(Number);
      return [node(tag === 'th' ? 'tableHeader' : 'tableCell', blocks(content), {
        colspan: Number(attrs.colspan || 1), rowspan: Number(attrs.rowspan || 1),
        colwidth: widths?.length && widths.every(v => Number.isFinite(v) && v > 0) ? widths : null,
        style: attrs.style || null, backgroundColor: style['background-color'] || null, class: attrs.class || null,
      })];
    }
    if (tag === 'ul') return [node('bulletList', content)];
    if (tag === 'ol') return [node('multiLevelOrderedList', content, { start: Number(attrs.start || 1), class: 'multi-level-ordered-list' })];
    if (tag === 'li') {
      const children = blocks(content);
      if (children[0].type !== 'paragraph') children.unshift(node('paragraph'));
      return [node('listItem', children)];
    }
    if (tag === 'blockquote') return [node('blockquote', blocks(content))];
    throw new Error(`PMS 协同正文暂不支持 <${tag}>，停止写入以免编辑时丢失内容。`);
  }
  const document = node('doc', blocks(convert(root)));
  return document;
}

function xmlChildren(content) {
  const result = []; let delta = [];
  const flush = () => {
    if (delta.length) { const text = new XmlText(); text.applyDelta(delta); result.push(text); }
    delta = [];
  };
  for (const child of content) {
    if (child.type === 'text') {
      delta.push({ insert: child.text, attributes: Object.fromEntries((child.marks || []).map(mark => [mark.type, mark.attrs || {}])) });
    } else {
      flush();
      const element = new XmlElement(child.type);
      for (const [key, value] of Object.entries(child.attrs || {})) if (value !== null) element.setAttribute(key, value);
      element.insert(0, xmlChildren(child.content || []));
      result.push(element);
    }
  }
  flush();
  return result;
}

export function collaborativeContent(html) {
  const document = new Doc();
  try {
    document.getXmlFragment('default').insert(0, xmlChildren(editorDocument(html).content));
    return Buffer.from(encodeStateAsUpdate(document)).toString('base64');
  } finally { document.destroy(); }
}

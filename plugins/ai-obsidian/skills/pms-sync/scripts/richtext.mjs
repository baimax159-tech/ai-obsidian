import { Doc, XmlElement, XmlText, encodeStateAsUpdate, parseFragment } from './vendor/richtext-deps.mjs';

const inlineTypes = new Set(['text', 'hardBreak']);
const node = (type, content = [], attrs = {}) => ({ type, attrs, content });
const styles = value => Object.fromEntries((value || '').split(';').flatMap(part => {
  const colon = part.indexOf(':');
  return colon < 0 ? [] : [[part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).trim()]];
}));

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
        colwidth: widths?.every(v => Number.isFinite(v) && v > 0) ? widths : [200],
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
  return node('doc', blocks(convert(root)));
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

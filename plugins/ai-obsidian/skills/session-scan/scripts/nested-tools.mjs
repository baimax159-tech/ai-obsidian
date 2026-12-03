/** Static extraction only: transcript JavaScript is never evaluated. */
function tokens(source) {
  const items = [];
  const pattern = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`|[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|./g;
  for (const match of source.matchAll(pattern)) {
    const raw = match[0];
    if (/^\s|^\/\/|^\/\*/.test(raw)) continue;
    let value;
    if (/^['"`]/.test(raw) && !(raw[0] === "`" && raw.includes("${"))) {
      value = raw.slice(1, -1).replace(/\\(?:u([0-9a-f]{4})|x([0-9a-f]{2})|(\r?\n)|([\s\S]))/gi,
        (_all, unicode, hex, newline, char) => unicode || hex
          ? String.fromCharCode(parseInt(unicode || hex, 16))
          : newline ? "" : ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", 0: "\0" })[char] ?? char);
    }
    items.push({ raw, value });
  }
  return items;
}

export function nestedCalls(source) {
  const list = tokens(source);
  const bindings = new Map();
  function literal(index) {
    const token = list[index];
    if (!token) return { end: index };
    if (token.value !== undefined) return { value: token.value, end: index + 1 };
    if (/^\d+(?:\.\d+)?$/.test(token.raw)) return { value: Number(token.raw), end: index + 1 };
    if (token.raw === "String" && list[index + 1]?.raw === "." && list[index + 2]?.raw === "raw" && list[index + 3]?.raw.startsWith("`")) {
      const raw = list[index + 3].raw;
      return { value: raw.includes("${") ? undefined : raw.slice(1, -1), end: index + 4 };
    }
    if (token.raw !== "{") return { value: bindings.get(token.raw), end: index + 1 };
    const value = {};
    let cursor = index + 1;
    while (cursor < list.length && list[cursor].raw !== "}") {
      const key = list[cursor].value ?? list[cursor].raw;
      if (list[cursor + 1]?.raw !== ":") return { end: cursor };
      const item = literal(cursor + 2);
      if (![",", "}"].includes(list[item.end]?.raw)) return { end: item.end };
      if (item.value !== undefined) value[key] = item.value;
      cursor = item.end;
      if (list[cursor].raw === ",") cursor++;
    }
    return { value, end: cursor + 1 };
  }
  const calls = [];
  for (let i = 0; i < list.length; i++) {
    if (["const", "let"].includes(list[i].raw) && list[i + 2]?.raw === "=") {
      const item = literal(i + 3);
      if (typeof item.value === "string" && [";", ","].includes(list[item.end]?.raw)) bindings.set(list[i + 1].raw, item.value);
    }
    if (list[i].raw !== "tools" || list[i + 1]?.raw !== "." || list[i + 3]?.raw !== "(") continue;
    const name = list[i + 2].raw;
    const item = literal(i + 4);
    // Expressions and interpolated templates cannot be resolved statically.
    const value = list[item.end]?.raw === ")" ? item.value : undefined;
    calls.push({ name, input: typeof value === "string" ? { patch: value } : value || {} });
  }
  return calls;
}

/** Pair only complete sequential output sets or explicit Promise result indexes. */
export function nestedResults(content, count) {
  const parsed = [];
  for (const line of String(content || "").split(/\r?\n/)) {
    try { parsed.push(JSON.parse(line)); } catch { /* Headers are not child results. */ }
  }
  const results = new Array(count).fill(null);
  if (parsed.length && parsed.every(item => Number.isInteger(item?.i))) {
    const indexes = parsed.map(item => item.i);
    if (new Set(indexes).size !== indexes.length || indexes.some(i => i < 0 || i >= count)) return results;
    for (const item of parsed) results[item.i] = item.status === "rejected" ? { error: true } : item.value;
  } else if (parsed.length === count) {
    parsed.forEach((item, index) => { results[index] = item; });
  }
  return results;
}

export function shellCommands(source) {
  // Here-doc and PowerShell here-string bodies are data, not executable commands.
  const code = source.replace(/@(['"])\r?\n[\s\S]*?\r?\n\1@/g, "''")
    .replace(/<<-?\s*['"]?([A-Za-z_]\w*)['"]?[^\n]*\n[\s\S]*?\n\1\b/g, "");
  const parts = [];
  let current = "", quote = null;
  for (let i = 0; i < code.length; i++) {
    const char = code[i];
    if ((char === "\\" || char === "`") && i + 1 < code.length) { current += char + code[++i]; continue; }
    if (quote) {
      current += char;
      if (char === quote) quote = null;
    } else if (char === "'" || char === '"') { quote = char; current += char; }
    else if (/[;|\n]/.test(char) || (char === "&" && code[i + 1] === "&")) {
      if (current.trim()) parts.push(current.trim());
      current = "";
      if (char === "&") i++;
    } else current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts.flatMap(part => {
    const wrapped = /^(?:&\s*)?(?:"[^"]*[\\/]|\S*[\\/])?(?:bash|sh|pwsh|powershell)(?:\.exe)?["']?\s+-(?:lc|c|command)\s+(['"])([\s\S]*)\1$/i.exec(part);
    return wrapped ? shellCommands(wrapped[2]) : [part];
  });
}

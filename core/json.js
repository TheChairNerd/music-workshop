// JSON that people can read, and JSON errors that say where.
import { say } from './messages.js';

const isPlain = (x) => x === null || typeof x !== 'object';

/** Prints a song or an instrument: one part, zone or drum per line, short things on one line, everything else indented. */
export function print(value) {
  const spaced = (v) => {
    if (isPlain(v)) return JSON.stringify(v);
    if (Array.isArray(v)) return v.length ? `[${v.map(spaced).join(', ')}]` : '[]';
    const pairs = Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${JSON.stringify(k)}: ${spaced(x)}`);
    return pairs.length ? `{ ${pairs.join(', ')} }` : '{}';
  };
  const walk = (v, pad, path) => {
    if (isPlain(v)) return JSON.stringify(v);
    const parent = path.at(-2), whole = ['parts', 'zones', 'drums'].includes(parent) && !v.recipe, line = spaced(v);
    if (whole || (path.at(-1) !== 'form' && line.length <= 96 && !path.at(-1)?.startsWith?.('section'))) return line;
    const inner = `${pad}  `;
    if (Array.isArray(v)) return v.length ? `[\n${v.map((x, n) => inner + walk(x, inner, [...path, n])).join(',\n')}\n${pad}]` : '[]';
    const pairs = Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${inner}${JSON.stringify(k)}: ${walk(x, inner, [...path, k])}`);
    return pairs.length ? `{\n${pairs.join(',\n')}\n${pad}}` : '{}';
  };
  return `${walk(value, '', [])}\n`;
}

/**
 * Reads JSON and remembers where everything stands.
 * Returns { value, places: Map(path → { line, column, start, end }) } or { error: { text, line, column, start } }.
 */
export function readJson(source, lang = 'en') {
  const places = new Map();
  let i = 0;
  const where = (offset) => {
    const before = source.slice(0, offset), line = before.split('\n').length;
    return { line, column: offset - before.lastIndexOf('\n'), start: offset };
  };
  const fail = (text, at = i) => { throw Object.assign(new Error(text), { at }); };
  const space = () => { while (/\s/.test(source[i] ?? '')) i++; };
  const shown = () => (i >= source.length ? say('jEnd', {}, lang) : say('jSign', { have: source[i] }, lang));

  function string() {
    const start = i++;
    while (i < source.length && source[i] !== '"') { if (source[i] === '\n') fail(say('jQuote', {}, lang), start); i += source[i] === '\\' ? 2 : 1; }
    if (i >= source.length) fail(say('jQuote', {}, lang), start);
    i++;
    try { return JSON.parse(source.slice(start, i)); } catch { return fail(say('jInner', {}, lang), start); }
  }
  function read(path) {
    space();
    const start = i, c = source[i];
    let value;
    if (c === '{') {
      value = {}; i++; space();
      if (source[i] === '}') i++;
      else for (;;) {
        space();
        if (source[i] !== '"') fail(source[i] === '}' ? say('jComma', { x: '}' }, lang) : `${say('jName', {}, lang)}; ${shown()}`);
        const keyAt = i, key = string();
        if (Object.hasOwn(value, key)) fail(say('jTwice', { have: key }, lang), keyAt);
        space();
        if (source[i] !== ':') fail(say('jColon', { have: key }, lang));
        i++;
        const child = read(path ? `${path}.${key}` : key);
        Object.defineProperty(value, key, { value: child, enumerable: true, configurable: true, writable: true });
        space();
        if (source[i] === ',') { i++; continue; }
        if (source[i] === '}') { i++; break; }
        fail(`${say('jNext', { x: '}' }, lang)}; ${shown()}`);
      }
    } else if (c === '[') {
      value = []; i++; space();
      if (source[i] === ']') i++;
      else for (;;) {
        space();
        if (source[i] === ']') fail(say('jComma', { x: ']' }, lang));
        value.push(read(`${path}[${value.length}]`));
        space();
        if (source[i] === ',') { i++; continue; }
        if (source[i] === ']') { i++; break; }
        fail(`${say('jNext', { x: ']' }, lang)}; ${shown()}`);
      }
    } else if (c === '"') value = string();
    else {
      const word = /^(-?(0|[1-9]\d*)(\.\d+)?([eE][-+]?\d+)?|true|false|null)(?![\w.])/.exec(source.slice(i, i + 40));
      if (!word) fail(shown());
      i += word[0].length;
      value = JSON.parse(word[0]);
    }
    places.set(path, { ...where(start), end: i });
    return value;
  }
  try {
    const value = read('');
    space();
    if (i < source.length) fail(`${say('jAfter', {}, lang)}; ${shown()}`);
    return { value, places };
  } catch (e) {
    if (e.at === undefined) throw e;
    return { error: { text: e.message, ...where(e.at) }, places };
  }
}

/** The place of a path, or of the nearest thing around it that exists. */
export function placeOf(places, path) {
  for (let p = path; ; p = p.replace(/(\.[^.[\]]*|\[\d+\]|^[^.[\]]+)$/, '')) {
    if (places.has(p)) return places.get(p);
    if (!p) return places.get('') || { line: 1, column: 1, start: 0, end: 0 };
  }
}

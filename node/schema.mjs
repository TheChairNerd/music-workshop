// Checks arguments against the part of JSON Schema that the tools use, and says in plain words what is wrong.
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const fits = (v, type) => { const t = typeOf(v); return type === t || (type === 'number' && t === 'integer'); };

/** Returns a list of sentences; empty when everything is right. */
export function check(schema, value, path = '') {
  const here = path || 'arguments', out = [];
  if (schema.const !== undefined && value !== schema.const) return [`${here} must be "${schema.const}"`];
  if (schema.enum && !schema.enum.includes(value)) return [`${here}: ${JSON.stringify(value)} is not possible; choose one of ${schema.enum.join(', ')}`];
  if (schema.oneOf || schema.anyOf) {
    const list = schema.oneOf || schema.anyOf, named = list.every((s) => s.properties?.op?.const) ? list.find((s) => s.properties.op.const === value?.op) : null;
    if (named) return check(named, value, path);
    if (list[0].properties?.op?.const) return [typeOf(value) === 'object' ? `${path}.op: there is no operation ${JSON.stringify(value.op)}; there are ${list.map((s) => s.properties.op.const).join(', ')}` : `${here} must be an object with "op"`];
    const tries = list.map((s) => check(s, value, path));
    return tries.some((t) => !t.length) ? [] : tries[0];
  }
  if (schema.type) {
    const types = [].concat(schema.type);
    if (!types.some((t) => fits(value, t))) return [`${here} must be ${types.join(' or ')}, not ${typeOf(value)}`];
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) out.push(`${here} is ${value}, must be at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) out.push(`${here} is ${value}, must be at most ${schema.maximum}`);
  }
  if (typeof value === 'string' && schema.pattern && !new RegExp(schema.pattern).test(value)) out.push(`${here}: "${value}" has the wrong form (${schema.pattern})`);
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) out.push(`${here} needs at least ${schema.minItems} entries`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) out.push(`${here} may have at most ${schema.maxItems} entries`);
    if (schema.items) value.forEach((v, n) => out.push(...check(schema.items, v, `${path}[${n}]`)));
  }
  if (typeOf(value) === 'object' && (schema.properties || schema.required)) {
    const known = schema.properties || {};
    for (const k of schema.required || []) if (value[k] === undefined) out.push(`"${path ? `${path}.` : ''}${k}" is missing`);
    for (const [k, v] of Object.entries(value)) {
      if (Object.hasOwn(known, k)) { if (v !== undefined) out.push(...check(known[k], v, path ? `${path}.${k}` : k)); } else if (schema.additionalProperties === false) out.push(`"${path ? `${path}.` : ''}${k}" is not known; possible are ${Object.keys(known).join(', ')}`);
    }
  }
  return out;
}

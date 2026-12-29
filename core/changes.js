// What differs between two versions of a document, and putting a set of differences onto a third (when two people edit at once).
const isTree = (x) => x !== null && typeof x === 'object';
export const same = (a, b) => a === b || (isTree(a) && isTree(b) && Array.isArray(a) === Array.isArray(b) && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => k in b && same(a[k], b[k])));

/** [{ path: [keys], to }]; `to` undefined means: taken away. Lists of different length are replaced as a whole. */
export function diff(a, b, path = []) {
  if (same(a, b)) return [];
  if (!isTree(a) || !isTree(b) || Array.isArray(a) !== Array.isArray(b) || (Array.isArray(a) && a.length !== b.length)) return [{ path, to: b }];
  const out = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const key = Array.isArray(a) ? +k : k;
    if (!(k in b)) out.push({ path: [...path, key], to: undefined });
    else if (!(k in a)) out.push({ path: [...path, key], to: b[k] });
    else out.push(...diff(a[k], b[k], [...path, key]));
  }
  return out;
}

/** Puts differences onto a document and returns the new one. Places that no longer exist are left out and counted. */
export function patch(doc, changes) {
  let out = structuredClone(doc), lost = 0;
  for (const { path, to } of changes) {
    if (!path.length) { out = structuredClone(to); continue; }
    let at = out;
    for (const k of path.slice(0, -1)) at = isTree(at) ? at[k] : undefined;
    const key = path.at(-1);
    if (!isTree(at) || (Array.isArray(at) && !(key in at))) { lost++; continue; }
    if (to === undefined) { if (Array.isArray(at)) at.splice(key, 1); else delete at[key]; } else at[key] = structuredClone(to);
  }
  return { doc: out, lost };
}

/** Undo and redo over whole versions; documents are never changed in place, so a version costs almost nothing. */
export function createHistory(first, most = 300) {
  let past = [], future = [], now = first;
  return {
    get now() { return now; }, get canUndo() { return past.length > 0; }, get canRedo() { return future.length > 0; },
    get undoLabel() { return past.at(-1)?.label; }, get redoLabel() { return future.at(-1)?.label; },
    /** `merge`: a name; steps with the same name that follow each other quickly become one. */
    push(doc, label = '', merge = '') {
      const last = past.at(-1), time = Date.now();
      if (merge && last && last.merge === merge && time - last.time < 1200 && !future.length) { last.time = time; now = doc; return; }
      past.push({ doc: now, label, merge, time });
      if (past.length > most) past = past.slice(-most);
      future = []; now = doc;
    },
    undo() { const p = past.pop(); if (!p) return null; future.push({ doc: now, label: p.label }); now = p.doc; if (past.length) past.at(-1).merge = ''; return p; },
    redo() { const f = future.pop(); if (!f) return null; past.push({ doc: now, label: f.label, merge: '', time: 0 }); now = f.doc; return f; },
  };
}

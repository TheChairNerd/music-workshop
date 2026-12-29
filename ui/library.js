// The list on the left: songs by age, instruments by family.
import { h, icon, refill, clock } from './dom.js';
import { colourOf } from './colour.js';
import { FAMILIES } from '../core/format.js';
import { nameOf, t } from './words.js';

const AGES = [undefined, 5, 6, 7, 8];
/** Songs that came with the game are told apart from own ones by a list made when they were imported. */
export function createLibrary(app) {
  const search = h('input', { type: 'search', placeholder: t('search'), 'aria-label': t('search'), oninput: draw }), list = h('div.list'), make = h('button.primary.make', { type: 'button', onclick: () => (app.kind === 'songs' ? app.newSong() : app.newInstrument()) }), file = h('button.plain', { type: 'button', onclick: () => app.openFile(), title: t('openFile'), 'aria-label': t('openFile') }, icon('open', 20));
  const el = h('aside.library', { 'aria-label': t('library') }, h('div.search', {}, icon('search', 18), search), h('div.make-row', {}, make, file), list);
  const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function draw() {
    const songs = app.kind === 'songs', want = plain(search.value), groups = [], { workspace } = app;
    refill(make, icon('plus', 20), h('span', {}, t(songs ? 'newSong' : 'newInstrument')));
    if (songs) {
      const all = workspace.songs.filter((s) => !want || plain(`${nameOf(s)} ${s.title} ${s.id} ${s.notes}`).includes(want)).sort((a, b) => nameOf(a).localeCompare(nameOf(b))), mine = all.filter((s) => !app.shipped.has(s.id));
      if (mine.length) groups.push([t('mine'), mine.map(song)]);
      for (const age of AGES) { const some = all.filter((s) => app.shipped.has(s.id) && s.age === age); if (some.length) groups.push([t(`age.${age ?? 0}`), some.map(song)]); }
    } else for (const f of FAMILIES) { const some = [...workspace.instruments.values()].filter((i) => i.family === f && (!want || plain(`${nameOf(i)} ${i.name} ${i.id} ${t(`family.${f}`)}`).includes(want))).sort((a, b) => nameOf(a).localeCompare(nameOf(b))); if (some.length) groups.push([t(`family.${f}`), some.map(instrument)]); }
    refill(list, groups.length ? groups.map(([name, items]) => h('section', {}, h('h2', {}, name), items)) : h('p.dim', {}, t('nothing')));
  }
  const open = (kind, id, ...inside) => h('button.item', { type: 'button', 'aria-current': app.open(kind) === id ? 'true' : null, onclick: () => app.go(kind, id) }, inside);
  function song(s) { return open('songs', s.id, h('b', {}, nameOf(s)), h('small', {}, s.broken ? t('broken') : [clock(s.seconds), s.war && t('war'), s.once && t('once'), ...(s.seasons || []).map((n) => t(`season.${n}`))].filter(Boolean).join(' · '))); }
  function instrument(i) { const b = open('instruments', i.id, icon(i.family, 20), h('b', {}, nameOf(i))); b.style.setProperty('--c', colourOf(i.id, i.family)); b.classList.add('with-icon'); return b; }
  const off = app.workspace.on('library', draw);
  return { el, draw, end: off };
}

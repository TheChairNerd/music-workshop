// The bar below: play, position, loop, zoom, how loud it is.
import { h, icon, iconButton, refill, clock } from './dom.js';
import { t } from './words.js';

export function createTransport(app) {
  const { engine } = app, playButton = h('button.play', { type: 'button', onclick: () => engine.toggle(), 'aria-label': t('play'), title: t('play') }, icon('play', 26)), time = h('output.time', { 'aria-label': t('position') }), whole = h('span.whole'), loading = h('div.loading', { hidden: true }, h('i'), h('span', {}, t('loading')));
  const loop = iconButton('loop', t('loopSection'), () => app.loopSelected()), left = h('i'), meter = h('div.master', { 'aria-hidden': 'true' }, left), volume = h('input', { type: 'range', min: 0, max: 100, value: Math.round(engine.volume * 100), 'aria-label': t('volume'), title: t('volume'), oninput: () => { engine.volume = volume.value / 100; volume.style.setProperty('--u', volume.value / 100); app.remember('volume', engine.volume); } });
  volume.style.setProperty('--u', engine.volume);
  const zoom = h('div.group.zoom', {}, iconButton('minus', t('zoomOut'), () => app.view.arrange.zoomOut()), iconButton('fit', t('fit'), () => app.view.arrange.fit()), iconButton('plus', t('zoomIn'), () => app.view.arrange.zoomIn()));
  const el = h('footer.transport', { 'aria-label': t('play') }, h('div.group', {}, iconButton('start', t('toStart'), () => engine.seek(engine.loop?.from ?? 0)), playButton, loop), h('div.clock', {}, time, whole), loading, h('span.grow'), zoom, h('div.volume', {}, icon('speaker', 20), h('div.volume-stack', {}, volume, meter)));
  let shown = 0;
  const off = [engine.on('playing', fresh), engine.on('loop', fresh), engine.on('song', fresh), engine.on('loading', (u) => { loading.hidden = u >= 1; loading.firstChild.style.setProperty('--u', u); }), engine.on('blocked', () => app.say(t('soundWaits')))];
  function fresh() { refill(playButton, icon(engine.playing ? 'pause' : 'play', 26)); const label = t(engine.playing ? 'pause' : 'play'); playButton.setAttribute('aria-label', label); playButton.title = label; loop.setAttribute('aria-pressed', String(!!engine.loop)); whole.textContent = `/ ${clock(engine.seconds)}`; tick(); }
  function tick() { const text = clock(engine.position(), true); if (time.textContent !== text) time.textContent = text; shown = Math.max(engine.masterLevel(), shown * 0.88); left.style.setProperty('--m', shown < 0.004 ? 0 : Math.min(1, shown).toFixed(3)); left.classList.toggle('hot', shown > 0.93); }
  fresh();
  return { el, tick, end: () => off.forEach((f) => f()) };
}

// Building a sound: the model, its starting points, and one slider for everything the model lets you turn.
import { MODELS, GROUPS } from '../core/models.js';
import { fullParams } from '../core/synth.js';
import { h, icon, refill } from './dom.js';
import { slider, choose, field } from './widgets.js';
import { language, t } from './words.js';

const say = (x) => (x ? x[language()] || x.en : '');
/** hooks: { change(recipe, label, merge, more) }: the whole new recipe. set(recipe, { drum }) */
export function createCompose(hooks) {
  const bar = h('div.compose-bar'), groups = h('div.param-groups'), el = h('div.compose', {}, bar, groups);
  let recipe = null, shape = '', controls = new Map(), drums = false;
  const put = (params, label, merge) => hooks.change({ ...recipe, params }, label, merge);
  function turn(p, v) { const params = { ...recipe.params, [p.key]: v }; if (v === p.default) delete params[p.key]; put(params, say(p.label), `param ${p.key}`); }
  function build(model) {
    const families = new Map(); for (const m of MODELS) if (!!m.drum === drums || (drums && ['bell', 'fm', 'noise'].includes(m.id))) { if (!families.has(m.family)) families.set(m.family, []); families.get(m.family).push([m.id, say(m.name)]); }
    refill(bar, field(t('model'), choose(t('model'), [...families].map(([f, options]) => ({ group: t(`family.${f}`), options })), model.id, (id) => { const m = MODELS.find((x) => x.id === id); hooks.change({ model: id, seed: recipe.seed ?? 1, params: { ...m.presets[0].params } }, t('model'), '', { model: m, preset: m.presets[0] }); })),
      h('div.presets', { role: 'group', 'aria-label': t('preset') }, model.presets.map((p) => h('button.chip', { type: 'button', data: { preset: p.id }, onclick: () => hooks.change({ ...recipe, params: { ...p.params } }, say(p.name), '', { model, preset: p }) }, say(p.name)))),
      h('button.plain', { type: 'button', title: t('anotherHand'), onclick: () => hooks.change({ ...recipe, seed: ((recipe.seed ?? 1) % 9999) + 1 }, t('anotherHand')) }, icon('dice', 20), h('span', {}, t('anotherHand'))));
    controls = new Map();
    const values = fullParams(recipe), parts = new Map();
    for (const p of model.params) {
      if (!parts.has(p.group)) parts.set(p.group, []);
      if (p.choices) { const s = choose(say(p.label), p.choices.map((c) => [c.id, say(c.label)]), values[p.key], (v) => turn(p, v)); controls.set(p.key, { set: (v) => { s.value = v; } }); parts.get(p.group).push(field(say(p.label), s, '.row')); } else { const s = slider({ label: say(p.label), min: p.min, max: p.max, step: p.step, log: p.log, unit: p.unit, hint: say(p.hint), value: values[p.key], start: p.default, oninput: (v) => turn(p, v) }); controls.set(p.key, s); parts.get(p.group).push(s.el); }
    }
    refill(groups, [...parts].map(([id, list]) => h('fieldset', {}, h('legend', {}, say(GROUPS[id])), list)));
  }
  return {
    el,
    set(next, { drum = false } = {}) {
      recipe = next; drums = drum;
      const model = MODELS.find((m) => m.id === recipe.model); if (!model) return;
      if (shape !== `${model.id}${language()}${drum}`) { shape = `${model.id}${language()}${drum}`; build(model); }
      const values = fullParams(recipe); for (const [k, c] of controls) c.set(values[k]);
      const full = JSON.stringify(values); for (const b of bar.querySelectorAll('[data-preset]')) b.setAttribute('aria-pressed', String(JSON.stringify(fullParams({ ...recipe, params: model.presets.find((p) => p.id === b.dataset.preset).params })) === full));
    },
  };
}

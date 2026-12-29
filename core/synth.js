// Instrument recipe → samples. The same recipe always gives the same sound, on every machine.
import { MODELS, GROUPS, finishSound } from './models.js';
import { RATE, fadeOut, normalise } from './dsp.js';
import { dice } from './random.js';
import { hz } from './theory.js';

export { MODELS, GROUPS };
export const model = (id) => MODELS.find((m) => m.id === id);
export const modelIds = () => MODELS.map((m) => m.id);

/** All parameters of a recipe: what it says, and the starting value for everything it leaves out. Values are kept inside their range. */
export function fullParams(recipe) {
  const m = model(recipe.model), out = {};
  for (const p of m.params) {
    const value = recipe.params?.[p.key];
    if (p.choices) out[p.key] = p.choices.some((c) => c.id === value) ? value : p.default;
    else out[p.key] = typeof value === 'number' && Number.isFinite(value) ? Math.min(p.max, Math.max(p.min, value)) : p.default;
  }
  return out;
}

/** One note of a recipe as a Float32Array, peak 0.85. */
export function renderRecipe(recipe, midi = 60, rate = RATE, { seconds } = {}) {
  const m = model(recipe.model);
  if (!m) throw new Error(`unknown model "${recipe.model}"`);
  const p = fullParams(recipe), length = Math.min(p.seconds, seconds ?? Infinity), n = Math.max(64, Math.round(length * rate));
  const ctx = { f0: hz(midi), midi, n, rate, luck: dice('sound', recipe.seed ?? 1, recipe.model, midi) };
  const sound = finishSound(m.make(ctx, p), p, rate);
  for (let i = 0; i < n; i++) if (!Number.isFinite(sound[i])) sound[i] = 0;
  return normalise(fadeOut(sound, Math.min(0.25, length * 0.12), rate));
}

/** A new instrument from a model and one of its presets, ready to be saved. */
export function fromPreset(modelId, presetId, { id, name }) {
  const m = model(modelId), preset = m.presets.find((x) => x.id === presetId) || m.presets[0];
  const doc = { format: 'aetas-instrument', version: 1, id, name, family: m.family, play: { ...m.play, reach: [40, 84], pan: 0, wet: 0.35, ...preset.play }, recipe: { model: m.id, seed: 1, params: { ...preset.params } } };
  if (m.drum) doc.play.reach = [48, 72];
  return doc;
}

/** The models in words and numbers, for the MCP and the documentation. */
export function describeModels(ids = modelIds(), lang = 'en') {
  return ids.map(model).filter(Boolean).map((m) => ({
    id: m.id, name: m.name[lang], about: m.about[lang], family: m.family, held: m.play.held,
    params: m.params.map((p) => ({
      key: p.key, name: p.label[lang], group: GROUPS[p.group][lang], ...(p.choices ? { choices: p.choices.map((c) => c.id) } : { min: p.min, max: p.max, ...(p.step ? { step: p.step } : {}), ...(p.unit ? { unit: p.unit } : {}) }),
      default: p.default, ...(p.hint ? { hint: p.hint[lang] } : {}),
    })),
    presets: m.presets.map((x) => ({ id: x.id, name: x.name[lang], params: x.params })),
  }));
}

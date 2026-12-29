// Notes on paper → a performance: exact times in seconds, small human irregularities, swing, breathing dynamics.
// The rules are those of the game's band leader; only the chance is seeded, so that a performance can be repeated.
import { write } from './write.js';
import { dice } from './random.js';
import { stepsOf, layerId, resolve } from './layers.js';

/**
 * options: instruments(id) → instrument of the library (for reach and drum signs), hands, seed, human (false = like a machine).
 * Returns { events, steps, seconds }. An event: { t, len, i, m | skin, v, slow, layer, step, part, at }.
 */
export function perform(song, options = {}) {
  const { instruments = () => null, hands = {}, seed = 1, human = true } = options;
  const steps = stepsOf(song), last = steps.length - 1, events = [];
  const find = (name) => instruments(resolve(song, name));
  const writing = {
    hands: song.own ? {} : hands, detail: true,
    reach: (name) => find(name)?.play?.reach, signs: (name) => signsOf(find(name)),
  };

  for (const step of steps) {
    const section = song.sections[step.section];
    if (!section) continue;
    const written = write(song, step.section, step.tags, writing), half = written.steps / 2;
    const grow = song.war ? 1 : step.index === 0 || step.index === last ? 0.80 : 0.90 + 0.20 * step.index / last;
    const breath = (at) => grow * (0.88 + 0.20 * Math.sin(Math.PI * Math.min(1, (at % half) / half + 0.12)));
    const chance = new Map(), layers = section.parts.map(layerId);

    for (const n of written.notes) {
      if (!chance.has(n.part)) chance.set(n.part, dice(seed, song.id, step.index, n.part));
      const luck = chance.get(n.part), rnd = () => (human ? luck.next() : 0.5), drums = n.skin != null;
      const late = rnd() * (drums ? 0.004 : 0.010) + (n.at % 2 ? song.step * (song.swing ?? 0.03) : 0);
      const v = n.v * (song.vol ?? 1) * (0.90 + rnd() * 0.18) * breath(n.at), len = n.len * song.step;
      const base = {
        t: step.at + n.at * song.step + late, len, i: resolve(song, n.i || 'skin'), v, slow: !!n.slow,
        layer: layers[n.part], step: step.index, part: n.part, at: n.at,
      };
      if (drums) { events.push({ ...base, skin: n.skin, len: 1, detune: (rnd() - 0.5) * 0.02 }); continue; }
      const turns = (n.turn || (n.may && n.len >= 2 && rnd() < n.may * 0.45)) && n.up && !n.slow, detune = (rnd() - 0.5) * 0.0012;
      if (turns) {
        const quick = Math.min(0.075, song.step * 0.3);
        events.push({ ...base, m: n.m + n.up, len: quick, v: v * 0.62, detune, grace: true });
        events.push({ ...base, m: n.m, t: base.t + quick, len: len - quick, detune });
      } else events.push({ ...base, m: n.m, len: len * (n.slow ? 1 : 0.97) + (n.slow ? 0.35 : 0), detune });
    }
  }
  events.sort((a, b) => a.t - b.t);
  return { events, steps, seconds: steps.length ? steps[last].at + steps[last].seconds : 0 };
}

/** The drum signs of a kit: { B: 12, … } */
export function signsOf(kit) {
  if (!kit?.drums) return undefined;
  return Object.fromEntries(kit.drums.map((d, n) => [d.sign, d.n ?? n]));
}

/** How a note is taken from a recorded or calculated sample. Shared by the live player and by the renderer. */
export function voice(bankEntry, event) {
  const { doc, zones } = bankEntry, play = doc.play, kit = event.skin != null;
  let zone = null;
  if (kit) zone = zones.find((z) => z.n === event.skin);
  else for (const z of zones) if (!zone || Math.abs(z.note - event.m) < Math.abs(zone.note - event.m)) zone = z;
  if (!zone) return null;
  const rate = (kit ? 1 : 2 ** ((event.m - zone.note) / 12)) * (1 + (event.detune || 0)), full = zone.seconds / rate;
  const looped = play.held && zone.loop && event.len > full - 0.12;
  const hold = kit ? Math.min(full, 9) : !play.held ? Math.min(full, event.len + (play.ring ?? 1.1)) : looped ? event.len : Math.min(full - 0.12, event.len);
  const release = play.release ?? (play.held ? (event.slow ? 0.7 : 0.13) : 0.35);
  const stop = looped ? hold + release : Math.min(full, hold + release);
  return { zone, rate, gain: event.v * (play.level ?? 1) * (zone.gain ?? 1), stop, release, looped, fades: play.held || stop < full - 0.02 };
}

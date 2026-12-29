// Songs to begin with: short, complete, and made to be changed.
export const STARTERS = {
  quiet: {
    mode: 'dorian', key: 62, step: 0.36, bar: 6,
    form: ['A:harp', 'A:harp+flute', 'B:harp+flute+viols', 'A:harp+viols'],
    sections: {
      A: { chords: '1 7 4 1', parts: [{ tag: 'harp', i: 'harp', oct: 0, v: 0.42, a: '1 5 8 10 8 5' }, { tag: 'flute', i: 'flute', oct: 1, v: 0.34, n: '5 _ _ 4 3 1 | 2 _ _ _ . 5, | 1 _ 3 4 _ 3 | 1 _ _ _ _ .', turn: 0.2 }, { tag: 'viols', i: 'viols', oct: -1, v: 0.2, p: '1 5' }] },
      B: { chords: '4 1 5 1', parts: [{ tag: 'harp', i: 'harp', oct: 0, v: 0.4, a: '1 5 8 12 10 8' }, { tag: 'flute', i: 'flute', oct: 1, v: 0.36, n: '6 _ 5 4 _ 6 | 5 _ _ _ 3 . | 4 _ 3 2 _ 4 | 3 _ _ 1 _ .', turn: 0.3 }, { tag: 'viols', i: 'viols', oct: -1, v: 0.24, p: '1 5 10' }] },
    },
  },
  dance: {
    mode: 'mixo', key: 62, step: 0.2, bar: 8, swing: 0.1,
    form: ['A:lute+drums', 'A:lute+drums+fiddle', 'B:lute+drums+fiddle+bass', 'A:lute+drums+fiddle+bass'],
    sections: {
      A: { chords: '1 7 4 5', parts: [{ tag: 'fiddle', i: 'fiddle', oct: 1, v: 0.32, n: '1 _ 3 5 4 3 2 1 | 7, _ 2 4 3 2 7, _ | 1 _ 4 6 5 4 3 4 | 5 _ 2 _ 5, _ . .', turn: 0.3 }, { tag: 'lute', i: 'lute', oct: 0, v: 0.4, a: '1 5 8 5 10 5 8 5' }, { tag: 'bass', i: 'oud', oct: -1, v: 0.4, a: '1 _ _ 5 _ _ 8 _' }, { tag: 'drums', v: 0.34, d: 'D . t . d . t k' }] },
      B: { chords: '4 1 7 5', parts: [{ tag: 'fiddle', i: 'fiddle', oct: 1, v: 0.34, n: '6 _ 6 5 4 _ 6 8 | 5 _ 3 _ 1 _ . . | 4 _ 4 3 2 _ 4 7 | 5 _ _ _ 4 3 2 _', turn: 0.3 }, { tag: 'lute', i: 'lute', oct: 0, v: 0.42, a: '1 5 8 10 8 5 8 10' }, { tag: 'bass', i: 'oud', oct: -1, v: 0.42, a: '1 _ 1 _ 5 _ 8 _' }, { tag: 'drums', v: 0.36, d: 'D . t k d . t t | D . t k d t k t' }] },
    },
  },
  battle: {
    mode: 'aeolian', key: 62, step: 0.19, bar: 8, war: true,
    form: ['A:drums+low', 'A:drums+low+viols', 'B:drums+low+viols+horn', 'B:drums+low+viols+horn+choir'],
    sections: {
      A: { chords: '1 1 6 7', parts: [{ tag: 'drums', v: 0.5, d: 'W . t t D . t . | W . t t D t D t' }, { tag: 'low', i: 'viols', oct: -1, v: 0.34, a: '1 . 1 1 5 . 1 .' }, { tag: 'viols', i: 'fiddle', oct: 0, v: 0.3, a: '1 3 5 3 8 3 5 3' }] },
      B: { chords: '1 3 6 5', parts: [{ tag: 'drums', v: 0.55, d: 'W . t t W . t t | W . D . D+t . D t' }, { tag: 'low', i: 'viols', oct: -1, v: 0.36, a: '1 . 1 1 8 . 5 .' }, { tag: 'viols', i: 'fiddle', oct: 0, v: 0.32, a: '1 3 5 8 10 8 5 3' }, { tag: 'horn', i: 'horn', oct: 0, v: 0.42, n: '1 _ _ _ 5 _ _ _ | 7 _ 5 _ 3 _ _ _ | 6 _ _ _ 8 _ 7 6 | 5 _ _ _ _ _ _ .' }, { tag: 'choir', i: 'choir', oct: 0, v: 0.24, p: '1 5 8' }] },
    },
  },
  city: {
    mode: 'dorian', key: 57, step: 0.23, bar: 8, swing: 0.14, own: true,
    form: ['A:keys+drums', 'A:keys+drums+bass', 'B:keys+drums+bass+lead', 'A:keys+drums+bass+lead+pad'],
    sections: {
      A: { chords: '1 4 1 5', parts: [{ tag: 'keys', i: 'piano', oct: 0, v: 0.36, a: '1+5+10 . . 8+10 . . 5+8 .' }, { tag: 'bass', i: 'bass', oct: -1, v: 0.5, a: '1 . . 1 5 . 7 8' }, { tag: 'lead', i: 'clarinet', oct: 1, v: 0.3, n: '5 _ _ 4 3 _ 1 _ | 2 _ _ _ . . 1 2 | 3 _ _ 5 4 _ 3 _ | 2 _ _ _ _ . . .' }, { tag: 'pad', i: 'pad', oct: 0, v: 0.18, p: '1 5 7' }, { tag: 'drums', v: 0.4, d: 'B . h . S . h . | B . h B S . h h' }] },
      B: { chords: '6 7 1 1', parts: [{ tag: 'keys', i: 'piano', oct: 0, v: 0.36, a: '1+5+10 . 8 . 5+10 . 8 .' }, { tag: 'bass', i: 'bass', oct: -1, v: 0.5, a: '1 . 1 . 5 . 8 5' }, { tag: 'lead', i: 'clarinet', oct: 1, v: 0.34, n: '8 _ _ 7 6 _ 5 _ | 7 _ _ 6 5 _ 4 _ | 5 _ _ _ _ _ 3 4 | 5 _ _ . . . . .' }, { tag: 'drums', v: 0.42, d: 'B+r . r . S+r . r . | B+r . r B S+r . r g' }] },
    },
  },
  empty: { mode: 'ionian', key: 60, step: 0.3, bar: 8, form: ['A:harp'], sections: { A: { chords: '1 4 5 1', parts: [{ tag: 'harp', i: 'harp', oct: 0, v: 0.42, n: '1 . . . . . . . | . . . . . . . . | . . . . . . . . | . . . . . . . .' }] } } },
};

# The two formats

Songs and instruments are plain JSON files. The page, the MCP server and the game read the same ones.

- `library/songs/<id>.json` is a song: notes, not sound.
- `library/instruments/<id>.json` is an instrument: a recipe, recordings, or a drum kit.
- `library/samples/` holds the recordings instruments point to (WAV or FLAC).

Everything is checked before it is saved. Unknown fields are errors, so a typing mistake cannot disappear quietly.

## A song

A complete small song. Copy it, change it, save it under another id:

```json
{
  "format": "aetas-song",
  "version": 1,
  "id": "small-example",
  "title": "Small example",
  "mode": "dorian",
  "key": 62,
  "step": 0.3,
  "bar": 6,
  "form": [
    "A:harp",
    "A:harp+tune+drum"
  ],
  "sections": {
    "A": {
      "chords": "1 4 7 1",
      "parts": [
        { "tag": "harp", "i": "harp", "oct": -1, "v": 0.4, "a": "1 5 8 10 8 5" },
        { "tag": "tune", "i": "flute", "oct": 1, "v": 0.35, "n": "5 _ 4 3 _ 1 | 4 _ _ 6 _ 8 | 7 _ 5 4 _ 2 | 1 _ _ _ _ .", "turn": 0.3 },
        { "tag": "drum", "v": 0.4, "d": "D . t . t k" }
      ]
    }
  },
  "mix": { "tune/flute": { "level": 0.9, "pan": 0.2 } }
}
```

Read it like this: section `A` is four bars long, because it has four chords. The `form` plays it twice: first the harp alone, then harp, tune and drum together. That is all the layering there is: **a layer enters where its tag stands in a form step.**

### The song

| Field | Needed | Meaning |
|---|---|---|
| `format`, `version` | yes | `"aetas-song"`, `1` |
| `id` | yes | file name: small letters, digits, hyphens |
| `title`, `titles` | yes / no | title in English; `{ "es": "…" }` for other languages |
| `mode` | yes | `dorian`, `mixo`, `aeolian`, `ionian` or `lydian` |
| `key` | yes | the key note as a MIDI number, 62 = D4 |
| `step` | yes | length of one step in seconds |
| `bar` | yes | steps in a bar, usually 6 or 8 |
| `form` | yes | steps of the form: `"SECTION:tag+tag+tag"` |
| `sections` | yes | name → `{ "chords", "parts" }` |
| `vol` | no | loudness of the whole song, 1 when left out |
| `swing` | no | how late every second step comes, as a part of a step (0.03 when left out) |
| `mix` | no | `"tag/instrument"` → `{ "level", "pan", "wet", "mute" }` |
| `instruments` | no | other names: `{ "tune": "flute" }` lets a part say `"i": "tune"` |
| `notes` | no | remarks |
| `war`, `age`, `seasons`, `own`, `once` | no | where the game uses it: battle music; age 5 to 8; seasons 0 to 3; always these instruments whatever realm is played; played once |

### Chords

One entry per bar: the degree of the scale the chord stands on. `"3/7"` changes halfway through the bar. The number of chords is the length of the section.

### Parts

Every part has `tag` (its name in the form), `v` (loudness, 0 to 1), `oct` (octaves above or below the key note), `i` (the instrument; left out it is the drum kit `skin`) and **exactly one** of these:

| | Kind | Length | Counted from |
|---|---|---|---|
| `n` | line, a tune | every bar of the section, `\|` between them | the key note |
| `a` | pattern | one bar, repeated in every bar | the root of the chord of that bar |
| `p` | pad | held chords, e.g. `"1 5 10"` | the root of the chord; `"root": 1` keeps it on the key note |
| `d` | drums | one or more bars that repeat | – |

`"turn": 0.3` lets the player add small turns by itself, in about three of ten places.

### Signs

One sign is one step; signs stand apart by spaces.

| Sign | Meaning |
|---|---|
| `1` … `7` | the notes of the scale |
| `8` … `21` | the same, one and two octaves higher (8 is 1) |
| `5,` | an octave lower |
| `_` | holds the note one more step |
| `.` | silence |
| `1+5` | struck together |
| `~5` | with a quick turn |

Drums have letters. The kit `skin` knows `D d` deep drum, `t T` rim, `k` ka, `W w` war drum, `j i` jingles, `s` shaker, `z` finger cymbals, `c` clap, `B S g` bass drum, snare, ghost note, `h H r C` hats, ride, crash, `o` tom, `b` brush, `R` roll, `E e x` electric kick, clap, tick. `B+h` strikes two at once. Other kits bring their own letters.

A note that an instrument cannot reach is moved by whole octaves, together with its line.

## An instrument

Every instrument has `format` (`"aetas-instrument"`), `version`, `id`, `name`, `family` (`plucked`, `keys`, `bowed`, `wind`, `brass`, `voice`, `bell`, `synth`, `drums`), `play`, and **exactly one** of `recipe`, `zones`, `drums`.

`play` says how it is used:

| Field | Meaning |
|---|---|
| `held` | `true`: sounds as long as the note (bow, wind, voice). `false`: rings on its own (string, bell) |
| `ring` | seconds it may ring on after its note |
| `release` | seconds it takes to fall silent |
| `reach` | lowest and highest note, as MIDI numbers |
| `pan`, `wet`, `level` | usual place (-1 to 1), echo (0 to 1.5) and loudness |

### Calculated from a recipe

```json
{
  "format": "aetas-instrument",
  "version": 1,
  "id": "small-harp",
  "name": "Small harp",
  "family": "plucked",
  "play": { "held": false, "ring": 1.1, "reach": [48, 84], "pan": -0.2, "wet": 0.4 },
  "recipe": { "model": "string", "seed": 1, "params": { "body": "harp", "ring": 2.6, "nail": 0.05 } }
}
```

`model` names a sound model, `params` holds only what differs from its starting values, `seed` is a roll of the dice: another number gives the same instrument built by another hand. The page shows every parameter as a slider; over the MCP `list_synth_models` names them with their ranges. `roots` (optional) lists the notes that are really calculated; the ones between are made by playing the nearest faster or slower.

### Made of recordings

```json
{ "zones": [
  { "note": 55, "file": "fiddle.flac", "at": 0, "length": 2.4, "gain": 1.1, "loop": [0.9, 2.1] },
  { "note": 62, "file": "fiddle.flac", "at": 2.4, "length": 2.4 }
] }
```

Each zone is a cut out of a sample file: `at` and `length` in seconds, `note` the note that sounds there (62.15 is 15 cents sharp), `loop` from and to, counted from the beginning of the cut. A note is played from the nearest zone.

### A drum kit

```json
{ "drums": [
  { "sign": "B", "n": 0, "name": "Kick", "recipe": { "model": "drum", "params": {} } },
  { "sign": "S", "n": 1, "name": "Snare", "file": "my-kit.wav", "at": 0.5, "length": 0.4 }
] }
```

`sign` is the letter in the song, `n` a number that stays the same when drums are added or taken away.

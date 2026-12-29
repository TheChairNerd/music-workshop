# Music Workshop

See the songs with all their layers, write new ones, build instruments or record them. Everything is JSON, everything runs on your own machine, nothing has to be installed.

![A song with its layers](docs/page.jpg)

It was made for the game [Aetas Imperio](https://github.com/TheChairNerd/aetas-imperio) and comes with its 22 pieces, one more song, and 27 instruments. Everything in the library was made for it: the pieces are written by hand in this notation, and the instruments are calculated note by note, so nothing is recorded or downloaded.

## Start

Made and checked with Node 24.

```
git clone https://github.com/TheChairNerd/music-workshop.git
cd music-workshop
node server.mjs
```

Then open http://localhost:5240/. Another port: `PORT=5241 node server.mjs` (PowerShell: `$env:PORT=5241; node server.mjs`).

The server answers only to this machine. Changes save themselves; what is deleted or overwritten lies in `library/trash/`.

The folder also works on its own, copied anywhere, and without the server on any web host: the library is then read only, and own work stays in the browser (IndexedDB). Take it along with "Save JSON file" and "Export sound". `node tools/index.mjs` brings the list for that up to date after changing files by hand.

## Connect an AI (MCP)

`mcp.mjs` speaks MCP over standard input and output. For Claude Code:

```
claude mcp add music-workshop -- node "<full path>/music-workshop/mcp.mjs"
```

For programs with a configuration file:

```json
{ "mcpServers": { "music-workshop": { "command": "node", "args": ["<full path>/music-workshop/mcp.mjs"] } } }
```

It works on the same library as the page. While the page is open, every change made over the MCP appears there at once.

| Tools | |
|---|---|
| Songs | `list_songs` `get_song` `describe_song` `create_song` `update_song` `replace_song_json` `validate_song` `delete_song` |
| Instruments | `list_instruments` `get_instrument` `list_synth_models` `create_instrument` `update_instrument` `save_instrument_json` `sample_instrument` `delete_instrument` |
| Hearing | `render_song` `render_note` write a WAV into `out/` and report length, peak, loudness and the level of every layer |
| Rest | `notation_help` `undo_edit` `restore_deleted` `export_for_game` |

`export_for_game` gives the song in the notation of `src/audio/score.js`.

Files of other kinds than WAV and FLAC (`sample_instrument`) need ffmpeg in the path; everything else does not.

## In the page

- Tap a block: the layer plays or rests in that step. Double tap, or the pencil: its notes.
- Space plays and stops, Ctrl+Z and Ctrl+Y undo and redo.
- Ctrl and the wheel, or two fingers, zoom.
- On an instrument, the keys A to K play, Z and X change the octave; a drum kit is played with its letters.
- Drop a sound file on the page to sample it, a JSON file to open it.
- `?lang=es` or `?lang=en` chooses the language.

## Folders

| | |
|---|---|
| `core/` | the engine, plain modules without page or file system: notation, writing, sound models, sampling, rendering, checking, editing |
| `ui/`, `index.html`, `fonts/` | the page |
| `node/`, `server.mjs`, `mcp.mjs` | library on disk, web server, MCP server |
| `library/` | songs, instruments, samples, trash |
| `out/` | rendered sounds |
| `tools/` | `import-from-game.mjs` brings songs and instruments of the game in again (for that this folder must lie inside the game's own folder; needs ffmpeg) |
| `test/` | checks |

The formats are described in [FORMAT.md](FORMAT.md).

## Checks

```
node --test test/core.check.mjs test/mcp.check.mjs test/server.check.mjs
```

The check that compares every note with the game's own music code is left out when the game's source is not around this folder.

## Licence

MIT, see [LICENSE](LICENSE): the program, the songs and the instruments. The fonts are IM Fell English SC, IBM Plex Sans and IBM Plex Mono, all under the SIL Open Font License ([fonts/OFL.txt](fonts/OFL.txt)).

Forks, new songs, new instruments and pull requests are welcome.

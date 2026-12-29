// Writes library/index.json again, the list the page reads when it is hosted without the server.   node tools/index.mjs
import { openStore } from '../node/store.mjs';
const store = openStore(); store.index();
const { songs, instruments } = store.overview();
console.log(`${songs.length} songs, ${instruments.length} instruments`);

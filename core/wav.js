// WAV files, both ways. Reads 8, 16, 24 and 32 bit and floating point, any number of channels.

/** Bytes → { rate, channels: [Float32Array …] } */
export function readWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), tag = (at) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  if (bytes.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('this is not a WAV file');
  let form = null, data = null;
  for (let at = 12; at + 8 <= bytes.length;) {
    const id = tag(at), size = view.getUint32(at + 4, true), start = at + 8;
    if (id === 'fmt ') {
      let code = view.getUint16(start, true);
      if (code === 0xfffe && size >= 26) code = view.getUint16(start + 24, true);
      form = { code, count: view.getUint16(start + 2, true), rate: view.getUint32(start + 4, true), bits: view.getUint16(start + 14, true) };
    } else if (id === 'data') data = { start, size: Math.min(size, bytes.length - start) };
    at = start + size + (size & 1);
  }
  if (!form || !data) throw new Error('this WAV file has no sound in it');
  const { code, count, rate, bits } = form, width = bits / 8, frames = Math.floor(data.size / (width * count));
  if (!((code === 1 && [8, 16, 24, 32].includes(bits)) || (code === 3 && [32, 64].includes(bits))) || !count || !rate) throw new Error(`this kind of WAV (code ${code}, ${bits} bit) cannot be read`);
  const read = code === 3 ? (bits === 32 ? (p) => view.getFloat32(p, true) : (p) => view.getFloat64(p, true))
    : bits === 8 ? (p) => (view.getUint8(p) - 128) / 128 : bits === 16 ? (p) => view.getInt16(p, true) / 32768
      : bits === 24 ? (p) => ((view.getInt8(p + 2) << 16) | (view.getUint8(p + 1) << 8) | view.getUint8(p)) / 8388608 : (p) => view.getInt32(p, true) / 2147483648;
  const channels = Array.from({ length: count }, () => new Float32Array(frames));
  for (let i = 0, p = data.start; i < frames; i++) for (let c = 0; c < count; c++, p += width) channels[c][i] = read(p);
  return { rate, channels };
}

/** Channels → bytes of a 16 bit WAV file. */
export function writeWav(channels, rate) {
  const count = channels.length, frames = channels[0].length, bytes = new Uint8Array(44 + frames * count * 2), view = new DataView(bytes.buffer);
  const text = (at, s) => { for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i); };
  text(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, count, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * count * 2, true); view.setUint16(32, count * 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, frames * count * 2, true);
  const body = new Int16Array(bytes.buffer, 44, frames * count);
  for (let c = 0; c < count; c++) { const x = channels[c]; for (let i = 0; i < frames; i++) body[i * count + c] = Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))); }
  return bytes;
}

/** All channels as one. */
export function toMono(channels) {
  if (channels.length === 1) return channels[0];
  const out = new Float32Array(channels[0].length);
  for (const x of channels) for (let i = 0; i < out.length; i++) out[i] += x[i] / channels.length;
  return out;
}

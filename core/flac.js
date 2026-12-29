// A small reader for FLAC files (lossless, about half the size of WAV), so that the library plays everywhere without helpers.

const BLOCK = [0, 192, 576, 1152, 2304, 4608, 0, 0, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768];
const FIXED = [[], [1], [2, -1], [3, -3, 1], [4, -6, 4, -1]];

/** Bytes → { rate, channels: [Float32Array …] } */
export function readFlac(bytes) {
  let pos = 0, bit = 0;                                                                    // byte and bit where reading goes on
  const bits = (n) => {
    let v = 0;
    while (n > 0) {
      const take = Math.min(8 - bit, n);
      v = v * 2 ** take + ((bytes[pos] >> (8 - bit - take)) & ((1 << take) - 1));
      bit += take; n -= take;
      if (bit === 8) { bit = 0; pos++; }
    }
    return v;
  };
  const signed = (n) => { const v = bits(n); return v >= 2 ** (n - 1) ? v - 2 ** n : v; };
  const zeros = () => {                                                                    // how many 0 stand before the next 1
    let n = 0;
    for (;;) {
      const rest = (bytes[pos] << bit) & 255;
      if (rest) { const lead = Math.clz32(rest) - 24; n += lead; bit += lead + 1; if (bit >= 8) { bit -= 8; pos++; } return n; }
      if (pos >= bytes.length) throw new Error('the FLAC file ends too early');
      n += 8 - bit; bit = 0; pos++;
    }
  };

  if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'fLaC') throw new Error('this is not a FLAC file');
  pos = 4;
  let rate = 0, count = 0, depth = 0, total = 0;
  for (let last = 0; !last;) {
    last = bits(1);
    const type = bits(7), size = bits(24), end = pos + size;
    if (type === 0) { pos += 10; rate = bits(20); count = bits(3) + 1; depth = bits(5) + 1; total = bits(36); }
    pos = end; bit = 0;
  }
  if (!total) throw new Error('this FLAC file does not say how long it is');
  const out = Array.from({ length: count }, () => new Float32Array(total)), scale = 1 / 2 ** (depth - 1);

  function residual(x, order, n) {
    const method = bits(2), partitions = 1 << bits(4), wide = method === 1 ? 5 : 4, escape = method === 1 ? 31 : 15;
    let i = order;
    for (let p = 0; p < partitions; p++) {
      const end = (p + 1) * (n / partitions), k = bits(wide);
      if (k === escape) { const w = bits(5); for (; i < end; i++) x[i] = w ? signed(w) : 0; } else for (; i < end; i++) { const u = zeros() * 2 ** k + bits(k); x[i] = u % 2 ? -(u + 1) / 2 : u / 2; }
    }
  }
  function subframe(n, width) {
    const x = new Float64Array(n);
    bits(1);
    const type = bits(6);
    let wasted = 0;
    if (bits(1)) { wasted = zeros() + 1; width -= wasted; }
    if (type === 0) x.fill(signed(width));
    else if (type === 1) for (let i = 0; i < n; i++) x[i] = signed(width);
    else {
      const linear = type >= 32, order = linear ? type - 31 : type - 8;
      if (!linear && (type < 8 || type > 12)) throw new Error('this FLAC file uses something unknown');
      for (let i = 0; i < order; i++) x[i] = signed(width);
      let weights = FIXED[order], shift = 0;
      if (linear) { const precision = bits(4) + 1; shift = signed(5); weights = Array.from({ length: order }, () => signed(precision)); }
      residual(x, order, n);
      const div = 2 ** shift;
      for (let i = order; i < n; i++) { let s = 0; for (let j = 0; j < order; j++) s += weights[j] * x[i - 1 - j]; x[i] += Math.floor(s / div); }
    }
    if (wasted) for (let i = 0; i < n; i++) x[i] *= 2 ** wasted;
    return x;
  }

  for (let done = 0; done < total;) {
    if (bits(14) !== 0x3ffe) throw new Error('the FLAC file is damaged');
    bits(2);
    const size = bits(4), speed = bits(4), layout = bits(4);
    bits(4);
    let lead = bytes[pos++];                                                               // the frame number, written like a UTF-8 letter
    if (lead >= 0xc0) while ((lead <<= 1) & 0x80) pos++;
    const n = size === 6 ? bits(8) + 1 : size === 7 ? bits(16) + 1 : BLOCK[size];
    if (speed === 12) bits(8); else if (speed === 13 || speed === 14) bits(16);
    bits(8);
    const pair = layout >= 8, parts = pair ? 2 : layout + 1, x = [];
    for (let c = 0; c < parts; c++) x.push(subframe(n, depth + (pair && ((layout === 9 && c === 0) || (layout !== 9 && c === 1)) ? 1 : 0)));
    if (layout === 8) for (let i = 0; i < n; i++) x[1][i] = x[0][i] - x[1][i];
    else if (layout === 9) for (let i = 0; i < n; i++) x[0][i] += x[1][i];
    else if (layout === 10) for (let i = 0; i < n; i++) { const side = x[1][i], mid = x[0][i] * 2 + Math.abs(side % 2); x[0][i] = (mid + side) / 2; x[1][i] = (mid - side) / 2; }
    if (bit) { bit = 0; pos++; }
    pos += 2;
    for (let c = 0; c < count; c++) for (let i = 0; i < n && done + i < total; i++) out[c][done + i] = x[c][i] * scale;
    done += n;
  }
  return { rate, channels: out };
}

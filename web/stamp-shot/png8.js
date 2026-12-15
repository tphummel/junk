// A small palette PNG writer, so a stamp is a few KB instead of the 100+ KB a browser makes from the
// same pixels. Plain JavaScript that runs in the browser as written, and in Node for tests.
//
// quantize() reduces RGBA pixels to at most 256 colours (exactly, when the picture has that few,
// otherwise by median cut with error-diffusion dithering). Palette entry 0 is fully transparent and
// holds every pixel that is mostly transparent, so the stamp's perforations stay see-through.
// encodePng8() writes the indices as an indexed PNG.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** @param {Uint8Array} bytes */
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * @param {Uint8ClampedArray | Uint8Array} rgba pixels, 4 bytes each, not premultiplied
 * @param {number} width
 * @param {number} height
 * @param {number} [maxColors] palette size including the transparent entry
 * @returns {{ palette: Uint8Array, indices: Uint8Array }} palette is r,g,b per entry; entry 0 is transparent
 */
export function quantize(rgba, width, height, maxColors = 256) {
  const n = width * height;
  const indices = new Uint8Array(n);
  const opaque = (i) => rgba[i * 4 + 3] >= 128;

  // Few enough colours: use them exactly, no dithering.
  const exact = new Map();
  let fits = true;
  for (let i = 0; i < n && fits; i++) {
    if (!opaque(i)) continue;
    const key = (rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2];
    if (!exact.has(key)) {
      if (exact.size >= maxColors - 1) fits = false;
      else exact.set(key, exact.size + 1);
    }
  }
  if (fits) {
    const palette = new Uint8Array((exact.size + 1) * 3);
    for (const [key, index] of exact) {
      palette[index * 3] = key >> 16;
      palette[index * 3 + 1] = (key >> 8) & 255;
      palette[index * 3 + 2] = key & 255;
    }
    for (let i = 0; i < n; i++) {
      if (opaque(i)) indices[i] = exact.get((rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2]);
    }
    return { palette, indices };
  }

  // Median cut over a 5 bits per channel histogram.
  const bins = 32768;
  const count = new Uint32Array(bins);
  const sum = [new Uint32Array(bins), new Uint32Array(bins), new Uint32Array(bins)];
  for (let i = 0; i < n; i++) {
    if (!opaque(i)) continue;
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    count[key]++;
    sum[0][key] += r;
    sum[1][key] += g;
    sum[2][key] += b;
  }
  const used = [];
  for (let k = 0; k < bins; k++) if (count[k]) used.push(k);
  const channel = (key, c) => (key >> (10 - 5 * c)) & 31; // 0 = red, 1 = green, 2 = blue

  let boxes = [used];
  const population = (box) => box.reduce((total, k) => total + count[k], 0);
  while (boxes.length < maxColors - 1) {
    // Split the most populated box that can still be split.
    let best = -1, bestPop = 0;
    boxes.forEach((box, i) => {
      if (box.length < 2) return;
      const p = population(box);
      if (p > bestPop) { best = i; bestPop = p; }
    });
    if (best < 0) break;
    const box = boxes[best];
    let axis = 0, widest = -1;
    for (let c = 0; c < 3; c++) {
      let lo = 31, hi = 0;
      for (const k of box) { const v = channel(k, c); if (v < lo) lo = v; if (v > hi) hi = v; }
      if (hi - lo > widest) { widest = hi - lo; axis = c; }
    }
    box.sort((a, b) => channel(a, axis) - channel(b, axis));
    let acc = 0, cut = 1;
    for (let i = 0; i < box.length - 1; i++) {
      acc += count[box[i]];
      cut = i + 1;
      if (acc * 2 >= bestPop) break;
    }
    boxes.splice(best, 1, box.slice(0, cut), box.slice(cut));
  }

  const palette = new Uint8Array((boxes.length + 1) * 3);
  boxes.forEach((box, i) => {
    let pop = 0, r = 0, g = 0, b = 0;
    for (const k of box) { pop += count[k]; r += sum[0][k]; g += sum[1][k]; b += sum[2][k]; }
    palette[(i + 1) * 3] = Math.round(r / pop);
    palette[(i + 1) * 3 + 1] = Math.round(g / pop);
    palette[(i + 1) * 3 + 2] = Math.round(b / pop);
  });
  const colours = boxes.length;

  // Map each pixel to its nearest palette colour, spreading the error to its neighbours (Floyd-Steinberg).
  const err = new Float32Array(n * 3);
  const nearestCache = new Int16Array(bins).fill(-1);
  const nearest = (r, g, b) => {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    if (nearestCache[key] >= 0) return nearestCache[key];
    let bestIndex = 1, bestDistance = Infinity;
    for (let p = 1; p <= colours; p++) {
      const dr = palette[p * 3] - r, dg = palette[p * 3 + 1] - g, db = palette[p * 3 + 2] - b;
      const d = dr * dr + dg * dg + db * db;
      if (d < bestDistance) { bestDistance = d; bestIndex = p; }
    }
    nearestCache[key] = bestIndex;
    return bestIndex;
  };
  const spread = (x, y, dr, dg, db, share) => {
    if (x < 0 || x >= width || y >= height) return;
    const j = y * width + x;
    if (!opaque(j)) return;
    err[j * 3] += dr * share;
    err[j * 3 + 1] += dg * share;
    err[j * 3 + 2] += db * share;
  };
  const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!opaque(i)) continue;
      const r = clamp(rgba[i * 4] + err[i * 3]);
      const g = clamp(rgba[i * 4 + 1] + err[i * 3 + 1]);
      const b = clamp(rgba[i * 4 + 2] + err[i * 3 + 2]);
      const p = nearest(r, g, b);
      indices[i] = p;
      const dr = r - palette[p * 3], dg = g - palette[p * 3 + 1], db = b - palette[p * 3 + 2];
      spread(x + 1, y, dr, dg, db, 7 / 16);
      spread(x - 1, y + 1, dr, dg, db, 3 / 16);
      spread(x, y + 1, dr, dg, db, 5 / 16);
      spread(x + 1, y + 1, dr, dg, db, 1 / 16);
    }
  }
  return { palette, indices };
}

async function deflate(bytes) {
  const stream = new CompressionStream("deflate"); // zlib format, which PNG's IDAT needs
  const writer = stream.writable.getWriter();
  writer.write(bytes);
  writer.close();
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * Writes an indexed PNG. Palette entry 0 is transparent; every other entry is opaque.
 * @param {{ width: number, height: number, palette: Uint8Array, indices: Uint8Array }} image
 * @returns {Promise<Uint8Array>}
 */
export async function encodePng8({ width, height, palette, indices }) {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8; // bits per pixel
  ihdr[9] = 3; // indexed colour

  const rows = new Uint8Array((width + 1) * height); // each row starts with filter type 0 (none)
  for (let y = 0; y < height; y++) rows.set(indices.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const idat = await deflate(rows);

  const parts = [
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    chunk("IHDR", ihdr),
    chunk("PLTE", palette),
    chunk("tRNS", Uint8Array.of(0)), // entry 0 transparent; the rest default to opaque
    chunk("IDAT", idat),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((total, p) => total + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/**
 * RGBA pixels to a small palette PNG.
 * @param {Uint8ClampedArray | Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 */
export async function rgbaToSmallPng(rgba, width, height) {
  const { palette, indices } = quantize(rgba, width, height);
  return new Blob([await encodePng8({ width, height, palette, indices })], { type: "image/png" });
}

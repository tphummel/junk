// Tests for the stamp geometry shared by the page (web/stamp-shot/stamp.js). Run with `npm test`.
import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";
import { encodePng8, quantize, rgbaToSmallPng } from "../web/stamp-shot/png8.js";
import { COVERAGE, DEFAULT_OUTPUT_SCALE, H, OUTPUT_SCALES, PITCH, RADIUS, W, clampPosition, fileName, outputSize, parseOutputScale, photoSource, stampScale, svgPath, trace } from "../web/stamp-shot/stamp.js";

function record() {
  const calls = [];
  const path = {};
  for (const name of ["moveTo", "lineTo", "arc", "closePath"]) path[name] = (...args) => calls.push({ name, args });
  return { path, calls };
}

test("the stamp is a 4:5 portrait", () => {
  assert.equal(W / H, 0.8);
});

test("the outline has a notch for every perforation on every edge", () => {
  const { path, calls } = record();
  trace(path);
  const arcs = calls.filter((c) => c.name === "arc");
  assert.equal(arcs.length, 2 * Math.round(W / PITCH) + 2 * Math.round(H / PITCH));
  assert.equal(arcs.length, 58);
  assert.equal(calls[0].name, "moveTo");
  assert.equal(calls.at(-1).name, "closePath");
});

test("notches are semicircles centred on the edge, bulging inward", () => {
  const { path, calls } = record();
  trace(path);
  for (const { args: [cx, cy, r, a0, a1] } of calls.filter((c) => c.name === "arc")) {
    assert.equal(r, RADIUS);
    assert.ok(cx === 0 || cx === W || cy === 0 || cy === H, `(${cx}, ${cy}) is not on an edge`);
    assert.ok(Math.abs(Math.abs(a1 - a0) - Math.PI) < 1e-9, "sweeps half a turn");
    // The deepest point of the notch is inside the stamp.
    const mid = (a0 + a1) / 2;
    const x = cx + r * Math.cos(mid);
    const y = cy + r * Math.sin(mid);
    assert.ok(x >= 0 && x <= W && y >= 0 && y <= H, `(${x}, ${y}) is outside the stamp`);
    assert.ok(Math.abs(x - cx) + Math.abs(y - cy) > r - 1e-9, "the notch points away from the edge");
  }
});

test("outline lines stay inside the stamp rectangle", () => {
  const { path, calls } = record();
  trace(path);
  for (const { args } of calls.filter((c) => c.name === "lineTo" || c.name === "moveTo")) {
    assert.ok(args[0] >= 0 && args[0] <= W && args[1] >= 0 && args[1] <= H);
  }
});

test("svg path has one arc per notch and is a single closed outline", () => {
  const d = svgPath();
  assert.equal((d.match(/A/g) || []).length, 58);
  assert.equal((d.match(/M/g) || []).length, 1);
  assert.ok(d.startsWith("M0 0"));
  assert.ok(d.endsWith("Z"));
});

test("the stamp covers the same share of any image and always fits", () => {
  for (const [w, h] of [[3000, 2000], [2000, 3000], [1000, 1000], [4000, 500], [100, 100], [500, 4000]]) {
    const s = stampScale(w, h);
    assert.ok(W * s <= w && H * s <= h, `${w}x${h}: stamp ${W * s}x${H * s} does not fit`);
    assert.ok(H * s <= COVERAGE * h + 1e-9 || W * s <= COVERAGE * w * (W / H) + 1e-9);
  }
  // A landscape photo: height-limited.
  assert.equal(H * stampScale(3000, 2000), 800);
  // A tall, narrow image: width-limited, still 4:5.
  const s = stampScale(500, 4000);
  assert.equal(W * s, 0.4 * 500); // limited by width: the stamp is 40% of the image width
  assert.ok(Math.abs((W * s) / (H * s) - 0.8) < 1e-9);
});

test("the stamp can't leave the image", () => {
  const s = stampScale(3000, 2000); // 800 high, 640 wide
  assert.deepEqual(clampPosition({ x: -50, y: -50 }, s, 3000, 2000), { x: 0, y: 0 });
  assert.deepEqual(clampPosition({ x: 9999, y: 9999 }, s, 3000, 2000), { x: 3000 - 640, y: 2000 - 800 });
  assert.deepEqual(clampPosition({ x: 100, y: 200 }, s, 3000, 2000), { x: 100, y: 200 });
});

test("the picture fills the whole stamp, edge to edge, in image pixels", () => {
  assert.deepEqual(photoSource({ x: 100, y: 50 }, 2), { x: 100, y: 50, w: 288, h: 360 });
});

test("a stamp is one of two fixed sizes, 288 x 360 by default or 144 x 180, both 4:5", () => {
  assert.deepEqual(OUTPUT_SCALES, [2, 1]);
  assert.equal(DEFAULT_OUTPUT_SCALE, 2);
  assert.deepEqual(outputSize(2), { width: 288, height: 360 });
  assert.deepEqual(outputSize(1), { width: 144, height: 180 });
});

test("a saved size is used only if it is one of the offered sizes", () => {
  assert.equal(parseOutputScale("1"), 1);
  assert.equal(parseOutputScale("2"), 2);
  assert.equal(parseOutputScale(null), 2);
  assert.equal(parseOutputScale("3"), 2);
  assert.equal(parseOutputScale("big"), 2);
});

/** Reads back a PNG the page wrote: its chunks, palette, transparency and decoded index rows. */
function readPng(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks = {};
  const idat = [];
  for (let at = 8; at < bytes.length; ) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const data = bytes.subarray(at + 8, at + 8 + length);
    assert.equal(view.getUint32(at + 8 + length), zlib.crc32(bytes.subarray(at + 4, at + 8 + length)), `${type} crc`);
    if (type === "IDAT") idat.push(data); else chunks[type] = data;
    at += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  return { chunks, raw, width: new DataView(chunks.IHDR.buffer, chunks.IHDR.byteOffset).getUint32(0), height: new DataView(chunks.IHDR.buffer, chunks.IHDR.byteOffset).getUint32(4) };
}

/** A smooth photo-like picture, with a transparent hole in the middle. */
function gradient(width, height) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      rgba.set([(x * 255) / width, (y * 255) / height, ((x + y) * 255) / (width + height), 255], i);
      if (Math.abs(x - width / 2) < 4 && Math.abs(y - height / 2) < 4) rgba[i + 3] = 0;
    }
  }
  return rgba;
}

test("a picture with few colours keeps them exactly, with the transparent pixel first", () => {
  const rgba = Uint8ClampedArray.of(255, 0, 0, 255, 0, 0, 255, 255, 9, 9, 9, 0, 255, 0, 0, 255);
  const { palette, indices } = quantize(rgba, 4, 1);
  assert.deepEqual([...indices], [1, 2, 0, 1]);
  assert.deepEqual([...palette.subarray(3, 9)], [255, 0, 0, 0, 0, 255]);
});

test("a photo is reduced to a palette of at most 256 entries and stays close to the original", () => {
  const rgba = gradient(144, 180);
  const { palette, indices } = quantize(rgba, 144, 180);
  assert.ok(palette.length / 3 <= 256);
  let worst = 0, total = 0, count = 0;
  for (let i = 0; i < indices.length; i++) {
    if (rgba[i * 4 + 3] === 0) { assert.equal(indices[i], 0); continue; }
    assert.ok(indices[i] > 0);
    const d = Math.max(...[0, 1, 2].map((c) => Math.abs(palette[indices[i] * 3 + c] - rgba[i * 4 + c])));
    worst = Math.max(worst, d); total += d; count++;
  }
  assert.ok(total / count < 12, `mean error ${total / count}`);
  assert.ok(worst < 64, `worst error ${worst}`);
});

test("the encoder writes a valid indexed PNG with a transparent first entry", async () => {
  const rgba = gradient(40, 50);
  const { palette, indices } = quantize(rgba, 40, 50);
  const png = await encodePng8({ width: 40, height: 50, palette, indices });
  const { chunks, raw, width, height } = readPng(png);
  assert.equal(width, 40);
  assert.equal(height, 50);
  assert.deepEqual([...chunks.IHDR.subarray(8, 10)], [8, 3]); // 8 bits, indexed colour
  assert.deepEqual([...chunks.tRNS], [0]);
  assert.deepEqual([...chunks.PLTE], [...palette]);
  for (let y = 0; y < 50; y++) {
    assert.equal(raw[y * 41], 0); // filter none
    assert.deepEqual([...raw.subarray(y * 41 + 1, y * 41 + 41)], [...indices.subarray(y * 40, y * 40 + 40)]);
  }
});

test("a stamp of either size is a few KB, far under what the browser's own PNG makes", async () => {
  for (const scale of OUTPUT_SCALES) {
    const { width, height } = outputSize(scale);
    const blob = await rgbaToSmallPng(gradient(width, height), width, height);
    assert.equal(blob.type, "image/png");
    assert.ok(blob.size < 40_000, `${width}: ${blob.size} bytes`);
    assert.ok(blob.size < (width * height * 4) / 5);
  }
});

test("file names carry the local timestamp", () => {
  assert.equal(fileName(new Date(2026, 11, 12, 14, 30, 5)), "stamp-2026-12-12-143005.png");
  assert.equal(fileName(new Date(2026, 0, 2, 3, 4, 5)), "stamp-2026-01-02-030405.png");
});

// Tests for the stamp geometry shared by the page (web/stamp-shot/stamp.js). Run with `npm test`.
import assert from "node:assert/strict";
import test from "node:test";
import { COVERAGE, H, MAX_BYTES, MIN_HEIGHT, PITCH, RADIUS, W, clampPosition, fileName, outputScale, photoSource, shrink, stampScale, svgPath, trace } from "../web/stamp-shot/stamp.js";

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

test("output starts at the image's own resolution, capped at 2000 pixels high", () => {
  assert.equal(outputScale(2), 2);
  assert.equal(outputScale(50), 2000 / H);
});

test("the size limit is under 500 KB however it is counted", () => {
  assert.ok(MAX_BYTES <= 500 * 1000);
});

test("shrinking always makes the stamp smaller, by at most half, and stops at the minimum height", () => {
  for (const bytes of [MAX_BYTES + 1, 600_000, 1_000_000, 4_000_000, 50_000_000]) {
    const next = shrink(10, bytes);
    assert.ok(next < 10, `${bytes} bytes did not shrink`);
    assert.ok(next >= 5, `${bytes} bytes shrank by more than half`);
  }
  assert.equal(shrink(MIN_HEIGHT / H, 5_000_000), MIN_HEIGHT / H);
  assert.equal(shrink(MIN_HEIGHT / H + 0.01, 50_000_000), MIN_HEIGHT / H);
});

test("a file twice the limit shrinks each side to about 65%: pixels scale with the square of that", () => {
  const next = shrink(10, MAX_BYTES * 2);
  assert.ok(next > 6.4 && next < 6.6, `${next}`);
});

test("file names carry the local timestamp", () => {
  assert.equal(fileName(new Date(2026, 11, 12, 14, 30, 5)), "stamp-2026-12-12-143005.png");
  assert.equal(fileName(new Date(2026, 0, 2, 3, 4, 5)), "stamp-2026-01-02-030405.png");
});

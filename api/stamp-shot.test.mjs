// Tests for the stamp geometry shared by the page (web/stamp-shot/stamp.js). Run with `npm test`.
import assert from "node:assert/strict";
import test from "node:test";
import { COVERAGE, H, MARGIN, PITCH, RADIUS, W, clampPosition, fileName, outputScale, photoRect, photoSource, stampScale, svgPath, trace } from "../web/stamp-shot/stamp.js";

function record() {
  const calls = [];
  const path = {};
  for (const name of ["moveTo", "lineTo", "arc", "closePath"]) path[name] = (...args) => calls.push({ name, args });
  return { path, calls };
}

test("the stamp is a 4:5 portrait with a 12 unit margin", () => {
  assert.equal(W / H, 0.8);
  assert.deepEqual(photoRect, { x: 12, y: 12, w: 120, h: 156 });
  assert.equal(MARGIN, 12);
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

test("svg path has one arc per notch and an optional picture hole", () => {
  const plain = svgPath(false);
  const holed = svgPath(true);
  assert.equal((plain.match(/A/g) || []).length, 58);
  assert.ok(plain.startsWith("M0 0"));
  assert.ok(plain.endsWith("Z"));
  assert.ok(holed.startsWith(plain));
  assert.ok(holed.endsWith("M12 12h120v156h-120Z"));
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

test("the picture area is the stamp minus its margin, in image pixels", () => {
  assert.deepEqual(photoSource({ x: 100, y: 50 }, 2), { x: 124, y: 74, w: 240, h: 312 });
});

test("output is at the image's own resolution, capped", () => {
  assert.equal(outputScale(2), 2);
  assert.equal(outputScale(50), 3000 / H);
});

test("file names carry the local timestamp", () => {
  assert.equal(fileName(new Date(2026, 11, 12, 14, 30, 5)), "stamp-2026-12-12-143005.png");
  assert.equal(fileName(new Date(2026, 0, 2, 3, 4, 5)), "stamp-2026-01-02-030405.png");
});

const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../stamp-core.js');

function record() {
  const calls = [];
  const ctx = {};
  for (const name of ['moveTo', 'lineTo', 'arc', 'closePath']) {
    ctx[name] = (...args) => calls.push({ name, args });
  }
  return { ctx, calls };
}

test('stamp is a fixed 4:5 portrait', () => {
  assert.equal(core.W / core.H, 0.8);
  assert.deepEqual(core.photoRect, { x: 12, y: 12, w: 120, h: 156 });
});

test('outline has a notch for every perforation on every edge', () => {
  const { ctx, calls } = record();
  core.trace(ctx);
  const arcs = calls.filter((c) => c.name === 'arc');
  // 13 across the top and bottom, 16 down each side.
  assert.equal(arcs.length, 2 * 13 + 2 * 16);
  assert.equal(calls[0].name, 'moveTo');
  assert.equal(calls.at(-1).name, 'closePath');
});

test('notches are semicircles centred on the edge', () => {
  const { ctx, calls } = record();
  core.trace(ctx);
  for (const { args: [cx, cy, r, a0, a1] } of calls.filter((c) => c.name === 'arc')) {
    assert.equal(r, core.RADIUS);
    const onEdge = cx === 0 || cx === core.W || cy === 0 || cy === core.H;
    assert.ok(onEdge, `notch centre (${cx}, ${cy}) is not on an edge`);
    assert.ok(Math.abs(Math.abs(a1 - a0) - Math.PI) < 1e-9, 'sweeps half a turn');
  }
});

test('notches bulge inward', () => {
  const { ctx, calls } = record();
  core.trace(ctx);
  for (const { args: [cx, cy, r, a0, a1, anticlockwise] } of calls.filter((c) => c.name === 'arc')) {
    // Midpoint of the sweep, the deepest point of the notch.
    const mid = (a0 + a1) / 2;
    const x = cx + r * Math.cos(mid);
    const y = cy + r * Math.sin(mid);
    assert.ok(x >= 0 && x <= core.W && y >= 0 && y <= core.H, `(${x}, ${y}) is outside the stamp`);
    assert.equal(typeof anticlockwise, 'boolean');
  }
});

test('outline lines stay within the stamp rectangle', () => {
  const { ctx, calls } = record();
  core.trace(ctx);
  for (const { args } of calls.filter((c) => c.name === 'lineTo' || c.name === 'moveTo')) {
    assert.ok(args[0] >= 0 && args[0] <= core.W && args[1] >= 0 && args[1] <= core.H);
  }
});

test('svg path has one arc per notch and an optional picture hole', () => {
  const plain = core.svgPath(false);
  const holed = core.svgPath(true);
  assert.equal((plain.match(/A/g) || []).length, 58);
  assert.ok(plain.startsWith('M0 0'));
  assert.ok(plain.endsWith('Z'));
  assert.ok(holed.startsWith(plain));
  assert.ok(holed.endsWith('M12 12h120v156h-120Z'));
});

test('file names carry the local timestamp', () => {
  assert.equal(core.fileName(new Date(2026, 11, 12, 14, 30, 5)), 'stamp-2026-12-12-143005.png');
  assert.equal(core.fileName(new Date(2026, 0, 2, 3, 4, 5)), 'stamp-2026-01-02-030405.png');
});

test('folder names stay inside Downloads', () => {
  assert.equal(core.sanitizeFolder('Stamps'), 'Stamps');
  assert.equal(core.sanitizeFolder(''), 'Stamps');
  assert.equal(core.sanitizeFolder('   '), 'Stamps');
  assert.equal(core.sanitizeFolder('../../etc'), 'etc');
  assert.equal(core.sanitizeFolder('/abs/path'), 'abs/path');
  assert.equal(core.sanitizeFolder('C:\\Users\\me'), 'C/Users/me');
  assert.equal(core.sanitizeFolder('a<b>/c?d'), 'ab/cd');
  assert.equal(core.sanitizeFolder('..'), 'Stamps');
});

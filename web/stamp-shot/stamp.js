// Stamp geometry shared by the page and its tests (api/stamp-shot.test.mjs).
// Plain JavaScript that runs in the browser as written. Units are "stamp units": the stamp is
// W x H units with the origin at its top-left corner, matching canvas and SVG.

export const W = 144;
export const H = 180;
export const RADIUS = 3.5;
export const PITCH = 11;

/** How much of the image's height the stamp covers at most. */
export const COVERAGE = 0.4;

// Edges walked clockwise on screen. d runs along the edge, n points inward.
const sides = [
  { sx: 0, sy: 0, dx: 1, dy: 0, nx: 0, ny: 1, length: W },
  { sx: W, sy: 0, dx: 0, dy: 1, nx: -1, ny: 0, length: H },
  { sx: W, sy: H, dx: -1, dy: 0, nx: 0, ny: -1, length: W },
  { sx: 0, sy: H, dx: 0, dy: -1, nx: 1, ny: 0, length: H },
];

/**
 * Draws the perforated paper outline onto anything with the canvas path methods (a Path2D, a 2D
 * context, or a recorder in tests).
 * @param {{ moveTo: Function, lineTo: Function, arc: Function, closePath: Function }} path
 */
export function trace(path) {
  path.moveTo(0, 0);
  for (const s of sides) {
    const count = Math.max(1, Math.round(s.length / PITCH));
    const step = s.length / count;
    // Which way the inward semicircle turns, so it bulges toward n.
    const cross = -s.dx * s.ny + s.dy * s.nx;
    const anticlockwise = cross < 0;
    for (let k = 0; k < count; k++) {
      const along = (k + 0.5) * step;
      const cx = s.sx + s.dx * along;
      const cy = s.sy + s.dy * along;
      path.lineTo(cx - s.dx * RADIUS, cy - s.dy * RADIUS);
      const start = Math.atan2(-s.dy, -s.dx);
      path.arc(cx, cy, RADIUS, start, start + (anticlockwise ? -Math.PI : Math.PI), anticlockwise);
    }
    path.lineTo(s.sx + s.dx * s.length, s.sy + s.dy * s.length);
  }
  path.closePath();
}

/** The same outline as SVG path data. */
export function svgPath() {
  const f = (n) => Number(n.toFixed(3));
  let d = "";
  trace({
    moveTo: (x, y) => { d += `M${f(x)} ${f(y)}`; },
    lineTo: (x, y) => { d += `L${f(x)} ${f(y)}`; },
    arc: (cx, cy, r, _a0, a1, anticlockwise) => {
      d += `A${r} ${r} 0 0 ${anticlockwise ? 0 : 1} ${f(cx + r * Math.cos(a1))} ${f(cy + r * Math.sin(a1))}`;
    },
    closePath: () => { d += "Z"; },
  });
  return d;
}

/**
 * Image pixels per stamp unit: the stamp is the same size relative to every image, at most
 * COVERAGE of its height, and always fits inside it.
 * @param {number} imgW
 * @param {number} imgH
 */
export function stampScale(imgW, imgH) {
  return (COVERAGE * Math.min(imgH, imgW / (W / H))) / H;
}

/**
 * Keeps the stamp's top-left corner `{x, y}` (image pixels) so the whole stamp stays inside the image.
 * @param {{ x: number, y: number }} pos
 * @param {number} scale image pixels per stamp unit
 * @param {number} imgW
 * @param {number} imgH
 */
export function clampPosition(pos, scale, imgW, imgH) {
  const maxX = Math.max(0, imgW - W * scale);
  const maxY = Math.max(0, imgH - H * scale);
  return { x: Math.min(Math.max(0, pos.x), maxX), y: Math.min(Math.max(0, pos.y), maxY) };
}

/**
 * The part of the image that ends up in the stamp, in image pixels. The picture runs edge to edge
 * and the perforations cut into it.
 * @param {{ x: number, y: number }} pos stamp top-left, image pixels
 * @param {number} scale image pixels per stamp unit
 */
export function photoSource(pos, scale) {
  return { x: pos.x, y: pos.y, w: W * scale, h: H * scale };
}

/** The largest file the page aims for, in bytes (decimal, so it's under 500 KB however it's counted). */
export const MAX_BYTES = 500_000;
/** The stamp is never made smaller than this many pixels high. */
export const MIN_HEIGHT = 120;

/**
 * First guess at output pixels per stamp unit: the stamp at the image's own resolution, capped.
 * @param {number} scale image pixels per stamp unit
 * @param {number} [maxHeight]
 */
export function outputScale(scale, maxHeight = 2000) {
  return Math.min(scale, maxHeight / H);
}

/**
 * The next, smaller output scale after a file came out `bytes` big. A PNG's size grows roughly with
 * its pixel count, so each side shrinks by the square root of the ratio, with a margin so the next
 * try lands under the limit. Always shrinks, by at most half, and stops at MIN_HEIGHT.
 * @param {number} k current output pixels per stamp unit
 * @param {number} bytes size of the file made at `k`
 * @param {number} [maxBytes]
 */
export function shrink(k, bytes, maxBytes = MAX_BYTES) {
  const factor = Math.max(0.5, Math.min(0.95, Math.sqrt(maxBytes / bytes) * 0.92));
  return Math.max(k * factor, MIN_HEIGHT / H);
}

/** @param {Date} date local time */
export function fileName(date) {
  const p = (n) => String(n).padStart(2, "0");
  return `stamp-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}.png`;
}

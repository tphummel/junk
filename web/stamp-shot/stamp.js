// Stamp geometry shared by the page and its tests (api/stamp-shot.test.mjs).
// Plain JavaScript that runs in the browser as written. Units are "stamp units": the stamp is
// W x H units with the origin at its top-left corner, matching canvas and SVG.

export const W = 144;
export const H = 180;
export const MARGIN = 12;
export const RADIUS = 3.5;
export const PITCH = 11;

/** How much of the image's height the stamp covers at most. */
export const COVERAGE = 0.4;

/** The picture area inside the paper margin, in stamp units. */
export const photoRect = { x: MARGIN, y: MARGIN, w: W - 2 * MARGIN, h: H - 2 * MARGIN };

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

/**
 * The same outline as SVG path data. With `hole`, the picture area is added as a second subpath so
 * an even-odd fill leaves it clear.
 * @param {boolean} [hole]
 */
export function svgPath(hole = false) {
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
  if (hole) d += `M${photoRect.x} ${photoRect.y}h${photoRect.w}v${photoRect.h}h${-photoRect.w}Z`;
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
 * The part of the image that ends up in the picture area, in image pixels.
 * @param {{ x: number, y: number }} pos stamp top-left, image pixels
 * @param {number} scale image pixels per stamp unit
 */
export function photoSource(pos, scale) {
  return { x: pos.x + photoRect.x * scale, y: pos.y + photoRect.y * scale, w: photoRect.w * scale, h: photoRect.h * scale };
}

/**
 * Output pixels per stamp unit: the stamp at the image's own resolution, capped so the file stays
 * a manageable size.
 * @param {number} scale image pixels per stamp unit
 * @param {number} [maxHeight]
 */
export function outputScale(scale, maxHeight = 3000) {
  return Math.min(scale, maxHeight / H);
}

/** @param {Date} date local time */
export function fileName(date) {
  const p = (n) => String(n).padStart(2, "0");
  return `stamp-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}.png`;
}

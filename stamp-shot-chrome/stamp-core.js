// Stamp geometry and naming helpers shared by the content script, the service
// worker and the tests. A classic script (no modules) so it can be injected
// into pages and loaded with importScripts. Coordinates are CSS pixels with a
// top-left origin, matching canvas and SVG.
(function (root) {
  const W = 144;
  const H = 180;
  const MARGIN = 12;
  const RADIUS = 3.5;
  const PITCH = 11;

  const photoRect = { x: MARGIN, y: MARGIN, w: W - 2 * MARGIN, h: H - 2 * MARGIN };

  // Edges walked clockwise on screen. d runs along the edge, n points inward.
  const sides = [
    { sx: 0, sy: 0, dx: 1, dy: 0, nx: 0, ny: 1, length: W },
    { sx: W, sy: 0, dx: 0, dy: 1, nx: -1, ny: 0, length: H },
    { sx: W, sy: H, dx: -1, dy: 0, nx: 0, ny: -1, length: W },
    { sx: 0, sy: H, dx: 0, dy: -1, nx: 1, ny: 0, length: H },
  ];

  // Draws the perforated paper outline onto anything with the canvas path
  // methods (Path2D, a 2D context, or a recorder in tests).
  function trace(path) {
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

  // The same outline as SVG path data. With hole, the picture area is added as
  // a second subpath so an even-odd fill leaves it clear.
  function svgPath(hole) {
    const f = (n) => Number(n.toFixed(3));
    let d = '';
    const recorder = {
      moveTo: (x, y) => { d += `M${f(x)} ${f(y)}`; },
      lineTo: (x, y) => { d += `L${f(x)} ${f(y)}`; },
      arc: (cx, cy, r, a0, a1, anticlockwise) => {
        const x = cx + r * Math.cos(a1);
        const y = cy + r * Math.sin(a1);
        d += `A${r} ${r} 0 0 ${anticlockwise ? 0 : 1} ${f(x)} ${f(y)}`;
      },
      closePath: () => { d += 'Z'; },
    };
    trace(recorder);
    if (hole) {
      const p = photoRect;
      d += `M${p.x} ${p.y}h${p.w}v${p.h}h${-p.w}Z`;
    }
    return d;
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  function fileName(date) {
    return `stamp-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
      `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.png`;
  }

  // A folder path inside Downloads: no absolute paths, no "..", no characters
  // Chrome rejects. Falls back to "Stamps".
  function sanitizeFolder(input) {
    const parts = String(input || '')
      .split(/[\\/]+/)
      .map((p) => p.replace(/[<>:"|?*\u0000-\u001f]/g, '').trim())
      .filter((p) => p && p !== '.' && p !== '..');
    return parts.length ? parts.join('/') : 'Stamps';
  }

  const api = { W, H, MARGIN, RADIUS, PITCH, photoRect, trace, svgPath, fileName, sanitizeFolder };
  root.StampCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

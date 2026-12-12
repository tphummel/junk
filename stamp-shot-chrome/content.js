// Injected into the page when the toolbar button is clicked. Shows a fixed-size
// stamp frame you can drag around; the middle is see-through and clicks pass
// through it to the page.
(() => {
  if (window.__stampShot) {
    window.__stampShot.toggle();
    return;
  }

  const { W, H, MARGIN, photoRect, svgPath } = StampCore;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const POSITION_KEY = 'stampPosition';

  const css = `
    :host { all: initial; position: fixed; z-index: 2147483647; width: ${W}px; height: ${H}px; pointer-events: none; }
    svg { display: block; overflow: visible; }
    .paper { fill: rgba(255,255,255,0.92); fill-rule: evenodd; stroke: rgba(0,0,0,0.35); stroke-width: 0.75; pointer-events: visiblePainted; cursor: grab; }
    .paper.dragging { cursor: grabbing; }
    .photo { fill: none; stroke: rgba(0,0,0,0.25); pointer-events: none; }
    .shutter { position: absolute; left: ${W / 2 - 40}px; top: ${H + 8}px; width: 80px; height: 26px; pointer-events: auto;
      font: 600 12px/26px -apple-system, system-ui, sans-serif; color: #222; background: rgba(255,255,255,0.95);
      border: 0.75px solid rgba(0,0,0,0.35); border-radius: 13px; cursor: pointer; padding: 0; }
    .shutter:hover { background: #fff; }
    .shutter.above { top: -34px; }
    .toast { position: absolute; left: 50%; transform: translateX(-50%); white-space: nowrap; pointer-events: none;
      font: 12px/1.3 -apple-system, system-ui, sans-serif; color: #fff; background: rgba(30,30,30,0.9);
      padding: 6px 10px; border-radius: 6px; opacity: 0; transition: opacity 0.2s; top: ${H + 40}px; }
    .toast.above { top: -72px; }
    .toast.show { opacity: 1; }
    .flash { animation: flash 0.25s ease-out; }
    @keyframes flash { from { opacity: 0.3; } to { opacity: 1; } }
  `;

  const host = document.createElement('div');
  host.id = 'stamp-shot-host';
  const shadow = host.attachShadow({ mode: 'open' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  shadow.adoptedStyleSheets = [sheet];

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', W);
  svg.setAttribute('height', H);
  const paper = document.createElementNS(SVG_NS, 'path');
  paper.setAttribute('class', 'paper');
  paper.setAttribute('d', svgPath(true));
  const photo = document.createElementNS(SVG_NS, 'rect');
  photo.setAttribute('class', 'photo');
  for (const [k, v] of Object.entries({ x: photoRect.x, y: photoRect.y, width: photoRect.w, height: photoRect.h })) {
    photo.setAttribute(k, v);
  }
  svg.append(paper, photo);

  const shutter = document.createElement('button');
  shutter.className = 'shutter';
  shutter.type = 'button';
  shutter.textContent = 'Take stamp';
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  shadow.append(svg, shutter, toast);

  host.style.left = '0px';
  host.style.top = '0px';
  document.documentElement.append(host);

  // --- position ---------------------------------------------------------

  function place(x, y) {
    const maxX = Math.max(0, window.innerWidth - W);
    const maxY = Math.max(0, window.innerHeight - H);
    x = Math.min(Math.max(0, x), maxX);
    y = Math.min(Math.max(0, y), maxY);
    host.style.left = `${x}px`;
    host.style.top = `${y}px`;
    const flip = y + H + 80 > window.innerHeight;
    shutter.classList.toggle('above', flip);
    toast.classList.toggle('above', flip);
  }

  place((window.innerWidth - W) / 2, (window.innerHeight - H) / 2);
  chrome.storage.local.get(POSITION_KEY).then((saved) => {
    const p = saved[POSITION_KEY];
    if (p) place(p.x, p.y);
  });

  let drag = null;
  paper.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const r = host.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    paper.setPointerCapture(e.pointerId);
    paper.classList.add('dragging');
    e.preventDefault();
  });
  paper.addEventListener('pointermove', (e) => {
    if (drag) place(e.clientX - drag.dx, e.clientY - drag.dy);
  });
  const endDrag = () => {
    if (!drag) return;
    drag = null;
    paper.classList.remove('dragging');
    const r = host.getBoundingClientRect();
    chrome.storage.local.set({ [POSITION_KEY]: { x: r.left, y: r.top } });
  };
  paper.addEventListener('pointerup', endDrag);
  paper.addEventListener('pointercancel', endDrag);
  window.addEventListener('resize', () => {
    const r = host.getBoundingClientRect();
    place(r.left, r.top);
  });

  // --- taking a stamp ---------------------------------------------------

  let toastTimer;
  function say(message) {
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2500);
  }

  const nextFrames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const loadImage = (src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not read the screenshot.'));
    img.src = src;
  });

  let busy = false;
  async function take() {
    if (busy) return;
    busy = true;
    try {
      const box = svg.getBoundingClientRect();
      const area = { x: box.left + photoRect.x, y: box.top + photoRect.y, w: photoRect.w, h: photoRect.h };

      // Hide the frame so none of it can end up in the shot.
      host.style.visibility = 'hidden';
      await nextFrames();
      let reply;
      try {
        reply = await chrome.runtime.sendMessage({ type: 'capture' });
      } finally {
        host.style.visibility = 'visible';
      }
      if (!reply || !reply.ok) throw new Error((reply && reply.error) || 'Could not capture the page.');

      const img = await loadImage(reply.dataUrl);
      // Screenshot pixels per CSS pixel; accounts for display density and zoom.
      const f = img.width / window.innerWidth;
      const canvas = StampRender.render(
        img, { x: area.x * f, y: area.y * f, w: area.w * f, h: area.h * f }, f);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));

      let message = 'Copied to clipboard';
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      } catch (err) {
        message = 'Couldn’t copy. Click “Take stamp” on the frame';
      }

      const { saveEnabled } = await chrome.storage.local.get({ saveEnabled: false });
      if (saveEnabled) {
        const saved = await chrome.runtime.sendMessage({ type: 'save', dataUrl: canvas.toDataURL('image/png') });
        message += saved && saved.ok ? ` and saved to Downloads/${saved.folder}` : ' (saving failed)';
      }
      svg.classList.remove('flash');
      void svg.getBoundingClientRect();
      svg.classList.add('flash');
      say(message);
    } catch (err) {
      say(err.message || 'Something went wrong');
    } finally {
      busy = false;
    }
  }

  paper.addEventListener('dblclick', take);
  shutter.addEventListener('click', take);

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'take' && host.isConnected && host.style.display !== 'none') take();
  });

  window.__stampShot = {
    toggle() {
      host.style.display = host.style.display === 'none' ? '' : 'none';
    },
  };
})();

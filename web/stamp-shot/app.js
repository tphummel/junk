import { H, W, clampPosition, fileName, outputScale, photoRect, photoSource, stampScale, svgPath, trace } from "./stamp.js";

const $ = (id) => document.getElementById(id);
const drop = $("drop");
const editor = $("editor");
const photo = $("photo");
const overlay = $("overlay");
const errorBox = $("error");
const fileInput = $("file");
const SVG_NS = "http://www.w3.org/2000/svg";

/** @type {{ w: number, h: number, scale: number, pos: { x: number, y: number } } | null} */
let state = null;
let objectUrl = "";

// --- overlay -------------------------------------------------------------

const group = document.createElementNS(SVG_NS, "g");
group.setAttribute("tabindex", "0");
group.setAttribute("role", "group");
group.setAttribute("aria-label", "Stamp. Drag it or use the arrow keys to move it.");
group.classList.add("stamp");

function pathEl(className, d) {
  const el = document.createElementNS(SVG_NS, "path");
  el.setAttribute("class", className);
  el.setAttribute("d", d);
  return el;
}
const scrim = pathEl("scrim", "");
const paper = pathEl("paper", svgPath(true));
const frame = document.createElementNS(SVG_NS, "rect");
frame.setAttribute("class", "picture-edge");
for (const [k, v] of Object.entries({ x: photoRect.x, y: photoRect.y, width: photoRect.w, height: photoRect.h })) frame.setAttribute(k, v);
const outline = pathEl("outline", svgPath(false));
const hit = pathEl("hit", svgPath(false));
group.append(scrim, paper, frame, outline, hit);
overlay.append(group);

function draw() {
  if (!state) return;
  const { w, h, scale, pos } = state;
  group.setAttribute("transform", `translate(${pos.x} ${pos.y}) scale(${scale})`);
  // Darken everything outside the stamp: the image-sized rectangle, in stamp units, with the stamp cut out.
  const ox = -pos.x / scale;
  const oy = -pos.y / scale;
  scrim.setAttribute("d", `M${ox} ${oy}h${w / scale}v${h / scale}h${-w / scale}Z${svgPath(false)}`);
}

function move(pos) {
  state.pos = clampPosition(pos, state.scale, state.w, state.h);
  draw();
}

// Dragging.
let drag = null;
hit.addEventListener("pointerdown", (e) => {
  if (!state || e.button > 0) return;
  const pxPerImagePx = overlay.getBoundingClientRect().width / state.w;
  drag = { x: e.clientX, y: e.clientY, start: { ...state.pos }, k: pxPerImagePx };
  hit.setPointerCapture(e.pointerId);
  group.classList.add("dragging");
  group.focus({ preventScroll: true });
  e.preventDefault();
});
hit.addEventListener("pointermove", (e) => {
  if (!drag) return;
  move({ x: drag.start.x + (e.clientX - drag.x) / drag.k, y: drag.start.y + (e.clientY - drag.y) / drag.k });
});
const endDrag = () => {
  drag = null;
  group.classList.remove("dragging");
};
hit.addEventListener("pointerup", endDrag);
hit.addEventListener("pointercancel", endDrag);

// Arrow keys: 1% of the shorter side per press, 5% with Shift.
group.addEventListener("keydown", (e) => {
  const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const d = dirs[e.key];
  if (!state || !d) return;
  const step = Math.min(state.w, state.h) * (e.shiftKey ? 0.05 : 0.01);
  move({ x: state.pos.x + d[0] * step, y: state.pos.y + d[1] * step });
  e.preventDefault();
});

// --- loading an image ------------------------------------------------------

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = !message;
}

function load(file) {
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    showError("That file isn't an image. Choose a JPEG, PNG, WebP or GIF.");
    return;
  }
  const url = URL.createObjectURL(file);
  const probe = new Image();
  probe.onload = () => {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = url;
    photo.src = url;
    const w = probe.naturalWidth;
    const h = probe.naturalHeight;
    const scale = stampScale(w, h);
    state = { w, h, scale, pos: { x: (w - W * scale) / 2, y: (h - H * scale) / 2 } };
    overlay.setAttribute("viewBox", `0 0 ${w} ${h}`);
    showError("");
    drop.hidden = true;
    editor.hidden = false;
    draw();
    group.focus({ preventScroll: true });
  };
  probe.onerror = () => {
    URL.revokeObjectURL(url);
    showError("That image couldn't be opened. Try a JPEG or PNG.");
  };
  probe.src = url;
}

$("choose").addEventListener("click", () => fileInput.click());
$("another").addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  load(fileInput.files[0]);
  fileInput.value = "";
});

// Drop anywhere on the page.
let depth = 0;
const dragHasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
addEventListener("dragenter", (e) => {
  if (!dragHasFiles(e)) return;
  depth++;
  document.body.classList.add("over");
  e.preventDefault();
});
addEventListener("dragover", (e) => {
  if (dragHasFiles(e)) e.preventDefault();
});
addEventListener("dragleave", () => {
  depth = Math.max(0, depth - 1);
  if (!depth) document.body.classList.remove("over");
});
addEventListener("drop", (e) => {
  if (!dragHasFiles(e)) return;
  e.preventDefault();
  depth = 0;
  document.body.classList.remove("over");
  load(e.dataTransfer.files[0]);
});

// --- making the stamp --------------------------------------------------------

function render() {
  const k = outputScale(state.scale);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(W * k);
  canvas.height = Math.round(H * k);
  const ctx = canvas.getContext("2d");
  ctx.scale(canvas.width / W, canvas.height / H);

  const clip = new Path2D();
  trace(clip);
  ctx.clip(clip);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, H);
  const src = photoSource(state.pos, state.scale);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(photo, src.x, src.y, src.w, src.h, photoRect.x, photoRect.y, photoRect.w, photoRect.h);
  ctx.strokeStyle = "rgba(0,0,0,0.15)";
  ctx.lineWidth = 0.5;
  ctx.strokeRect(photoRect.x, photoRect.y, photoRect.w, photoRect.h);
  return canvas;
}

$("download").addEventListener("click", () => {
  if (!state) return;
  render().toBlob((blob) => {
    if (!blob) {
      showError("The stamp couldn't be made. Try a smaller image.");
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName(new Date());
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }, "image/png");
});

import { rgbaToSmallPng } from "./png8.js";
import { H, W, clampPosition, fileName, outputSize, parseOutputScale, photoSource, stampScale, svgPath, trace } from "./stamp.js";

const $ = (id) => document.getElementById(id);
const drop = $("drop");
const editor = $("editor");
const photo = $("photo");
const overlay = $("overlay");
const errorBox = $("error");
const result = $("result");
const downloadButton = $("download");
const copyButton = $("copy");
const sizeSelect = $("size");

const SIZE_KEY = "stamp-shot-size";
try { sizeSelect.value = parseOutputScale(localStorage.getItem(SIZE_KEY)); } catch { /* storage unavailable: keep the default */ }
sizeSelect.addEventListener("change", () => {
  try { localStorage.setItem(SIZE_KEY, sizeSelect.value); } catch { /* not remembered, still used */ }
});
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
// Dark under light, so the outline shows on any picture.
const outlineDark = pathEl("outline-dark", svgPath());
const outlineLight = pathEl("outline-light", svgPath());
const hit = pathEl("hit", svgPath());
group.append(scrim, outlineDark, outlineLight, hit);
overlay.append(group);

function draw() {
  if (!state) return;
  const { w, h, scale, pos } = state;
  group.setAttribute("transform", `translate(${pos.x} ${pos.y}) scale(${scale})`);
  // Darken everything outside the stamp: the image-sized rectangle, in stamp units, with the stamp cut out.
  const ox = -pos.x / scale;
  const oy = -pos.y / scale;
  scrim.setAttribute("d", `M${ox} ${oy}h${w / scale}v${h / scale}h${-w / scale}Z${svgPath()}`);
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
    showNote("");
    result.textContent = "";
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

/** The first image in a paste, whether the browser lists it under files or items. */
function pastedImage(data) {
  const files = [...(data?.files ?? [])];
  const items = [...(data?.items ?? [])].filter((i) => i.kind === "file").map((i) => i.getAsFile());
  return [...files, ...items].find((f) => f?.type.startsWith("image/"));
}

// Paste an image anywhere on the page (Cmd/Ctrl+V), for example a screenshot copied to the clipboard.
addEventListener("paste", (e) => {
  if (e.defaultPrevented) return; // the paste box below already dealt with it
  const file = pastedImage(e.clipboardData);
  if (!file) return; // plain text pasted somewhere else: leave it alone
  e.preventDefault();
  load(file);
});

// The paste box is for touch screens, where there is no Cmd+V and the Paste image button depends on the browser asking
// for clipboard access: touch and hold in the box, then choose Paste from the menu that appears. It accepts only images.
const pasteBox = $("pastebox");
pasteBox.addEventListener("paste", (e) => {
  e.preventDefault();
  const file = pastedImage(e.clipboardData);
  if (file) {
    showError("");
    load(file);
  } else {
    showError("That wasn't an image. Copy an image or take a screenshot, then paste again.");
  }
});
pasteBox.addEventListener("beforeinput", (e) => e.preventDefault()); // no typing, cutting or dropping text into it

// The Paste image buttons read the clipboard directly, which is how to paste on a phone, where there is no Cmd+V.
// They're hidden where the browser can't do that.
const canReadClipboard = typeof navigator.clipboard?.read === "function";
const note = $("note");
const showNote = (message) => {
  note.textContent = message;
  note.hidden = !message;
};
for (const button of document.querySelectorAll(".paste")) {
  button.hidden = !canReadClipboard;
  button.addEventListener("click", async () => {
    showError("");
    // Some browsers wait for you to allow clipboard access, or to tap a small Paste bubble, before they answer.
    showNote("Reading the clipboard… If your browser asks, allow it or tap Paste.");
    try {
      const found = [];
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (type) {
          load(new File([await item.getType(type)], "pasted", { type }));
          showNote("");
          return;
        }
        found.push(...item.types);
      }
      showNote("");
      showError(found.length
        ? `There's no image on the clipboard, only ${found.join(", ")}. Copy an image or take a screenshot, then try again.`
        : "The clipboard is empty. Copy an image or take a screenshot, then try again.");
    } catch (err) {
      showNote("");
      showError(`The clipboard couldn't be read (${err?.name ?? "error"}). Allow access when asked, or press Cmd/Ctrl+V instead.`);
    }
  });
}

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

/**
 * Shrinks a part of the image toward `width` x `height` by halving, which keeps detail better than
 * one big jump in every browser. Returns what to draw and where it is.
 */
function scaleDown(image, src, width) {
  let cur = { image, ...src };
  while (cur.w > 2 * width) {
    const step = document.createElement("canvas");
    step.width = Math.max(width, Math.ceil(cur.w / 2));
    step.height = Math.max(1, Math.round((step.width * cur.h) / cur.w));
    const sctx = step.getContext("2d");
    sctx.imageSmoothingQuality = "high";
    sctx.drawImage(cur.image, cur.x, cur.y, cur.w, cur.h, 0, 0, step.width, step.height);
    cur = { image: step, x: 0, y: 0, w: step.width, h: step.height };
  }
  return cur;
}

/** The stamp at the chosen fixed output size. */
function render() {
  const scale = parseOutputScale(sizeSelect.value);
  const { width, height } = outputSize(scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);

  const picture = scaleDown(photo, photoSource(state.pos, state.scale), width);
  // The picture fills the whole stamp; the perforations cut into it and are transparent.
  const clip = new Path2D();
  trace(clip);
  ctx.clip(clip);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(picture.image, picture.x, picture.y, picture.w, picture.h, 0, 0, W, H);
  return canvas;
}

const toBlob = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, "image/png"));

/** The smallest PNG of the stamp: a palette PNG when that works, and the browser's own PNG if it is ever smaller or fails. */
async function encode(canvas) {
  const plain = toBlob(canvas);
  try {
    const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
    const small = await rgbaToSmallPng(data, canvas.width, canvas.height);
    const fallback = await plain;
    return fallback && fallback.size < small.size ? fallback : small;
  } catch {
    return plain;
  }
}

/** The stamp as a PNG, and the size it was made at, as the result line reports it. */
async function makeStamp() {
  const canvas = render();
  const blob = await encode(canvas);
  if (!blob) throw new Error("no image");
  return { blob, text: `${Math.round(blob.size / 1000)} KB, ${canvas.width} × ${canvas.height} pixels.` };
}

/** Runs one of the two ways of getting the stamp out, keeping both buttons off while it works. */
async function deliver(working, run, failure) {
  if (!state) return;
  downloadButton.disabled = copyButton.disabled = true;
  result.textContent = working;
  try {
    result.textContent = await run();
  } catch {
    result.textContent = "";
    showError(failure);
  } finally {
    downloadButton.disabled = copyButton.disabled = false;
  }
}

downloadButton.addEventListener("click", () =>
  deliver("Making stamp…", async () => {
    const { blob, text } = await makeStamp();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName(new Date());
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return `Downloaded ${text}`;
  }, "The stamp couldn't be made. Try a smaller image."));

// Copy stamp puts the PNG on the clipboard, transparent perforations included. The clipboard item is given the
// still-pending PNG rather than the finished one, because Safari only allows the write inside the click itself.
copyButton.hidden = !(typeof ClipboardItem === "function" && typeof navigator.clipboard?.write === "function");
copyButton.addEventListener("click", () =>
  deliver("Making stamp…", async () => {
    const made = makeStamp();
    await navigator.clipboard.write([new ClipboardItem({ "image/png": made.then(({ blob }) => blob) })]);
    return `Copied ${(await made).text}`;
  }, "The stamp couldn't be copied. Download it instead."));


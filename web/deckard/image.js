// Getting a picture into an image item: read a file or a pasted picture, and shrink it until it fits the limit. Browser only (canvas and
// image decoding); the limit and the stored shape live in logic.js. Nothing is uploaded, and nothing is stored here.
import { MAX_IMAGE_BYTES } from "./logic.js";

/** @param {Blob} blob @returns {Promise<string>} */
const readUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

/** Decode a picture (the browser applies the photo's rotation). @param {Blob} blob @returns {Promise<HTMLImageElement>} */
async function decode(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** @param {HTMLCanvasElement} canvas @param {number} q @returns {Promise<Blob | null>} */
const jpeg = (canvas, q) => new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", q));

/**
 * A picture as a data URL of at most `max` bytes, with its size, or null when it cannot be made small enough or is not a picture. A picture
 * that already fits (PNG, JPEG, GIF or WebP) is kept exactly as it is; anything bigger is redrawn smaller as a JPEG (on white, so
 * transparency does not turn black), trying a lower quality and then smaller sizes until it fits.
 * @param {Blob} blob @param {number} [max] @returns {Promise<{ data: string, w: number, h: number } | null>}
 */
export async function fitImage(blob, max = MAX_IMAGE_BYTES) {
  if (!blob.type.startsWith("image/")) return null;
  let img;
  try { img = await decode(blob); } catch { return null; }
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) return null;
  if (blob.size <= max && /^image\/(png|jpeg|gif|webp)$/.test(blob.type)) return { data: await readUrl(blob), w, h };
  let scale = Math.min(1, 1280 / Math.max(w, h));
  for (let step = 0; step < 8; step++, scale *= 0.75) {
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(img, 0, 0, cw, ch);
    for (const q of [0.85, 0.7, 0.55, 0.4]) {
      const out = await jpeg(canvas, q);
      if (out && out.type === "image/jpeg" && out.size <= max) return { data: await readUrl(out), w: cw, h: ch };
    }
  }
  return null;
}

/** The first picture on the clipboard (from a paste event's data), or null. @param {DataTransfer | null} dt @returns {File | null} */
export const pastedImage = (dt) => [...(dt?.files ?? [])].find((f) => f.type.startsWith("image/")) ?? null;

/** Read a picture from the clipboard when a button is tapped (browsers ask first), or null when there is none. @returns {Promise<Blob | null>} */
export async function clipboardImage() {
  const items = await navigator.clipboard.read();
  for (const item of items) {
    const type = item.types.find((t) => t.startsWith("image/"));
    if (type) return item.getType(type);
  }
  return null;
}

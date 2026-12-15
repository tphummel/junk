// Getting a picture into an image item: read a file or a pasted picture, and turn it away if it is too big. Browser only (image decoding);
// the limit and the stored shape live in logic.js. Nothing is uploaded, changed or stored here.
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

/**
 * A picture as a data URL with its size, or a reason it was refused. Nothing is changed or shrunk: a PNG, JPEG, GIF or WebP of at most `max`
 * bytes is stored exactly as it is, and anything else is turned away.
 * @param {Blob} blob @param {number} [max] @returns {Promise<{ data: string, w: number, h: number } | { error: string }>}
 */
export async function readImage(blob, max = MAX_IMAGE_BYTES) {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(blob.type)) return { error: "That is not a PNG, JPEG, GIF or WebP picture." };
  if (blob.size > max) return { error: `That picture is ${Math.round(blob.size / 1024)} KB; the limit is ${Math.round(max / 1024)} KB.` };
  let img;
  try { img = await decode(blob); } catch { return { error: "That picture could not be read." }; }
  if (!img.naturalWidth || !img.naturalHeight) return { error: "That picture could not be read." };
  return { data: await readUrl(blob), w: img.naturalWidth, h: img.naturalHeight };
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

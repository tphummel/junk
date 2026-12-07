// The card as a file you can keep or share: a standalone HTML page, an SVG, and (made from the SVG by the app) a PNG. All three are the Card
// tab's own layout from views.js, so they cannot drift from what is on screen. Pure: the page's style sheet comes in as text, and nothing
// here touches the DOM, storage or the network. The card is built as XHTML, so the same markup serves the HTML page and the SVG.
import { renderView } from "./views.js";

/** Escape text for markup. @param {any} v */
export const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** An element builder like the app's, giving markup text instead of elements. @param {string} tag @param {Record<string, any>} [props] @param {any[]} kids */
export function htmlH(tag, props = {}, ...kids) {
  const attrs = Object.entries(props).filter(([, v]) => v != null && v !== false && typeof v !== "function").map(([k, v]) => ` ${k}="${v === true ? k : esc(v)}"`).join("");
  const body = kids.flat(Infinity).filter((k) => k != null && k !== false).map((k) => (k && k.markup !== undefined ? k.markup : esc(k))).join("");
  return { markup: `<${tag}${attrs}>${body}</${tag}>` };
}

/** The card's markup. @param {import("./logic.js").Day} day */
export const cardMarkup = (day) => {
  const out = renderView("card", day, htmlH);
  return out.markup;
};

/** The page's own look, so a file looks like the screen in light and dark. Applied to the wrapper, as an SVG has no body. */
const WRAP = "background:var(--bg);color:var(--text);font:1rem/1.5 system-ui,sans-serif;padding:16px;-webkit-text-size-adjust:100%;text-size-adjust:100%;";

/** A standalone page with the card on it. @param {import("./logic.js").Day} day @param {string} css the page's style sheet text */
export const cardHtml = (day, css) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(`Deckard card ${day.id}`)}</title>
<style>
${css.replace(/<\/style/gi, "<\\/style")}
</style>
</head>
<body>
<main>
${cardMarkup(day)}
</main>
</body>
</html>
`;

/** The card as an SVG of a given size (the app measures the height), the page's look inside it, light or dark as the viewer's system is. @param {import("./logic.js").Day} day @param {string} css @param {number} width @param {number} height */
export const cardSvg = (day, css, width, height) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<foreignObject width="${width}" height="${height}">
<div xmlns="http://www.w3.org/1999/xhtml" style="${WRAP}width:${width}px;height:${height}px;overflow:hidden">
<style><![CDATA[
${css.replace(/\]\]>/g, "]] >")}
]]></style>
${cardMarkup(day)}
</div>
</foreignObject>
</svg>
`;

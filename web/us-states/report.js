// The map drawing and the files made from it: a stand-alone SVG and an HTML report (also used for the PDF).
import { STATES, MAP_WIDTH, MAP_HEIGHT } from "./states.js";
import { statusOf, whenText, counts, dayOf } from "./model.js";

/** Colors for a printed or saved copy, always on white. */
export const PRINT_COLORS = {
  visited: "#1D8836", airport: "#BFE3C7", never: "#D9DDDA", unasked: "#FFFFFF", line: "#FFFFFF", outline: "#8A928C", text: "#111111", muted: "#555B57",
};

/** @param {string} s */
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** The `fill` for a state. `hatch` is the id of the striped pattern for airport-only states. @param {string} status @param {Record<string,string>} c @param {string} hatch */
export function fillFor(status, c, hatch) {
  return status === "airport" ? `url(#${hatch})` : c[status];
}

/** Pattern definition for airport-only states: stripes of the visited color on the lighter one. @param {string} id @param {{ visited: string, airport: string }} c */
export function hatchPattern(id, c) {
  return `<pattern id="${id}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" style="fill:${c.airport}"/><rect width="4" height="8" style="fill:${c.visited}"/></pattern>`;
}

/**
 * The map as SVG markup.
 * @param {Record<string, any>} byState @param {Record<string,string>} c colors by status plus `line` @param {{ id?: string, interactive?: boolean, title?: string }} [o]
 */
export function mapSvg(byState, c, { id = "map", interactive = false, title = "Map of the United States" } = {}) {
  const hatch = `${id}-hatch`;
  const paths = STATES.map((s) => {
    const st = statusOf(byState[s.code]);
    const stroke = st === "unasked" ? c.outline : c.line;
    const attrs = interactive
      ? ` data-code="${s.code}" tabindex="0" role="button" aria-label="${esc(s.name)}, ${LABEL[st]}"`
      : "";
    return `<path${attrs} d="${s.d}" style="fill:${fillFor(st, c, hatch)};stroke:${stroke};stroke-width:${st === "unasked" ? 0.8 : 1.2}" stroke-linejoin="round"><title>${esc(s.name)}</title></path>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${MAP_WIDTH} ${MAP_HEIGHT}" role="img" aria-label="${esc(title)}"><defs>${hatchPattern(hatch, c)}</defs>${paths}</svg>`;
}

export const LABEL = { visited: "visited", airport: "airport only", never: "not visited", unasked: "not asked yet" };

/** Legend swatches as inline SVG markup so an export carries them. @param {Record<string,string>} c */
export function legend(c) {
  const items = [["visited", "Visited"], ["airport", "Airport only"], ["never", "Not visited"], ["unasked", "Not asked yet"]];
  return items
    .map(([k, t]) => {
      const fill = k === "airport" ? "url(#legend-hatch)" : c[k];
      return `<span class="key"><svg width="18" height="14" aria-hidden="true">${k === "airport" ? `<defs>${hatchPattern("legend-hatch", c)}</defs>` : ""}<rect x=".5" y=".5" width="17" height="13" rx="2" style="fill:${fill};stroke:${c.outline}"/></svg>${t}</span>`;
    })
    .join("");
}

/** The map alone, as a file. @param {Record<string, any>} byState */
export function svgFile(byState) {
  const c = PRINT_COLORS;
  const svg = mapSvg(byState, c, { id: "export" }).replace(
    "<defs>",
    `<rect width="${MAP_WIDTH}" height="${MAP_HEIGHT}" style="fill:#FFFFFF"/><defs>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n${svg}\n`;
}

/** A readable summary of one state for the report. @param {any} r */
function stateLine(r) {
  const when = whenText(r);
  return [r.airportOnly ? "airport only" : "", when].filter(Boolean).join(", ");
}

/** @param {number} at @param {number} offset */
export function longDate(at, offset) {
  return new Date(dayOf(at, offset) + "T00:00:00Z").toLocaleDateString(undefined, { dateStyle: "long", timeZone: "UTC" });
}

/** A whole HTML page with the map, totals and every state with its notes, ready to save or print. @param {Record<string, any>} byState @param {number} now */
export function reportHtml(byState, now) {
  const c = PRINT_COLORS;
  const codes = STATES.map((s) => s.code);
  const n = counts(codes, byState);
  const seen = n.visited + n.airport;
  const rows = STATES.map((s) => {
    const r = byState[s.code];
    const st = statusOf(r);
    const notes = r && r.notes.length
      ? `<ul class="notes">${r.notes.map((x) => `<li><time>${esc(longDate(x.at, x.offset))}</time> ${esc(x.text)}</li>`).join("")}</ul>`
      : "";
    return `<tr class="${st}"><th scope="row">${esc(s.name)}</th><td>${LABEL[st][0].toUpperCase() + LABEL[st].slice(1)}${r && r.answer === "been" && stateLine(r) ? `: ${esc(stateLine(r))}` : ""}${notes}</td></tr>`;
  }).join("");
  const date = new Date(now).toLocaleDateString(undefined, { dateStyle: "long" });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>US states report</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;color:${c.text};background:#fff;max-width:56rem;margin:2rem auto;padding:0 1rem}
h1{margin:0;color:${c.visited}}p.sub{margin:.25rem 0 1.5rem;color:${c.muted}}
body>svg{display:block;width:100%;height:auto}
.legend{display:flex;flex-wrap:wrap;gap:.25rem 1.25rem;margin:.75rem 0 1.5rem;font-size:.9rem}
.key{display:inline-flex;align-items:center;gap:.4rem}
table{border-collapse:collapse;width:100%}th,td{text-align:left;vertical-align:top;padding:.35rem .5rem;border-top:1px solid #ddd}
th{width:11rem;font-weight:600}.never td,.unasked td{color:${c.muted}}
.notes{margin:.25rem 0 0;padding-left:1.1rem;color:${c.text}}time{font-weight:600;margin-right:.35rem}
tr{break-inside:avoid}
</style></head><body>
<h1>US states report</h1>
<p class="sub">${seen} of 50 states visited${n.airport ? `, ${n.airport} of them airport only` : ""}. ${n.never} not visited, ${n.unasked} not asked yet. Made ${esc(date)}.</p>
${mapSvg(byState, c, { id: "report" })}
<div class="legend">${legend(c)}</div>
<table><tbody>${rows}</tbody></table>
</body></html>
`;
}

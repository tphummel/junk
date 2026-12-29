import { PRESETS, normalizeRules, shortRules, describeRules } from "../engine/rules.js";
import { HARD_TOTALS, PAIR_CARDS, SOFT_TOTALS, buildStrategy, playerEdge } from "../engine/strategy.js";
import { UPCARDS } from "../engine/ev.js";

const STORE_KEY = "blackjack:rules"; // the same table the strategy charts remember
let faces = { front: "", back: "" };
const LAYOUT_KEY = "blackjack:cardLayout";
const SHIFT_KEY = "blackjack:cardBackShift";
const layoutSelect = document.getElementById("layout");
const form = document.getElementById("rules");
const presetSelect = document.getElementById("preset");

const upLabel = (u) => (u === 11 ? "A" : String(u));
const cardLabel = (c) => (c === 11 ? "A" : String(c));
const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode: fine */ } };

let rules = normalizeRules((() => { try { return JSON.parse(read(STORE_KEY) || "null") || {}; } catch { return {}; } })());

presetSelect.innerHTML = '<option value="">Custom</option>' + PRESETS.map((p) => `<option value="${p.id}">${p.label}</option>`).join("");
const same = (a, b) => JSON.stringify(normalizeRules(a)) === JSON.stringify(normalizeRules(b));

function writeForm() {
  form.decks.value = String(rules.decks);
  form.h17.value = rules.h17 ? "1" : "0";
  form.blackjackPays.value = String(rules.blackjackPays);
  form.surrender.value = rules.surrender;
  form.das.checked = rules.das;
  form.resplitAces.checked = rules.resplitAces;
  presetSelect.value = PRESETS.find((p) => same(p.rules, rules))?.id ?? "";
}
function readForm() {
  return normalizeRules({
    decks: Number(form.decks.value), h17: form.h17.value === "1", blackjackPays: Number(form.blackjackPays.value),
    surrender: form.surrender.value, das: form.das.checked, resplitAces: form.resplitAces.checked,
  });
}

/** Merge neighbouring rows with identical answers so the table is as short as it can be. */
function groups(keys, table, label, merge = true) {
  const out = [];
  for (const k of keys) {
    const sig = UPCARDS.map((u) => table[k][u].code).join();
    const last = out[out.length - 1];
    if (merge && last && last.sig === sig) last.keys.push(k); else out.push({ sig, keys: [k] });
  }
  return out.map((g) => ({ ...g, label: label(g.keys[0], g.keys[g.keys.length - 1]) }));
}

function tableHtml(title, keys, table, label, merge = true) {
  const head = UPCARDS.map((u) => `<th scope="col">${upLabel(u)}</th>`).join("");
  const rows = groups(keys, table, label, merge).map((g) => {
    const cells = UPCARDS.map((u) => {
      const code = table[g.keys[0]][u].code;
      const tail = code.slice(1);
      return `<td class="${code}">${code[0]}${tail ? `<small>${tail}</small>` : ""}</td>`;
    }).join("");
    return `<tr><th scope="row">${g.label}</th>${cells}</tr>`;
  }).join("");
  return `<table class="chart"><caption>${title}</caption><thead><tr><th scope="col">You \\ Dealer</th>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}

const legendHtml = `<ul class="legend">
  <li><b class="k S">S</b> stand</li><li><b class="k H">H</b> hit</li>
  <li><b class="k D">D</b> double, else hit</li><li><b class="k Ds">Ds</b> double, else stand</li>
  <li><b class="k P">P</b> split</li><li><b class="k Rh">R</b> surrender (else hit, stand or split as the letter after it)</li>
</ul>`;

const field = (label, cls = "") => `<div class="f ${cls}"><span>${label}</span></div>`;

function render() {
  const strategy = buildStrategy(rules);
  const edge = -playerEdge(strategy) * 100;
  const hardLabel = (a, b) => (a === b ? (b === 17 ? "17+" : String(a)) : `${a}–${b === 17 ? "17+" : b}`);
  const softLabel = (a, b) => (a === b ? `A,${a - 11}` : `A,${a - 11}–A,${b - 11}`);
  const pairLabel = (a) => `${cardLabel(a)},${cardLabel(a)}`;
  const rulesText = shortRules(rules);

  document.getElementById("rules-line").textContent = describeRules(rules);
  document.getElementById("edge").textContent = `House edge with perfect basic strategy: ${edge.toFixed(2)}%.`;

  faces.front =
    `<header class="ch"><b>Basic strategy</b><span>${rulesText}</span></header>` +
    `<div class="two">${tableHtml("Hard totals", HARD_TOTALS, strategy.hard, hardLabel)}${tableHtml("Soft totals", SOFT_TOTALS, strategy.soft, softLabel)}</div>` +
    `<div class="two">${tableHtml("Pairs", PAIR_CARDS, strategy.pairs, pairLabel, false)}<div>${legendHtml}` +
    `<p class="foot">Three or more cards: no double, split or surrender. D hits, Ds stands. Never take insurance.</p></div></div>`;

  faces.back =
    `<header class="ch"><b>Session log</b><span>${rulesText}</span></header>
    <div class="fields">
      ${field("Date", "w3")}${field("Start", "w3")}${field("End", "w3")}
      ${field("Location", "w9")}
      ${field("Money in", "w3")}${field("Money out", "w3")}${field("Hands", "w3")}
    </div>
    <div class="tally"><span>Tally and notes. &nbsp; <i>/</i> win &nbsp; <i>\\</i> loss &nbsp; <i>–</i> push &nbsp; <i>★</i> blackjack. Circle a mark if you broke from the chart.</span>${'<div class="ln"></div>'.repeat(9)}</div>`;
  compose();
}

const card = (face, label) => `<article class="card" aria-label="${label}">${faces[face]}</article>`;

/**
 * Two-sided: page 1 is four fronts, page 2 is four backs, and the backs can be nudged to match a printer that lands them
 * off the fronts. One-sided: each row is a front beside its back, to cut out and fold on the line between them.
 */
function compose() {
  const fold = layoutSelect.value === "fold";
  const four = (face, label, cls = "") => `<section class="pg grid4 ${cls}" aria-label="${label}">${card(face, label).repeat(4)}</section>`;
  document.getElementById("sheet").innerHTML = fold
    ? `<section class="pg grid4 fold" aria-label="Sheet to cut and fold">${(card("front", "Front") + card("back", "Back")).repeat(2)}</section>`
    : four("front", "Page 1, fronts") + four("back", "Page 2, backs", "back");
  document.getElementById("howto").textContent = fold
    ? "Print one side of a letter sheet on card stock at scale 100% with background graphics on. Cut along the outer dashed outline of each row, then fold on the line between the front and the back, or glue the two halves together."
    : "Print in black and white, two-sided, on letter card stock, flipping on the long edge. Page 1 is four fronts and page 2 is four backs. In the print dialog choose scale 100% (not fit to page) and turn background graphics on. Cut out each card along its dashed outline, using the front as the guide.";
  document.getElementById("shiftBox").hidden = fold;
}

/** Move the back page by the amounts typed, in inches (right and down are positive). */
function applyShift() {
  const num = (id) => { const v = Number(document.getElementById(id).value); return Number.isFinite(v) ? Math.max(-1.5, Math.min(1.5, v)) : 0; };
  const x = num("bx"); const y = num("by");
  document.documentElement.style.setProperty("--bx", `${x}in`);
  document.documentElement.style.setProperty("--by", `${y}in`);
  write(SHIFT_KEY, JSON.stringify({ x, y }));
}

form.addEventListener("change", (e) => {
  if (e.target === presetSelect) {
    const preset = PRESETS.find((p) => p.id === presetSelect.value);
    if (preset) rules = normalizeRules(preset.rules);
  } else rules = readForm();
  write(STORE_KEY, JSON.stringify(rules));
  writeForm();
  render();
});
form.addEventListener("submit", (e) => e.preventDefault());
layoutSelect.addEventListener("change", () => { write(LAYOUT_KEY, layoutSelect.value); compose(); });
for (const id of ["bx", "by"]) document.getElementById(id).addEventListener("input", applyShift);
document.getElementById("print").addEventListener("click", () => window.print());

layoutSelect.value = read(LAYOUT_KEY) === "fold" ? "fold" : "duplex";
try {
  const s = JSON.parse(read(SHIFT_KEY) || "null");
  if (s) { document.getElementById("bx").value = s.x ?? 0; document.getElementById("by").value = s.y ?? 0; }
} catch { /* no saved shift */ }
applyShift();
writeForm();
render();

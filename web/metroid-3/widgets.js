// Metroid 3: HTML-string widgets shared by the app, the print sheet and the exported journal page.
//
// Every function returns a string of markup styled by style.css. All text from a game goes
// through esc().

import {
  CATEGORIES,
  FIXED_ITEMS,
  TOTALS,
  classify,
  fmtAgo,
  fmtClock,
  fmtDate,
  fmtDuration,
  fmtIgt,
  fmtPlay,
  fmtSpan,
  journalDays,
} from "./engine.js";

/** @param {unknown} s */
export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** An ISO timestamp, or "" for a value that is not a real time (toISOString would throw). @param {number} ts */
const isoOrEmpty = (ts) => {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
};

/** @param {number} n @param {number} total */
const pct = (n, total) => (total ? Math.min(100, Math.round((n / total) * 100)) : 0);

/** One line describing where a step happened. @param {import("./engine.js").Step} s */
export function where(s) {
  const bits = [];
  if (s.area) bits.push(s.seq != null ? `${s.area} #${s.seq}` : s.area);
  if (s.room) bits.push(s.room);
  return bits.join(" · ");
}

/** Short tooltip for a step. @param {import("./engine.js").Step} s */
export function stepTitle(s) {
  const w = where(s);
  return `#${s.step} ${s.checkpoint}${w ? " — " + w : ""}`;
}

/** The 100-segment progress bar. @param {import("./engine.js").State} state */
export function progressBarHtml(state) {
  const n = Math.min(100, state.percent);
  const segs = Array.from({ length: 100 }, (_, i) => `<i${i < n ? ' class="on"' : ""}></i>`).join("");
  return `<div class="m3-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${n}" aria-label="Item collection">
    <div class="m3-segs">${segs}</div>
    <div class="m3-progress-label">${state.percent}%</div>
  </div>`;
}

/**
 * The colour-coded item grid: one compact band like the spreadsheet's, cells touching, every
 * section on a shared five-row baseline (ammo and items sit low, tanks, suits and beams high).
 * @param {import("./engine.js").State} state
 */
export function gridHtml(state) {
  /** Hover text for a collected cell: name, place, when. @param {import("./engine.js").Step} s */
  const tip = (s) =>
    [s.checkpoint.replace(/^Item:\s*/, ""), where(s), `Step ${s.step} · ${fmtDate(/** @type {number} */ (s.ts))} ${fmtClock(/** @type {number} */ (s.ts))}`]
      .filter(Boolean)
      .join("\n");
  /** @param {string} cls @param {string} text @param {string} [inner] */
  const cell = (cls, text, inner = "") =>
    `<i class="m3-cell ${cls}" tabindex="0" role="img" aria-label="${esc(text.replace(/\n/g, ", "))}" data-tip="${esc(text)}">${inner}</i>`;
  /** @param {string} cat @param {number} total @param {number} rows @param {string} label */
  const counted = (cat, total, rows, label) => {
    const done = state.byCat[cat];
    const cells = Array.from({ length: total }, (_, i) =>
      done[i] ? cell("on", tip(done[i])) : cell("", `${label} ${i + 1} of ${total}\nnot yet`),
    ).join("");
    return `<div class="m3-cells c-${cat}" style="--rows:${rows}">${cells}</div>`;
  };
  /** @param {"beam" | "suit" | "item"} cat @param {number} rows @param {boolean} [turned] rows run left to right */
  const fixed = (cat, rows, turned = false) => {
    const list = FIXED_ITEMS[cat];
    const known = new Set(list.map((i) => i.key));
    const extras = Object.entries(state.fixed).filter(([k, s]) => !known.has(k) && s && classify(s.checkpoint).cat === cat);
    const cells = [
      ...list.map((it) => {
        const s = state.fixed[it.key];
        return s ? cell("on fx", tip(s), it.abbr) : cell("fx", `${it.name}\nnot yet`, it.abbr);
      }),
      ...extras.map(([, s]) => cell("on fx", tip(/** @type {any} */ (s)), "+")),
    ].join("");
    const cols = Math.ceil((list.length + extras.length) / rows);
    return `<div class="m3-cells c-${cat}${turned ? " turned" : ""}" style="--rows:${rows};--cols:${cols}">${cells}</div>`;
  };
  /** One block of cells with its own title underneath (none for an untitled block). @param {string} cells @param {string} [label] */
  const group = (cells, label) => `<div class="m3-grp">${cells}${label ? `<h4>${label}</h4>` : ""}</div>`;
  /** @param {string[]} groups */
  const section = (...groups) => `<section class="m3-sec">${groups.join("")}</section>`;

  return `<div class="m3-grid" role="group" aria-label="Item grid, ${state.percent} of 100 collected">
    ${section(group(counted("missile", TOTALS.missile, 6, "Missile"), "Missile"))}
    ${section(group(counted("super", TOTALS.super, 2, "Super Missile"), "Super Missile"), group(counted("pb", TOTALS.pb, 2, "Power Bomb"), "Power Bomb"))}
    ${section(group(counted("etank", TOTALS.etank, 3, "Energy Tank"), "Tank"), group(counted("rtank", TOTALS.rtank, 1, "Reserve Tank"), "Reserve"))}
    ${section(group(fixed("suit", 1, true), "Suits"), group(fixed("beam", 2, true), "Beams"), group(fixed("item", 2), "Items"))}
  </div>`;
}

/** Category count bars (the "overall progress" tracker). @param {import("./engine.js").State} state */
export function categoryBarsHtml(state) {
  const rows = [
    ["missile", "Missiles", state.counts.missile, TOTALS.missile],
    ["super", "Super Missiles", state.counts.super, TOTALS.super],
    ["pb", "Power Bombs", state.counts.pb, TOTALS.pb],
    ["etank", "Energy Tanks", state.counts.etank, TOTALS.etank],
    ["rtank", "Reserve Tanks", state.counts.rtank, TOTALS.rtank],
    ["beam", "Beams", state.counts.beam, TOTALS.beam],
    ["suit", "Suits", state.counts.suit, TOTALS.suit],
    ["item", "Items", state.counts.item, TOTALS.item],
    ["boss", "Bosses", state.counts.boss, TOTALS.boss],
  ];
  return `<ul class="m3-bars">${rows
    .map(
      ([cat, label, n, total]) =>
        `<li class="c-${cat}"><span>${label}</span><div class="m3-bar" role="img" aria-label="${label} ${n} of ${total}"><i style="width:${pct(+n, +total)}%"></i></div><b>${n}<small>/${total}</small></b></li>`,
    )
    .join("")}</ul>`;
}

/** Item% by area. @param {import("./engine.js").State} state */
export function areasHtml(state) {
  return `<ul class="m3-bars m3-areas">${state.areas
    .map(
      (a) =>
        `<li><span>${esc(a.area)}</span><div class="m3-bar" role="img" aria-label="${esc(a.area)} ${a.count} of ${a.total}"><i style="width:${pct(a.count, a.total)}%"></i></div><b>${a.count}<small>/${a.total}</small></b></li>`,
    )
    .join("")}</ul>`;
}

/** Boss checklist. @param {import("./engine.js").State} state */
export function bossesHtml(state) {
  return `<ul class="m3-bosses">${state.bosses
    .map(
      (b) =>
        `<li class="${b.done ? "on" : ""}" title="${b.step ? esc(stepTitle(b.step)) : ""}"><span aria-hidden="true">${b.done ? "✔" : "○"}</span>${esc(b.name)}</li>`,
    )
    .join("")}</ul>`;
}

/** Headline numbers. @param {import("./engine.js").Game} game @param {import("./engine.js").State} state */
export function statsHtml(game, state) {
  const days = new Set(journalDays(game).filter((d) => d.pickups || d.bosses).map((d) => d.day)).size;
  const cells = [
    ["Item %", `${state.percent}%`],
    ["Steps", `${state.stepsDone}/${state.steps}`],
    ["Play time", fmtPlay(state)],
    ["Sessions", state.sessions.length ? String(state.sessions.length) : "—"],
    ["Clock span", fmtSpan(state)],
    ["Game time", fmtIgt(state.igt)],
    ["Play days", String(days || "—")],
    ["Started", state.first != null ? fmtDate(state.first) : "—"],
    ["Finished", state.complete && state.last != null ? fmtDate(state.last) : "—"],
  ];
  return `<dl class="m3-stats">${cells.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>`;
}

/** Items collected per day, as small columns. @param {Array<{ day: string, pickups: number }>} days */
export function paceHtml(days) {
  const max = Math.max(1, ...days.map((d) => d.pickups));
  if (!days.length) return `<p class="m3-muted">No sessions yet.</p>`;
  return `<ol class="m3-pace">${days
    .map(
      (d) =>
        `<li title="${esc(d.day)}: ${d.pickups} pickups"><i style="height:${Math.round((d.pickups / max) * 100)}%"></i><b>${d.pickups}</b><span>${esc(d.day.slice(5))}</span></li>`,
    )
    .join("")}</ol>`;
}

/**
 * The "journal history" view: latest steps with relative time and the gap since the one before.
 * @param {Array<{ step: import("./engine.js").Step, gapMs: number | null, fresh?: boolean }>} items
 * @param {number} now
 */
export function historyHtml(items, now) {
  if (!items.length) return `<p class="m3-muted">Nothing logged yet. Complete the first step to start the journal.</p>`;
  return `<ol class="m3-history">${items
    .map(({ step: s, gapMs, fresh }) => {
      const { cat } = classify(s.checkpoint);
      return `<li class="c-${cat}"><span class="m3-n">${s.step}</span>
        <div><b>${esc(s.checkpoint)}</b>${where(s) ? `<small>${esc(where(s))}</small>` : ""}</div>
        <time datetime="${isoOrEmpty(/** @type {number} */ (s.ts))}">${esc(fmtAgo(/** @type {number} */ (s.ts), now))}${gapMs != null ? `<small>+${esc(fmtDuration(gapMs))}</small>` : fresh ? `<small>new session</small>` : ""}</time></li>`;
    })
    .join("")}</ol>`;
}

/**
 * The day-by-day journal timeline. With `edit`, rows carry data-action buttons for the app.
 * @param {import("./engine.js").Game} game
 * @param {{ notes?: boolean, edit?: boolean }} [opts]
 */
export function timelineHtml(game, opts = {}) {
  const { notes = true, edit = false } = opts;
  const days = journalDays(game);
  if (!days.length) return `<p class="m3-muted">The journal is empty.</p>`;
  return days
    .map((d) => {
      const rows = d.items
        .map((it) => {
          if (it.kind === "event") {
            const e = it.event;
            return `<li class="m3-session-row" data-event="${esc(e.id)}"><time>${esc(fmtClock(e.ts))}</time>
              <span class="m3-chip" aria-hidden="true">${e.kind === "start" ? "▶" : "■"}</span>
              <div><b>${e.kind === "start" ? "Session started" : "Session stopped"}</b>
              ${edit ? `<div class="m3-row-actions"><button type="button" data-action="edit-event" data-id="${esc(e.id)}">Edit</button></div>` : ""}</div></li>`;
          }
          if (it.kind === "entry") {
            const e = it.entry;
            return `<li class="m3-note-card" data-entry="${esc(e.id)}">
              <time>${esc(fmtClock(e.ts))}</time>
              <div>${e.title ? `<h4>${esc(e.title)}</h4>` : ""}<p>${esc(e.body)}</p>
              ${edit ? `<div class="m3-row-actions"><button type="button" data-action="edit-entry" data-id="${esc(e.id)}">Edit</button></div>` : ""}</div></li>`;
          }
          const s = it.step;
          const { cat } = classify(s.checkpoint);
          const note = notes ? s.note : null;
          const w = where(s);
          return `<li class="m3-ev c-${cat}" data-step="${esc(s.id)}">
            <time>${esc(fmtClock(/** @type {number} */ (s.ts)))}</time>
            <span class="m3-chip" aria-hidden="true">${esc(CATEGORIES[cat].short)}</span>
            <div><b>${esc(s.checkpoint)}</b>${w ? `<small>${esc(w)}</small>` : ""}${s.igt != null ? `<small>IGT ${esc(fmtIgt(s.igt))}</small>` : ""}
              ${note ? `<em>${esc(note)}</em>` : ""}${s.log ? `<p>${esc(s.log)}</p>` : ""}${edit && s.feedback ? `<p class="m3-fb">⚑ ${esc(s.feedback)}</p>` : ""}
              ${edit ? `<div class="m3-row-actions"><button type="button" data-action="edit-step" data-id="${esc(s.id)}">Edit</button></div>` : ""}</div></li>`;
        })
        .join("");
      const span = d.end > d.start ? `${fmtClock(d.start)} – ${fmtClock(d.end)}` : fmtClock(d.start);
      const bits = [`${d.pickups} pickup${d.pickups === 1 ? "" : "s"}`];
      if (d.playMs) bits.unshift(`${fmtDuration(d.playMs)} played`);
      if (d.bosses) bits.push(`${d.bosses} boss${d.bosses === 1 ? "" : "es"}`);
      return `<section class="m3-day"><h3>${esc(fmtDate(d.start))}<small>${esc(span)} · ${bits.join(", ")}</small></h3><ol class="m3-events">${rows}</ol></section>`;
    })
    .join("");
}

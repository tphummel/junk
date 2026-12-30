// Show journal page (ADR 0011): browse seasons and episodes, search, and keep viewings, ratings, tags and notes in this browser
// (ADR 0005). Logic is in logic.js, storage in storage.js, reference data in data.js, markup and styles in index.html.
// Reference copy: skill/new-show-journal/template/app.js; never edit a show's copy.
import {
  APP, BY_ID, EPISODES, NOTE_MAX, RATING_MAX, SEASONS, SHOW, TAGS_PER_EPISODE, activity, buildBackup, changeMeta, cleanMonth, cleanPlace, cleanTag, code, dayOf, describe, formatDay, formatMonth,
  hasData, index, makeNote, makeViewing, mergeJournals, mergeSettings, monthGrid, neighbors, normalizeSettings, placeCounts, placeKey, placeList, nextUnwatched, parseBackup, parseTags, pickRandom, ranking, removed, search, shiftMonth, stats, tagList, today, viewingsAt, viewingsByDay, withPlace, withTag,
} from "./logic.js";
import { PREFIX, clearJournal, loadJournal, lsGet, lsSet, lsStore, persist, saveRecords } from "./storage.js";
import { backupAgo, backupDue, backupLastText, backupRemindAfter, deviceBackupName, loadDevice, saveBackupFile, saveDeviceLabel } from "./browser-data.js";

const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const device = loadDevice(lsStore, PREFIX);

/** The page's whole state. Handlers change it through `act`, which then redraws. */
const state = {
  /** @type {import("./logic.js").Journal} */ journal: { metas: [], viewings: [], notes: [] },
  /** @type {Map<string, import("./logic.js").Entry>} */ ix: index({ metas: [], viewings: [], notes: [] }),
  loaded: false,
  q: "",
  notice: "",
  /** @type {string | null} the note being edited */ editing: null,
  /** @type {string | null} the day picked on the calendar, YYYY-MM-DD */ calDay: null,
  /** @type {import("./logic.js").Settings} the places and the default one; saved in the browser and in backups */
  settings: loadSettings(),
  /** @type {string | null} the place chosen in the add-viewing form, until the viewing is added */ formPlace: null,
  /** @type {{ journal: import("./logic.js").Journal, settings: import("./logic.js").Settings, name: string, dropped: number } | null} */ pending: null,
};

function loadSettings() {
  let places = [];
  try {
    places = JSON.parse(lsGet("places") ?? "[]");
  } catch {
    /* unreadable: start with none */
  }
  return normalizeSettings({ places, defaultPlace: lsGet("defaultPlace") ?? "" });
}

/** Keep the settings in this browser. @param {import("./logic.js").Settings} next */
function saveSettings(next) {
  state.settings = normalizeSettings(next);
  lsSet("places", JSON.stringify(state.settings.places));
  lsSet("defaultPlace", state.settings.defaultPlace);
}

/** Make sure a place can be chosen again; returns how it is spelled. @param {string} name */
function addPlace(name) {
  const p = cleanPlace(name);
  if (!p) return "";
  const have = placeList(state.ix, state.settings).find((x) => placeKey(x) === placeKey(p));
  if (!have) saveSettings({ ...state.settings, places: [...state.settings.places, p] });
  return have ?? p;
}

/** A select of places. `selected` is the chosen one ("" for none). @param {string} selected @param {string} attrs */
function placeSelect(selected, attrs) {
  const places = placeList(state.ix, state.settings);
  const options = places.map((p) => `<option value="${esc(p)}"${placeKey(p) === placeKey(selected) ? " selected" : ""}>${esc(p)}</option>`).join("");
  return `<select ${attrs}><option value="">No place</option>${options}<option value="__new">New place…</option></select>`;
}

/** @param {() => unknown} fn Run a handler, then redraw. The notice lasts until the next action. */
async function act(fn) {
  state.notice = "";
  await fn();
  render();
}

/** Keep records: replace or add each by id, and save them. @param {"episodes" | "viewings" | "notes"} store @param {{ id: string }[]} records */
async function keep(store, records) {
  const key = { episodes: "metas", viewings: "viewings", notes: "notes" }[store];
  const byId = new Map(state.journal[key].map((r) => [r.id, r]));
  for (const r of records) byId.set(r.id, /** @type {any} */ (r));
  state.journal[key] = /** @type {any} */ ([...byId.values()]);
  state.ix = index(state.journal);
  await saveRecords(store, records);
  persist();
}

// ---- pieces ----

const link = (hash, text) => `<a href="#/${hash}">${esc(text)}</a>`;
const epLink = (e, withCode = false) => `<a href="#/ep/${e.id}">${withCode ? `<span class="code">${code(e)}</span> ` : ""}${esc(e.title)}</a>`;

/** What the journal holds for an episode, as small marks with words for screen readers. @param {import("./logic.js").Entry} en */
function marks(en) {
  const out = [];
  if (en.viewings.length) out.push(`<span title="Watched ${plural(en.viewings.length, "time")}" role="img" aria-label="Watched ${plural(en.viewings.length, "time")}">✅${en.viewings.length > 1 ? ` ×${en.viewings.length}` : ""}</span>`);
  if (en.rating !== null) out.push(`<span title="Rated ${en.rating} out of ${RATING_MAX}" role="img" aria-label="Rated ${en.rating} out of ${RATING_MAX}">⭐ ${en.rating}</span>`);
  if (en.notes.length) out.push(`<span title="${plural(en.notes.length, "note")}" role="img" aria-label="${plural(en.notes.length, "note")}">📝${en.notes.length > 1 ? ` ${en.notes.length}` : ""}</span>`);
  return out.length ? `<span class="marks">${out.join(" ")}</span>` : "";
}

/** @param {import("./logic.js").Episode[]} eps @param {{ code?: boolean }} [o] */
function episodeList(eps, o = {}) {
  return `<ul class="episodes">${eps
    .map((e) => {
      const en = /** @type {import("./logic.js").Entry} */ (state.ix.get(e.id));
      return `<li>${o.code ? "" : `<span class="code">${e.number}</span> `}${epLink(e, o.code)}<span class="muted"> ${esc(formatDay(e.aired))}</span> ${marks(en)}</li>`;
    })
    .join("")}</ul>`;
}

const seasonRange = (s) => `${formatDay(s.premiere)} to ${formatDay(s.finale)}`;
const castLine = ([name, character]) => `${esc(name)}${character ? ` <span class="muted">as ${esc(character)}</span>` : ""}`;

// ---- views ----

function homeView() {
  const s = stats(state.ix);
  const next = nextUnwatched(state.ix);
  const seasons = SEASONS.map((sn) => {
    const st = stats(state.ix, sn.number);
    return `<li><a href="#/season/${sn.number}">Season ${sn.number}</a><span class="muted"> ${plural(st.episodes, "episode")}, ${esc(formatDay(sn.premiere))}</span> <span class="marks">${st.watched ? `✅ ${st.watched}/${st.episodes}` : ""}</span></li>`;
  }).join("");
  return `
    <h2>${next ? "Up next" : "All watched"}</h2>
    <p>${next ? `${epLink(next, true)} <span class="muted">${next === EPISODES[0] ? "The first episode." : "The first one you have not watched."}</span>` : `You have watched all ${s.episodes} episodes.`}</p>
    <div class="actions">
      <button type="button" data-act="random">Random episode</button>
      <button type="button" data-act="random-unwatched"${s.watched === s.episodes ? " disabled" : ""}>Random unwatched</button>
    </div>
    <p class="muted">${s.watched} of ${s.episodes} episodes watched, ${plural(s.rated, "rating")}, ${plural(s.notes, "note")}.</p>
    <h2>Seasons</h2>
    <ul class="episodes">${seasons}</ul>
    <h2>Main cast</h2>
    <ul class="plain">${SHOW.cast.map((c) => `<li>${castLine(c)}</li>`).join("")}</ul>
    <p class="muted">${esc(SHOW.network)}, ${esc(formatDay(SHOW.premiered))} to ${esc(formatDay(SHOW.ended))}.</p>`;
}

/** @param {number} n */
function seasonView(n) {
  const sn = SEASONS.find((s) => s.number === n);
  if (!sn) return notFound();
  const st = stats(state.ix, n);
  const prev = SEASONS.find((s) => s.number === n - 1);
  const next = SEASONS.find((s) => s.number === n + 1);
  return `
    <p class="crumbs">${link("", "Seasons")}</p>
    <h2>Season ${n}</h2>
    <p class="muted">${plural(st.episodes, "episode")}, ${esc(seasonRange(sn))}. ${st.watched} watched, ${plural(st.rated, "rating")}.</p>
    ${episodeList(sn.episodes.map((e) => /** @type {import("./logic.js").Episode} */ (BY_ID.get(e.id))))}
    <p class="pager">${prev ? link(`season/${prev.number}`, `← Season ${prev.number}`) : ""} ${next ? link(`season/${next.number}`, `Season ${next.number} →`) : ""}</p>`;
}

/** @param {string} id */
function episodeView(id) {
  const e = BY_ID.get(id);
  if (!e) return notFound();
  const en = /** @type {import("./logic.js").Entry} */ (state.ix.get(id));
  const { prev, next } = neighbors(id);
  const todayStr = today(Date.now());

  const viewings = en.viewings.length
    ? `<ul class="plain">${en.viewings.map((v) => `<li class="viewing">${esc(formatDay(dayOf(v)))} ${placeSelect(v.place ?? "", `data-change="viewing-place" data-id="${esc(v.id)}" aria-label="Where you watched on ${esc(formatDay(dayOf(v)))}"`)} <button type="button" class="link" data-act="del-viewing" data-id="${esc(v.id)}" aria-label="Remove the viewing on ${esc(formatDay(dayOf(v)))}">Remove</button></li>`).join("")}</ul>`
    : `<p class="muted">Not watched yet.</p>`;

  const ratingButtons = Array.from({ length: RATING_MAX }, (_, i) => i + 1)
    .map((n) => `<button type="button" class="rate" data-act="rate" data-n="${n}" aria-pressed="${en.rating === n}">${n}</button>`)
    .join("");

  const tags = en.tags.length
    ? `<ul class="tags">${en.tags.map((t) => `<li><a href="#/tag/${encodeURIComponent(t)}">${esc(t)}</a><button type="button" class="link" data-act="del-tag" data-tag="${esc(t)}" aria-label="Remove tag ${esc(t)}">×</button></li>`).join("")}</ul>`
    : "";
  const known = tagList(state.ix).map((t) => `<option value="${esc(t.tag)}">`).join("");

  const notes = en.notes
    .map((n) =>
      state.editing === n.id
        ? `<li><form data-act="save-note" data-id="${esc(n.id)}"><label class="sr" for="edit-note">Note</label><textarea id="edit-note" name="text" maxlength="${NOTE_MAX}" required>${esc(n.text)}</textarea><div class="actions"><button type="submit" class="primary">Save</button><button type="button" data-act="cancel-edit">Cancel</button></div></form></li>`
        : `<li><div class="muted">${esc(formatDay(dayOf(n)))}</div><div class="note">${esc(n.text)}</div><div class="actions"><button type="button" class="link" data-act="edit-note" data-id="${esc(n.id)}">Edit</button><button type="button" class="link" data-act="del-note" data-id="${esc(n.id)}">Delete</button></div></li>`,
    )
    .join("");

  return `
    <p class="crumbs">${link("", "Seasons")} / ${link(`season/${e.season}`, `Season ${e.season}`)}</p>
    <h2>${esc(e.title)}</h2>
    <p class="muted">${code(e)}, episode ${e.seq} of ${EPISODES.length}, aired ${esc(formatDay(e.aired))}${e.minutes ? `, ${e.minutes} minutes` : ""}</p>
    <p>${esc(e.synopsis)}</p>
    <h3>Main cast</h3>
    <ul class="plain cast">${SHOW.cast.map((c) => `<li>${castLine(c)}</li>`).join("")}</ul>
    ${e.guests.length ? `<h3>Guest cast</h3><ul class="plain cast">${e.guests.map((g) => `<li>${castLine(g)}</li>`).join("")}</ul>` : ""}

    <h2 class="journal">Your journal</h2>
    <h3>Viewings</h3>
    ${viewings}
    <form data-act="add-viewing" class="row">
      <label for="day">Watched on</label>
      <input id="day" type="date" name="day" value="${todayStr}" max="${todayStr}" required>
      <label for="place">at</label>
      ${placeSelect(state.formPlace ?? state.settings.defaultPlace, 'id="place" name="place" data-change="form-place"')}
      <button type="submit">Add viewing</button>
    </form>

    <h3>Rating</h3>
    <div class="rates" role="group" aria-label="Rating out of ${RATING_MAX}">${ratingButtons}</div>
    <p class="muted">${en.rating === null ? "Not rated. Tap a number." : `${en.rating} out of ${RATING_MAX}. Tap it again to clear.`}</p>

    <h3>Tags</h3>
    ${tags}
    <form data-act="add-tag" class="row">
      <label for="tag">Add tags</label>
      <input id="tag" name="tags" list="known-tags" maxlength="200" autocomplete="off" placeholder="thanksgiving, holiday, rewatch" required>
      <datalist id="known-tags">${known}</datalist>
      <button type="submit">Add</button>
    </form>

    <h3>Notes</h3>
    <ul class="notes">${notes}</ul>
    <form data-act="add-note">
      <label class="sr" for="new-note">New note</label>
      <textarea id="new-note" name="text" maxlength="${NOTE_MAX}" placeholder="Memories, thoughts, where you watched" required></textarea>
      <div class="actions"><button type="submit" class="primary">Add note</button></div>
    </form>

    <p class="pager">${prev ? `<a href="#/ep/${prev.id}">← ${esc(prev.title)}</a>` : ""} ${next ? `<a href="#/ep/${next.id}">${esc(next.title)} →</a>` : ""}</p>`;
}

/** @param {number | null} season */
function rankingsView(season) {
  const rows = ranking(state.ix, season);
  const options = [`<option value="">All seasons</option>`, ...SEASONS.map((s) => `<option value="${s.number}"${s.number === season ? " selected" : ""}>Season ${s.number}</option>`)].join("");
  return `
    <h2>Rankings</h2>
    <label for="season-filter">Show</label>
    <select id="season-filter" data-change="season-filter">${options}</select>
    ${
      rows.length
        ? `<ol class="ranked">${rows.map((r) => `<li value="${r.rank}">${epLink(r.episode, true)} <span class="marks">⭐ ${r.rating}</span></li>`).join("")}</ol>`
        : `<p class="muted">No rated episodes${season ? ` in season ${season}` : ""}. Rate an episode from its page.</p>`
    }`;
}

function tagsView() {
  const tags = tagList(state.ix);
  const places = placeList(state.ix, state.settings);
  const counts = placeCounts(state.ix);
  const isDefault = (p) => state.settings.defaultPlace !== "" && placeKey(p) === placeKey(state.settings.defaultPlace);
  const placeRows = places
    .map((p) => {
      const n = counts.get(placeKey(p)) ?? 0;
      return `<li>${n ? `<a href="#/place/${encodeURIComponent(p)}">${esc(p)}</a>` : esc(p)} <span class="muted">${n ? plural(n, "viewing") : "unused"}</span>${
        isDefault(p)
          ? ` <strong>Default</strong> <button type="button" class="link" data-act="default-place" data-place="">Clear default</button>`
          : ` <button type="button" class="link" data-act="default-place" data-place="${esc(p)}">Make default</button>`
      }${n ? "" : ` <button type="button" class="link" data-act="remove-place" data-place="${esc(p)}" aria-label="Remove ${esc(p)}">Remove</button>`}</li>`;
    })
    .join("");
  return `
    <h2>Tags</h2>
    ${tags.length ? `<ul class="plain">${tags.map((t) => `<li><a href="#/tag/${encodeURIComponent(t.tag)}">${esc(t.tag)}</a> <span class="muted">${t.episodes.length}</span></li>`).join("")}</ul>` : `<p class="muted">No tags yet. Add one from an episode page.</p>`}
    <h2>Places</h2>
    ${places.length ? `<ul class="plain places">${placeRows}</ul>` : `<p class="muted">No places yet. Add one here or when you add a viewing.</p>`}
    <form data-act="add-place" class="row">
      <label for="new-place">Add a place</label>
      <input id="new-place" name="place" maxlength="40" autocomplete="off" placeholder="Living room" required>
      <button type="submit">Add</button>
    </form>`;
}

/** @param {string} place */
function placeView(place) {
  const list = viewingsAt(state.ix, place);
  const name = placeList(state.ix, state.settings).find((p) => placeKey(p) === placeKey(place)) ?? place;
  return `
    <p class="crumbs">${link("tags", "Places")}</p>
    <h2>${esc(name)}</h2>
    ${list.length ? `<ul class="plain feed">${list.map((v) => `<li><span class="muted">${esc(formatDay(dayOf(v)))}</span> ${epLink(/** @type {import("./logic.js").Episode} */ (BY_ID.get(v.episode)), true)}</li>`).join("")}</ul>` : `<p class="muted">Nothing watched here yet.</p>`}`;
}

/** @param {string} tag */
function tagView(tag) {
  const eps = withTag(state.ix, tag);
  return `
    <p class="crumbs">${link("tags", "Tags")}</p>
    <h2>${esc(tag)}</h2>
    ${eps.length ? episodeList(eps, { code: true }) : `<p class="muted">No episodes have this tag.</p>`}`;
}

function journalView() {
  const items = activity(state.ix);
  const rows = items.slice(0, 300).map((a) => {
    const e = /** @type {import("./logic.js").Episode} */ (BY_ID.get(a.record.episode));
    const day = esc(formatDay(dayOf(a.record)));
    return a.kind === "viewing"
      ? `<li><span class="muted">${day}</span> ✅ Watched ${epLink(e, true)}${a.record.place ? ` <span class="muted">at ${esc(a.record.place)}</span>` : ""}</li>`
      : `<li><span class="muted">${day}</span> 📝 ${epLink(e, true)}<div class="note">${esc(a.record.text)}</div></li>`;
  });
  return `
    <h2>Journal</h2>
    ${rows.length ? `<ul class="plain feed">${rows.join("")}</ul>${items.length > 300 ? `<p class="muted">Showing the newest 300 of ${items.length}.</p>` : ""}` : `<p class="muted">Nothing yet. Add a viewing or a note from an episode page.</p>`}`;
}

/** @param {string} ym the month shown, YYYY-MM */
function calendarView(ym) {
  const byDay = viewingsByDay(state.ix);
  const grid = monthGrid(byDay, ym);
  const todayStr = today(Date.now());
  const picked = state.calDay && state.calDay.startsWith(ym) ? state.calDay : todayStr.startsWith(ym) ? todayStr : null;
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2023, 0, 1 + i)));
  const head = weekdays.map((d) => `<th scope="col" abbr="${d.toLocaleDateString(undefined, { timeZone: "UTC", weekday: "long" })}">${d.toLocaleDateString(undefined, { timeZone: "UTC", weekday: "narrow" })}</th>`).join("");
  const rows = grid.weeks
    .map((w) => `<tr>${w.map((c) => {
      if (!c) return "<td></td>";
      const label = `${formatDay(c.day)}, ${c.count ? `${plural(c.count, "episode")} watched` : "nothing watched"}`;
      const cls = ["day", c.count ? "has" : "", c.day === todayStr ? "today" : ""].filter(Boolean).join(" ");
      return `<td><button type="button" class="${cls}" data-act="pick-day" data-day="${c.day}" aria-pressed="${c.day === picked}" aria-label="${esc(label)}">${c.date}${c.count > 1 ? `<span class="count" aria-hidden="true">${c.count}</span>` : ""}</button></td>`;
    }).join("")}</tr>`)
    .join("");
  const list = picked ? byDay.get(picked) ?? [] : [];
  const day = picked
    ? `<h3>${esc(formatDay(picked))}</h3>${list.length ? `<ul class="plain">${list.map((v) => `<li>${epLink(/** @type {import("./logic.js").Episode} */ (BY_ID.get(v.episode)), true)}${v.place ? ` <span class="muted">at ${esc(v.place)}</span>` : ""}</li>`).join("")}</ul>` : `<p class="muted">No episodes watched.</p>`}`
    : `<p class="muted">Pick a day to see what you watched.</p>`;
  return `
    <h2>Calendar</h2>
    <div class="cal-nav">
      <a href="#/calendar/${shiftMonth(ym, -1)}" aria-label="Previous month">←</a>
      <strong>${esc(formatMonth(ym))}</strong>
      <a href="#/calendar/${shiftMonth(ym, 1)}" aria-label="Next month">→</a>
      ${todayStr.startsWith(ym) ? "" : `<a href="#/calendar">Today</a>`}
    </div>
    <table class="cal" aria-label="${esc(formatMonth(ym))}"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>
    <p class="muted">${grid.days ? `${plural(grid.days, "day")} with episodes, ${plural(grid.viewings, "viewing")}.` : "Nothing watched this month."} Filled days have a viewing; a small number means more than one.</p>
    ${day}`;
}

/** @param {string} q */
function searchView(q) {
  const found = search(state.ix, q);
  return `
    <h2>Search</h2>
    <p class="muted">${plural(found.length, "episode")} match${found.length === 1 ? "es" : ""} “${esc(q.trim())}”.</p>
    ${episodeList(found.slice(0, 100), { code: true })}
    ${found.length > 100 ? `<p class="muted">Showing the first 100. Add a word to narrow it down.</p>` : ""}`;
}

function backupView() {
  const now = Date.now();
  const last = lsGet("lastBackupAt");
  const counts = describe(state.journal);
  const empty = !hasData(state.ix);
  const p = state.pending;
  return `
    <h2>Backup</h2>
    <p class="muted">Your journal is kept in this browser. Export a copy to keep it safe or move it to another device. Nothing is uploaded, and no location is recorded.</p>
    <p>Last backup: ${esc(backupLastText(last, now))}.</p>
    <div class="actions">
      <button type="button" data-act="export"${empty ? " disabled" : ""}>Export</button>
      <button type="button" data-act="import-open">Import</button>
      <button type="button" class="danger" data-act="delete-all"${empty ? " disabled" : ""}>Delete everything</button>
    </div>
    <p class="muted">${empty ? "Nothing in the journal yet." : `In the journal: ${esc(counts)}.`} You can also drop a backup file onto this page.</p>
    ${
      p
        ? `<div class="banner" role="group" aria-label="Import"><p>${esc(p.name)} holds ${esc(describe(p.journal))}.${p.dropped ? ` ${plural(p.dropped, "entry")} in it could not be read and will be skipped.` : ""} Merge adds what is missing and keeps the newer version of anything in both; it is safe to repeat. Replace deletes the journal on this device first.</p><div class="actions"><button type="button" class="primary" data-act="merge">Merge</button><button type="button" class="danger" data-act="replace">Replace</button><button type="button" data-act="import-cancel">Cancel</button></div></div>`
        : ""
    }
    <form data-act="save-label" class="row">
      <label for="device-label">This device</label>
      <input id="device-label" name="label" maxlength="40" value="${esc(device.label)}" autocomplete="off" placeholder="Kitchen iPad">
      <button type="submit">Save</button>
      <span class="muted">Code ${esc(device.id.slice(0, 6))}</span>
    </form>`;
}

const notFound = () => `<h2>Not found</h2><p>${link("", "Back to the seasons")}.</p>`;

/** @returns {{ title: string, html: string }} */
function route() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  const [a, b] = parts;
  if (state.q.trim()) return { title: "Search", html: searchView(state.q) };
  if (!a) return { title: "Seasons", html: homeView() };
  if (a === "season") return { title: `Season ${b}`, html: seasonView(Number(b)) };
  if (a === "ep") return { title: BY_ID.get(b)?.title ?? "Not found", html: episodeView(b) };
  if (a === "rankings") return { title: "Rankings", html: rankingsView(b && Number.isInteger(Number(b)) ? Number(b) : null) };
  if (a === "tags") return { title: "Tags", html: tagsView() };
  if (a === "place") return { title: b, html: placeView(b) };
  if (a === "tag") return { title: b, html: tagView(cleanTag(b)) };
  if (a === "calendar") {
    const ym = cleanMonth(b) ?? today(Date.now()).slice(0, 7);
    return { title: "Calendar", html: calendarView(ym) };
  }
  if (a === "journal") return { title: "Journal", html: journalView() };
  if (a === "backup") return { title: "Backup", html: backupView() };
  return { title: "Not found", html: notFound() };
}

function render() {
  if (!state.loaded) return;
  const r = route();
  $("view").innerHTML = r.html;
  document.title = `${r.title} – ${SHOW.title}`;
  const first = state.q.trim() ? "" : location.hash.replace(/^#\/?/, "").split("/")[0];
  const current = { "": "seasons", season: "seasons", ep: "seasons", tag: "tags", place: "tags" }[first] ?? first;
  for (const a of document.querySelectorAll("nav a")) {
    if (a.getAttribute("data-nav") === current) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }

  const now = Date.now();
  const last = lsGet("lastBackupAt");
  const due = backupDue({ hasData: hasData(state.ix), lastBackupAt: last, remindAfter: lsGet("remindAfter"), now });
  $("reminder").hidden = !due;
  $("reminder-text").textContent = `Last backup: ${backupAgo(last, now)}. Export now.`;
  $("notice").hidden = !state.notice;
  $("notice").textContent = state.notice;
}

// ---- actions ----

/** @param {string} episode @param {{ rating?: number | null, tags?: string[] }} change */
async function updateMeta(episode, change) {
  const old = state.journal.metas.find((m) => m.id === episode) ?? null;
  await keep("episodes", [changeMeta(old, episode, change, Date.now(), device.id)]);
}

const ACTIONS = {
  "add-viewing": async (f, form) => {
    const ep = currentEpisode();
    if (!ep) return;
    const data = new FormData(form);
    const place = String(data.get("place") ?? "");
    await keep("viewings", [makeViewing(ep, String(data.get("day") ?? ""), Date.now(), device.id, place === "__new" ? "" : place)]);
    state.formPlace = null;
  },
  "del-viewing": async (el) => {
    const v = state.journal.viewings.find((r) => r.id === el.dataset.id);
    if (v) await keep("viewings", [removed(v, Date.now())]);
  },
  rate: async (el) => {
    const ep = currentEpisode();
    if (!ep) return;
    const n = Number(el.dataset.n);
    const cur = state.ix.get(ep)?.rating ?? null;
    await updateMeta(ep, { rating: cur === n ? null : n });
  },
  "add-tag": async (f, form) => {
    const ep = currentEpisode();
    if (!ep) return;
    const have = state.ix.get(ep)?.tags ?? [];
    const next = [...new Set([...have, ...parseTags(String(new FormData(form).get("tags") ?? ""))])];
    if (next.length > TAGS_PER_EPISODE) state.notice = `An episode can have ${TAGS_PER_EPISODE} tags. Remove one first.`;
    else if (next.length > have.length) await updateMeta(ep, { tags: next });
  },
  "del-tag": async (el) => {
    const ep = currentEpisode();
    if (ep) await updateMeta(ep, { tags: (state.ix.get(ep)?.tags ?? []).filter((t) => t !== el.dataset.tag) });
  },
  "add-note": async (f, form) => {
    const ep = currentEpisode();
    const n = ep && makeNote(ep, String(new FormData(form).get("text") ?? ""), Date.now(), device.id);
    if (n) await keep("notes", [n]);
  },
  random: async () => openRandom(false),
  "random-unwatched": async () => openRandom(true),
  "add-place": async (f, form) => {
    addPlace(String(new FormData(form).get("place") ?? ""));
  },
  "default-place": async (el) => saveSettings({ ...state.settings, defaultPlace: el.dataset.place ?? "" }),
  "remove-place": async (el) => saveSettings({ ...state.settings, places: state.settings.places.filter((p) => placeKey(p) !== placeKey(el.dataset.place ?? "")), defaultPlace: placeKey(state.settings.defaultPlace) === placeKey(el.dataset.place ?? "") ? "" : state.settings.defaultPlace }),
  "pick-day": async (el) => void (state.calDay = el.dataset.day ?? null),
  "edit-note": async (el) => void (state.editing = el.dataset.id ?? null),
  "cancel-edit": async () => void (state.editing = null),
  "save-note": async (el, form) => {
    const n = state.journal.notes.find((r) => r.id === el.dataset.id);
    const text = String(new FormData(form).get("text") ?? "").trim();
    state.editing = null;
    if (n && text) await keep("notes", [{ ...n, text: text.slice(0, NOTE_MAX), updatedAt: Date.now() }]);
  },
  "del-note": async (el) => {
    const n = state.journal.notes.find((r) => r.id === el.dataset.id);
    if (n && confirm("Delete this note?")) await keep("notes", [removed(n, Date.now())]);
  },
  "save-label": async (f, form) => {
    saveDeviceLabel(lsStore, PREFIX, device, new FormData(form).get("label"));
    state.notice = device.label ? `This device is ${device.label}.` : "Device name cleared.";
  },
  export: async () => {
    const now = Date.now();
    const name = deviceBackupName(APP, new Date(now).toISOString().slice(0, 10), device);
    const result = await saveBackupFile(name, JSON.stringify(buildBackup(state.journal, device, now, state.settings), null, 2));
    if (result === "cancelled") return;
    lsSet("lastBackupAt", new Date().toISOString());
    state.notice = result === "shared" ? "Shared." : `Saved ${name}.`;
  },
  "import-open": async () => void $("import-file").click(),
  "import-cancel": async () => void (state.pending = null),
  merge: () => applyImport(false),
  replace: () => applyImport(true),
  "delete-all": async () => {
    if (!confirm("Delete every viewing, rating, tag and note from this browser? This cannot be undone. Export first if you want a copy.")) return;
    await clearJournal();
    state.journal = { metas: [], viewings: [], notes: [] };
    state.ix = index(state.journal);
    state.notice = "Everything deleted.";
  },
  "reminder-later": async () => lsSet("remindAfter", backupRemindAfter(Date.now())),
};

/** Open the page of a random episode. @param {boolean} unwatchedOnly */
function openRandom(unwatchedOnly) {
  const e = pickRandom(state.ix, unwatchedOnly);
  if (e) location.hash = `#/ep/${e.id}`;
}

/** The episode whose page is open. */
function currentEpisode() {
  const [a, b] = location.hash.replace(/^#\/?/, "").split("/");
  return a === "ep" && BY_ID.has(b) ? b : null;
}

/** @param {File} file */
async function readImport(file) {
  const parsed = parseBackup(await file.text());
  if (!parsed.ok) {
    state.pending = null;
    state.notice = parsed.error;
  } else {
    state.pending = { journal: parsed.journal, settings: parsed.settings, name: file.name, dropped: parsed.dropped };
    if (!location.hash.startsWith("#/backup")) location.hash = "#/backup";
  }
}

/** @param {boolean} replace */
async function applyImport(replace) {
  const imp = state.pending;
  if (!imp) return;
  if (replace) {
    if (!confirm("Delete this device's journal and use the file instead? Export first if you want a copy.")) return;
    await clearJournal();
    state.journal = { metas: [], viewings: [], notes: [] };
    lsSet("lastBackupAt", new Date().toISOString());
  }
  state.journal = mergeJournals(state.journal, imp.journal);
  // Places from both are kept. Merge keeps this device's default place; replace takes the file's.
  saveSettings(replace ? imp.settings : mergeSettings(state.settings, imp.settings));
  state.ix = index(state.journal);
  await saveRecords("episodes", state.journal.metas);
  await saveRecords("viewings", state.journal.viewings);
  await saveRecords("notes", state.journal.notes);
  state.notice = `Imported ${describe(imp.journal)}.`;
  state.pending = null;
  persist();
}

// ---- wire up ----

const view = $("view");
view.addEventListener("click", (ev) => {
  const el = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (ev.target).closest("button[data-act]"));
  const fn = el && ACTIONS[el.dataset.act ?? ""];
  if (fn) act(() => fn(el, el.closest("form")));
});
view.addEventListener("submit", (ev) => {
  ev.preventDefault();
  const form = /** @type {HTMLFormElement} */ (ev.target);
  const fn = ACTIONS[form.dataset.act ?? ""];
  if (fn) act(async () => {
    await fn(form, form);
    form.reset?.();
  });
});
view.addEventListener("change", (ev) => {
  const el = /** @type {HTMLSelectElement} */ (ev.target);
  const kind = el.dataset.change;
  if (kind === "season-filter") location.hash = el.value ? `#/rankings/${el.value}` : "#/rankings";
  if (kind !== "form-place" && kind !== "viewing-place") return;
  act(async () => {
    let value = el.value;
    if (value === "__new") {
      const name = cleanPlace(prompt("Name of the new place") ?? "");
      if (name) value = addPlace(name);
      else value = kind === "form-place" ? (state.formPlace ?? state.settings.defaultPlace) : (state.journal.viewings.find((r) => r.id === el.dataset.id)?.place ?? "");
    }
    if (kind === "form-place") state.formPlace = value;
    else {
      const v = state.journal.viewings.find((r) => r.id === el.dataset.id);
      if (v && (v.place ?? "") !== value) await keep("viewings", [withPlace(v, value, Date.now())]);
    }
  });
});
$("reminder-export").addEventListener("click", () => act(ACTIONS.export));
$("reminder-later").addEventListener("click", () => act(ACTIONS["reminder-later"]));
$("search").addEventListener("submit", (ev) => ev.preventDefault());
$("q").addEventListener("input", (ev) => {
  state.q = /** @type {HTMLInputElement} */ (ev.target).value;
  render();
});
$("import-file").addEventListener("change", (ev) => {
  const input = /** @type {HTMLInputElement} */ (ev.target);
  const file = input.files?.[0];
  input.value = "";
  if (file) act(() => readImport(file));
});
document.body.addEventListener("dragover", (ev) => ev.preventDefault());
document.body.addEventListener("drop", (ev) => {
  ev.preventDefault();
  const file = ev.dataTransfer?.files?.[0];
  if (file) act(() => readImport(file));
});
addEventListener("hashchange", () => {
  state.q = "";
  /** @type {HTMLInputElement} */ ($("q")).value = "";
  state.notice = "";
  state.editing = null;
  render();
  scrollTo(0, 0);
});

// Render once the saved journal is loaded, so the first screen is right.
loadJournal().then((j) => {
  state.journal = j;
  state.ix = index(j);
  state.loaded = true;
  if (hasData(state.ix)) persist();
  render();
});

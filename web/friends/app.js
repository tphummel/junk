// Show journal page (ADR 0011): browse seasons and episodes, search, and keep viewings (each with a rating), tags and notes in this browser
// (ADR 0005). Logic is in logic.js, storage in storage.js, reference data in data.js, markup and styles in index.html.
// Reference copy: skill/new-show-journal/template/app.js; never edit a show's copy.
import {
  APP, BY_ID, EPISODES, NOTE_MAX, RATING_MAX, SEASONS, SHOW, TAGS_PER_EPISODE, activity, buildBackup, changeMeta, cleanMonth, cleanService, cleanTag, code, dayOf, describe, formatDay, formatMonth,
  emptyFilters, filtersQuery, findEpisodes, guestNamed, hasData, hasFilters, index, makeNote, makeViewing, mergeJournals, mergeSettings, monthGrid, neighbors, nextUnwatched, normalizeSettings, parseBackup, parseFilters, parseTags,
  pickRandom, serviceCounts, serviceKey, serviceList, recurringGuests, removed, shiftMonth, SORTS, stats, tagList, today, viewingsByDay, withRating, withService,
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
  notice: "",
  /** @type {string | null} the note being edited */ editing: null,
  /** @type {string | null} the day picked on the calendar, YYYY-MM-DD */ calDay: null,
  /** @type {import("./logic.js").Settings} the services and the default one; saved in the browser and in backups */
  settings: loadSettings(),
  /** @type {string | null} the service chosen in the add-viewing form, until the viewing is added */ formService: null,
  /** @type {{ journal: import("./logic.js").Journal, settings: import("./logic.js").Settings, name: string, dropped: number } | null} */ pending: null,
};

function loadSettings() {
  let services = [];
  try {
    services = JSON.parse(lsGet("services") ?? "[]");
  } catch {
    /* unreadable: start with none */
  }
  return normalizeSettings({ services, defaultService: lsGet("defaultService") ?? "" });
}

/** Keep the settings in this browser. @param {import("./logic.js").Settings} next */
function saveSettings(next) {
  state.settings = normalizeSettings(next);
  lsSet("services", JSON.stringify(state.settings.services));
  lsSet("defaultService", state.settings.defaultService);
}

/** Make sure a service can be chosen again; returns how it is spelled. @param {string} name */
function addService(name) {
  const p = cleanService(name);
  if (!p) return "";
  const have = serviceList(state.ix, state.settings).find((x) => serviceKey(x) === serviceKey(p));
  if (!have) saveSettings({ ...state.settings, services: [...state.settings.services, p] });
  return have ?? p;
}

/** A select of services. `selected` is the chosen one ("" for none). @param {string} selected @param {string} attrs */
function serviceSelect(selected, attrs) {
  const services = serviceList(state.ix, state.settings);
  const options = services.map((p) => `<option value="${esc(p)}"${serviceKey(p) === serviceKey(selected) ? " selected" : ""}>${esc(p)}</option>`).join("");
  return `<select ${attrs}><option value="">No service</option>${options}<option value="__new">New service…</option></select>`;
}

/** A select of ratings, 1 to RATING_MAX. @param {number | null} selected @param {string} attrs */
function ratingSelect(selected, attrs) {
  const options = Array.from({ length: RATING_MAX }, (_, i) => i + 1).map((n) => `<option value="${n}"${n === selected ? " selected" : ""}>${n}</option>`).join("");
  return `<select ${attrs}><option value="">No rating</option>${options}</select>`;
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

/** An address for the Search view with these filters, ready for an href. @param {Partial<import("./logic.js").Filters>} f */
const searchHref = (f) => {
  const q = filtersQuery({ ...emptyFilters(), ...f });
  return `#/search${q ? `?${esc(q)}` : ""}`;
};

/** @param {import("./logic.js").Episode[]} eps @param {{ code?: boolean, ranks?: Map<string, number> }} [o] `ranks` puts each rated episode's rank first */
function episodeList(eps, o = {}) {
  return `<ul class="episodes">${eps
    .map((e) => {
      const en = /** @type {import("./logic.js").Entry} */ (state.ix.get(e.id));
      const lead = o.ranks?.has(e.id) ? `<span class="code">#${o.ranks.get(e.id)}</span> ` : o.code ? "" : `<span class="code">${e.number}</span> `;
      return `<li>${lead}${epLink(e, o.code)}<span class="muted"> ${esc(formatDay(e.aired))}</span> ${marks(en)}</li>`;
    })
    .join("")}</ul>`;
}

const seasonRange = (s) => `${formatDay(s.premiere)} to ${formatDay(s.finale)}`;
const castLine = ([name, character]) => `${esc(name)}${character ? ` <span class="muted">as ${esc(character)}</span>` : ""}`;
/** A guest, as a link to every episode they are in. */
const guestLine = ([name, character]) => `<a href="${searchHref({ cast: name })}">${esc(name)}</a>${character ? ` <span class="muted">as ${esc(character)}</span>` : ""}`;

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
    <p class="crumbs">${link("", "Browse")}</p>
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
    ? `<ul class="plain">${en.viewings
        .map((v) => {
          const day = esc(formatDay(dayOf(v)));
          return `<li class="viewing">${day} ${serviceSelect(v.service ?? "", `data-change="viewing-service" data-id="${esc(v.id)}" aria-label="Service for the viewing on ${day}"`)} ${ratingSelect(v.rating ?? null, `data-change="viewing-rating" data-id="${esc(v.id)}" aria-label="Rating for the viewing on ${day}"`)} <button type="button" class="link" data-act="del-viewing" data-id="${esc(v.id)}" aria-label="Remove the viewing on ${day}">Remove</button></li>`;
        })
        .join("")}</ul>${en.viewings.filter((v) => v.rating !== undefined).length > 1 ? `<p class="muted">Search and rankings use the latest rating, ${en.rating} out of ${RATING_MAX}.</p>` : ""}`
    : `<p class="muted">Not watched yet. Add a viewing to rate it.</p>`;

  const tags = en.tags.length
    ? `<ul class="tags">${en.tags.map((t) => `<li><a href="${searchHref({ tag: t })}">${esc(t)}</a><button type="button" class="link" data-act="del-tag" data-tag="${esc(t)}" aria-label="Remove tag ${esc(t)}">×</button></li>`).join("")}</ul>`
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
    <p class="crumbs">${link("", "Browse")} / ${link(`season/${e.season}`, `Season ${e.season}`)}</p>
    <h2>${esc(e.title)}</h2>
    <p class="muted">${code(e)}, episode ${e.seq} of ${EPISODES.length}, aired ${esc(formatDay(e.aired))}${e.minutes ? `, ${e.minutes} minutes` : ""}</p>
    <p>${esc(e.synopsis)}</p>
    <h3>Main cast</h3>
    <ul class="plain cast">${SHOW.cast.map((c) => `<li>${castLine(c)}</li>`).join("")}</ul>
    ${e.guests.length ? `<h3>Guest cast</h3><ul class="plain cast">${e.guests.map((g) => `<li>${guestLine(g)}</li>`).join("")}</ul>` : ""}

    <h2 class="journal">Your journal</h2>
    <h3>Viewings</h3>
    ${viewings}
    <form data-act="add-viewing" class="row">
      <label for="day">Watched on</label>
      <input id="day" type="date" name="day" value="${todayStr}" max="${todayStr}" required>
      <label for="service">on</label>
      ${serviceSelect(state.formService ?? state.settings.defaultService, 'id="service" name="service" data-change="form-service"')}
      <label for="rating">Rating</label>
      ${ratingSelect(null, 'id="rating" name="rating"')}
      <button type="submit">Add viewing</button>
    </form>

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

/** What the Search view shows under the form: the matching episodes, or the lists to browse from when nothing is chosen. @param {import("./logic.js").Filters} f */
function resultsHtml(f) {
  if (!hasFilters(f) && f.sort === "air") return browseHtml();
  const { episodes, ranks } = findEpisodes(state.ix, f);
  const guest = f.cast ? guestNamed(f.cast) : null;
  const who = guest ? `<p><strong>${esc(guest.name)}</strong> is in ${plural(guest.episodes.length, "episode")}${guest.characters.length ? `, as ${esc(guest.characters.join(", "))}` : ""}.</p>` : "";
  return `${who}<p class="muted">${episodes.length ? `${plural(episodes.length, "episode")}.` : "No episodes match."}${f.sort === "best" && !f.rating ? " Unrated episodes are last." : ""}</p>
    ${episodeList(episodes.slice(0, 200), { code: true, ranks })}
    ${episodes.length > 200 ? `<p class="muted">Showing the first 200. Narrow it down with another filter.</p>` : ""}`;
}

/** Tags and recurring guests: the ways in when no filter is set. */
function browseHtml() {
  const tags = tagList(state.ix);
  const guests = recurringGuests(3);
  return `
    <h3>Tags</h3>
    ${tags.length ? `<ul class="plain">${tags.map((t) => `<li><a href="${searchHref({ tag: t.tag })}">${esc(t.tag)}</a> <span class="muted">${t.episodes.length}</span></li>`).join("")}</ul>` : `<p class="muted">No tags yet. Add one from an episode page.</p>`}
    <details>
      <summary>Guests in 3 or more episodes</summary>
      <ul class="plain cast">${guests.map((g) => `<li><a href="${searchHref({ cast: g.name })}">${esc(g.name)}</a> <span class="muted">${g.count}</span></li>`).join("")}</ul>
    </details>`;
}

/** @param {import("./logic.js").Filters} f */
function searchView(f) {
  const opt = (value, label, current) => `<option value="${esc(value)}"${String(current) === value ? " selected" : ""}>${esc(label)}</option>`;
  const services = serviceList(state.ix, state.settings);
  if (f.service && !services.some((p) => serviceKey(p) === serviceKey(f.service))) services.push(f.service);
  return `
    <h2>Search</h2>
    <form data-filters class="filters" role="search" aria-label="Search episodes">
      <label class="wide"><span>Words</span><input type="search" name="q" value="${esc(f.q)}" placeholder="Title, synopsis, cast, tags, notes" autocomplete="off"></label>
      <label><span>Season</span><select name="season"><option value="">Any</option>${SEASONS.map((s) => opt(String(s.number), `Season ${s.number}`, f.season ?? "")).join("")}</select></label>
      <label><span>Watched</span><select name="watched">${opt("", "Any", f.watched)}${opt("yes", "Watched", f.watched)}${opt("no", "Not watched", f.watched)}</select></label>
      <label><span>Latest rating</span><select name="rating">${opt("", "Any", f.rating)}${opt("rated", "Rated", f.rating)}${opt("unrated", "Not rated", f.rating)}${[5, 6, 7, 8, 9, 10].map((n) => opt(String(n), n === 10 ? "10" : `${n} or higher`, f.rating)).join("")}</select></label>
      <label><span>Service</span><select name="service"><option value="">Any</option>${services.map((p) => opt(p, p, serviceKey(f.service) === serviceKey(p) ? p : "")).join("")}</select></label>
      <label><span>Tag</span><input name="tag" list="tag-options" value="${esc(f.tag)}" autocomplete="off"></label>
      <label><span>Guest cast</span><input name="cast" list="cast-options" value="${esc(f.cast)}" autocomplete="off" placeholder="Name or character"></label>
      <label><span>Sort</span><select name="sort">${SORTS.map(([k, label]) => opt(k, label, f.sort)).join("")}</select></label>
      <label class="check"><input type="checkbox" name="notes" value="1"${f.notes ? " checked" : ""}> <span>Has notes</span></label>
      <datalist id="tag-options">${tagList(state.ix).map((t) => `<option value="${esc(t.tag)}">`).join("")}</datalist>
      <datalist id="cast-options">${recurringGuests().map((g) => `<option value="${esc(g.name)}">`).join("")}</datalist>
    </form>
    <p><a href="#/search">Clear</a></p>
    <div id="results" aria-live="polite">${resultsHtml(f)}</div>`;
}

/** Journal and Calendar are two views of the same record. @param {"list" | "calendar"} on */
const journalSwitch = (on) =>
  `<p class="switch" role="group" aria-label="Journal view"><a href="#/journal"${on === "list" ? ' aria-current="page"' : ""}>List</a> <a href="#/calendar"${on === "calendar" ? ' aria-current="page"' : ""}>Calendar</a></p>`;

function journalView() {
  const items = activity(state.ix);
  const rows = items.slice(0, 300).map((a) => {
    const e = /** @type {import("./logic.js").Episode} */ (BY_ID.get(a.record.episode));
    const day = esc(formatDay(dayOf(a.record)));
    return a.kind === "viewing"
      ? `<li><span class="muted">${day}</span> ✅ Watched ${epLink(e, true)}${a.record.service ? ` <span class="muted">on ${esc(a.record.service)}</span>` : ""}${a.record.rating ? ` ⭐ ${a.record.rating}` : ""}</li>`
      : `<li><span class="muted">${day}</span> 📝 ${epLink(e, true)}<div class="note">${esc(a.record.text)}</div></li>`;
  });
  return `
    <h2>Journal</h2>
    ${journalSwitch("list")}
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
    ? `<h3>${esc(formatDay(picked))}</h3>${list.length ? `<ul class="plain">${list.map((v) => `<li>${epLink(/** @type {import("./logic.js").Episode} */ (BY_ID.get(v.episode)), true)}${v.service ? ` <span class="muted">on ${esc(v.service)}</span>` : ""}${v.rating ? ` ⭐ ${v.rating}` : ""}</li>`).join("")}</ul>` : `<p class="muted">No episodes watched.</p>`}`
    : `<p class="muted">Pick a day to see what you watched.</p>`;
  return `
    <h2>Journal</h2>
    ${journalSwitch("calendar")}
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

function settingsView() {
  const now = Date.now();
  const last = lsGet("lastBackupAt");
  const counts = describe(state.journal);
  const empty = !hasData(state.ix);
  const p = state.pending;
  const services = serviceList(state.ix, state.settings);
  const used = serviceCounts(state.ix);
  const isDefault = (name) => state.settings.defaultService !== "" && serviceKey(name) === serviceKey(state.settings.defaultService);
  const serviceRows = services
    .map((name) => {
      const n = used.get(serviceKey(name)) ?? 0;
      return `<li>${n ? `<a href="${searchHref({ service: name })}">${esc(name)}</a>` : esc(name)} <span class="muted">${n ? plural(n, "viewing") : "unused"}</span>${
        isDefault(name)
          ? ` <strong>Default</strong> <button type="button" class="link" data-act="default-service" data-service="">Clear default</button>`
          : ` <button type="button" class="link" data-act="default-service" data-service="${esc(name)}">Make default</button>`
      }${n ? "" : ` <button type="button" class="link" data-act="remove-service" data-service="${esc(name)}" aria-label="Remove ${esc(name)}">Remove</button>`}</li>`;
    })
    .join("");
  return `
    <h2>Settings</h2>
    <h3>Services</h3>
    ${services.length ? `<ul class="plain services">${serviceRows}</ul>` : `<p class="muted">No services yet. Add one here or when you add a viewing.</p>`}
    <form data-act="add-service" class="row">
      <label for="new-service">Add a service</label>
      <input id="new-service" name="service" maxlength="40" autocomplete="off" placeholder="Netflix" required>
      <button type="submit">Add</button>
    </form>
    <h3>Backup</h3>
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
        ? `<div class="banner" role="group" aria-label="Import"><p>${esc(p.name)} holds ${esc(describe(p.journal))}.${p.dropped ? ` ${plural(p.dropped, "entry")} in it could not be read and will be skipped.` : ""} Merge adds what is missing and keeps the newer version of anything in both; it is safe to repeat. Reservice deletes the journal on this device first.</p><div class="actions"><button type="button" class="primary" data-act="merge">Merge</button><button type="button" class="danger" data-act="replace">Reservice</button><button type="button" data-act="import-cancel">Cancel</button></div></div>`
        : ""
    }
    <h3>This device</h3>
    <form data-act="save-label" class="row">
      <label for="device-label">Name</label>
      <input id="device-label" name="label" maxlength="40" value="${esc(device.label)}" autocomplete="off" placeholder="Kitchen iPad">
      <button type="submit">Save</button>
      <span class="muted">Code ${esc(device.id.slice(0, 6))}</span>
    </form>`;
}

const notFound = () => `<h2>Not found</h2><p>${link("", "Back to browse")}.</p>`;

/** @returns {{ title: string, html: string }} */
function route() {
  const [path, query = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const parts = path.split("/").filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  const [a, b] = parts;
  if (!a) return { title: "Browse", html: homeView() };
  if (a === "season") return { title: `Season ${b}`, html: seasonView(Number(b)) };
  if (a === "ep") return { title: BY_ID.get(b)?.title ?? "Not found", html: episodeView(b) };
  if (a === "search") return { title: "Search", html: searchView(parseFilters(new URLSearchParams(query))) };
  // Addresses from before Search took over rankings and tags still work.
  if (a === "tags") return { title: "Search", html: searchView(emptyFilters()) };
  if (a === "tag") return { title: "Search", html: searchView({ ...emptyFilters(), tag: cleanTag(b) }) };
  if (a === "service") return { title: "Search", html: searchView({ ...emptyFilters(), service: cleanService(b) }) };
  if (a === "rankings") return { title: "Search", html: searchView({ ...parseFilters(new URLSearchParams({ season: b ?? "" })), sort: "best", rating: "rated" }) };
  if (a === "calendar") {
    const ym = cleanMonth(b) ?? today(Date.now()).slice(0, 7);
    return { title: "Journal", html: calendarView(ym) };
  }
  if (a === "journal") return { title: "Journal", html: journalView() };
  if (a === "settings" || a === "backup") return { title: "Settings", html: settingsView() };
  return { title: "Not found", html: notFound() };
}

/** Whether the weekly backup reminder shows. */
const backupIsDue = () => backupDue({ hasData: hasData(state.ix), lastBackupAt: lsGet("lastBackupAt"), remindAfter: lsGet("remindAfter"), now: Date.now() });

function render() {
  if (!state.loaded) return;
  const r = route();
  $("view").innerHTML = r.html;
  document.title = `${r.title} – ${SHOW.title}`;
  const first = location.hash.replace(/^#\/?/, "").split(/[/?]/)[0];
  const current = { "": "browse", season: "browse", ep: "browse", tags: "search", tag: "search", service: "search", rankings: "search", calendar: "journal", backup: "settings" }[first] ?? first;
  for (const a of document.querySelectorAll("nav a")) {
    if (a.getAttribute("data-nav") === current) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }

  const now = Date.now();
  const last = lsGet("lastBackupAt");
  $("reminder").hidden = !backupIsDue();
  $("reminder-text").textContent = `Last backup: ${backupAgo(last, now)}. Export now.`;
  $("notice").hidden = !state.notice;
  $("notice").textContent = state.notice;
}

// ---- actions ----

/** @param {string} episode @param {{ tags?: string[] }} change */
async function updateMeta(episode, change) {
  const old = state.journal.metas.find((m) => m.id === episode) ?? null;
  await keep("episodes", [changeMeta(old, episode, change, Date.now(), device.id)]);
}

const ACTIONS = {
  "add-viewing": async (f, form) => {
    const ep = currentEpisode();
    if (!ep) return;
    const data = new FormData(form);
    const service = String(data.get("service") ?? "");
    await keep("viewings", [makeViewing(ep, String(data.get("day") ?? ""), Date.now(), device.id, service === "__new" ? "" : service, Number(data.get("rating")) || null)]);
    state.formService = null;
  },
  "del-viewing": async (el) => {
    const v = state.journal.viewings.find((r) => r.id === el.dataset.id);
    if (v) await keep("viewings", [removed(v, Date.now())]);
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
  "add-service": async (f, form) => {
    addService(String(new FormData(form).get("service") ?? ""));
  },
  "default-service": async (el) => saveSettings({ ...state.settings, defaultService: el.dataset.service ?? "" }),
  "remove-service": async (el) => saveSettings({ ...state.settings, services: state.settings.services.filter((p) => serviceKey(p) !== serviceKey(el.dataset.service ?? "")), defaultService: serviceKey(state.settings.defaultService) === serviceKey(el.dataset.service ?? "") ? "" : state.settings.defaultService }),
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
    const result = await saveBackupFile(name, JSON.stringify(buildBackup(state.journal, device, now, state.settings)));
    if (result === "cancelled") {
      // A share sheet can report a finished save the same way as a cancel, so say how to clear the reminder.
      if (backupIsDue()) state.notice = "Export cancelled. If the file did save, tap Already saved.";
      return;
    }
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
  "reminder-done": async () => {
    lsSet("lastBackupAt", new Date().toISOString());
    state.notice = "Marked as backed up.";
  },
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
    if (!location.hash.startsWith("#/settings")) location.hash = "#/settings";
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
  // Services from both are kept. Merge keeps this device's default service; replace takes the file's.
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
  if (kind === "viewing-rating") {
    act(async () => {
      const v = state.journal.viewings.find((r) => r.id === el.dataset.id);
      const rating = Number(el.value) || null;
      if (v && (v.rating ?? null) !== rating) await keep("viewings", [withRating(v, rating, Date.now())]);
    });
    return;
  }
  if (kind !== "form-service" && kind !== "viewing-service") return;
  act(async () => {
    let value = el.value;
    if (value === "__new") {
      const name = cleanService(prompt("Name of the new service") ?? "");
      if (name) value = addService(name);
      else value = kind === "form-service" ? (state.formService ?? state.settings.defaultService) : (state.journal.viewings.find((r) => r.id === el.dataset.id)?.service ?? "");
    }
    if (kind === "form-service") state.formService = value;
    else {
      const v = state.journal.viewings.find((r) => r.id === el.dataset.id);
      if (v && (v.service ?? "") !== value) await keep("viewings", [withService(v, value, Date.now())]);
    }
  });
});
$("reminder-export").addEventListener("click", () => act(ACTIONS.export));
$("reminder-later").addEventListener("click", () => act(ACTIONS["reminder-later"]));
$("reminder-done").addEventListener("click", () => act(ACTIONS["reminder-done"]));
// Changing a filter updates the address and the results, not the form, so typing is never interrupted.
const onFilters = (ev) => {
  const form = /** @type {HTMLElement} */ (ev.target).closest("form[data-filters]");
  if (!(form instanceof HTMLFormElement)) return;
  const f = parseFilters(new FormData(form));
  const q = filtersQuery(f);
  history.replaceState(null, "", `#/search${q ? `?${q}` : ""}`);
  $("results").innerHTML = resultsHtml(f);
};
view.addEventListener("input", onFilters);
view.addEventListener("change", onFilters);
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

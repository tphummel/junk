import { DEFAULT_RULES, normalizeRules, shortRules } from "../engine/rules.js";
import { HARD_TOTALS, PAIR_CARDS, SOFT_TOTALS, buildStrategy, playerEdge } from "../engine/strategy.js";
import { UPCARDS } from "../engine/ev.js";
import {
  APP, SCHEMA, DEFAULT_BANKROLL, DEFAULT_BET, DEFAULT_HANDS, MOVE_PAST, MOVE_VERB, RANKS, SUITS,
  act, analyze, atRisk, earnings, cardName, deal, finish, flagWhy, isFlagged, legalMoves, money, needsShuffle, newShoe, parseCard, patterns,
  sessionRows, signed, situationLabel, toRecord, total, worstSituations,
} from "./game.js";
import {
  BACKUP_WEEK_MS, backupDue, backupLastText, backupProblem, backupRemindAfter, cleanDeviceId, deviceBackupName, deviceInfo, loadDevice,
  mergeById, saveBackupFile, saveDeviceLabel, DEVICE_LABEL_MAX,
} from "./browser-data.js";

const NAME = "blackjack-practice";
const $ = (id) => document.getElementById(id);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

// ---- storage -------------------------------------------------------------------------------------------
const ls = {
  get(k) { try { return localStorage.getItem(`${NAME}:${k}`); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(`${NAME}:${k}`, v); } catch { /* storage blocked: the page still works */ } },
  del(k) { try { localStorage.removeItem(`${NAME}:${k}`); } catch { /* ignore */ } },
};
const device = loadDevice({
  getItem: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  setItem: (k, v) => { try { localStorage.setItem(k, v); } catch { /* blocked */ } },
}, `${NAME}:`);
const deviceStore = { setItem: (k, v) => { try { localStorage.setItem(k, v); } catch { /* blocked */ } }, removeItem: (k) => { try { localStorage.removeItem(k); } catch { /* blocked */ } } };

/** @type {IDBDatabase | null} */
let db = null;
let saveBroken = false;
function openDb() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(`${NAME}:db`, 1);
      req.onupgradeneeded = () => { for (const n of ["rounds", "sessions"]) if (!req.result.objectStoreNames.contains(n)) req.result.createObjectStore(n, { keyPath: "id" }); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
}
const readAll = (store) => new Promise((resolve) => {
  if (!db) return resolve([]);
  const req = db.transaction(store).objectStore(store).getAll();
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => resolve([]);
});
let writes = Promise.resolve();
/** Saves go through one queue so they land in the order they were made. @param {{ sessions?: any[], rounds?: any[], removeSessions?: string[], removeRounds?: string[], replace?: boolean }} rec */
function persist(rec) {
  writes = writes.then(() => new Promise((resolve) => {
    if (!db) { saveBroken = true; return resolve(); }
    try {
      const tx = db.transaction(["rounds", "sessions"], "readwrite");
      if (rec.replace) for (const n of ["rounds", "sessions"]) tx.objectStore(n).clear();
      for (const r of rec.sessions || []) tx.objectStore("sessions").put(r);
      for (const r of rec.rounds || []) tx.objectStore("rounds").put(r);
      for (const id of rec.removeSessions || []) tx.objectStore("sessions").delete(id);
      for (const id of rec.removeRounds || []) tx.objectStore("rounds").delete(id);
      tx.oncomplete = () => { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); resolve(); };
      tx.onerror = tx.onabort = () => { saveBroken = true; resolve(); };
    } catch { saveBroken = true; resolve(); }
  })).then(() => render());
  return writes;
}

// ---- state ---------------------------------------------------------------------------------------------
/** @type {any[]} */ let sessions = [];
/** @type {any[]} */ let rounds = [];
let scope = "session";
let viewId = null;
/** The hand in play: { r, shoe, flag } or null between hands. */
let play = null;
/** The shoe lives on between hands and is replaced when it is past the cut card. */
let shoe = [];
/** What the last finished hand looked like, kept on screen until the next deal. */
let last = null;
let wanted = { bankroll: DEFAULT_BANKROLL, hands: DEFAULT_HANDS, bet: DEFAULT_BET };
const strategies = new Map();
/** The most common Las Vegas shoe game: 6 decks, dealer hits soft 17, 3:2, double after split, late surrender. */
const rules = () => DEFAULT_RULES;
const strategyFor = (rl) => { const k = JSON.stringify(rl); if (!strategies.has(k)) strategies.set(k, buildStrategy(rl)); return strategies.get(k); };

const openSession = () => sessions.find((s) => !s.endedAt) || null;
const roundsOf = (s) => rounds.filter((r) => r.sessionId === s.id).sort((a, b) => a.at - b.at);
const bankroll = (s) => s.bankroll + roundsOf(s).reduce((a, r) => a + r.net, 0);
const free = () => { const s = openSession(); return s ? bankroll(s) - (play ? atRisk(play.r) : 0) : 0; };
const when = (ms) => new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// ---- playing -------------------------------------------------------------------------------------------
function startSession() {
  const bank = wanted.bankroll; const bet = wanted.bet;
  if (!(bank >= bet && bet >= 1)) return;
  const rl = rules();
  const st = strategyFor(rl);
  const s = {
    id: uid(), at: Date.now(), offset: -new Date().getTimezoneOffset(), deviceId: device.id, bankroll: bank, cap: wanted.hands || null,
    bet, feedback: true, rules: rl, edge: playerEdge(st), updatedAt: Date.now(),
  };
  sessions.push(s);
  last = null;
  persist({ sessions: [s] });
  dealHand();
}

function endSession(why) {
  const s = openSession();
  if (!s || play) return;
  s.endedAt = Date.now(); s.endedWhy = why; s.updatedAt = s.endedAt;
  persist({ sessions: [s] });
}

function dealHand() {
  const s = openSession();
  if (!s || play) return;
  const bet = Math.min(Math.max(1, Math.round(Number(s.bet))), bankroll(s));
  if (bet < 1) return;
  if (!shoe.length || needsShuffle(shoe, s.rules.decks) || shoe.length < 20) shoe = newShoe(s.rules.decks);
  const r = deal(shoe, bet);
  play = { r, flag: false };
  last = null;
  if (r.over) return complete();
  render();
}

function move(m) {
  if (!play) return;
  const s = openSession();
  const st = strategyFor(s.rules);
  const before = play.r.decisions.length;
  act(play.r, m, shoe, s.rules, st, free());
  play.r.decisions[before].shown = true;
  if (play.r.over) complete(); else render();
}

function complete() {
  const s = openSession();
  finish(play.r, shoe, s.rules);
  const number = roundsOf(s).length + 1;
  const rec = toRecord(play.r, { id: uid(), sessionId: s.id, at: Date.now(), offset: -new Date().getTimezoneOffset(), deviceId: device.id, flag: play.flag, number });
  rounds.push(rec);
  last = { rec, round: play.r, feedback: s.feedback };
  play = null;
  const capped = s.cap && number >= s.cap;
  const broke = bankroll(s) < 1;
  if (capped || broke) {
    s.endedAt = Date.now(); s.endedWhy = capped ? "hands" : "broke"; s.updatedAt = s.endedAt;
    persist({ sessions: [s], rounds: [rec] });
  } else persist({ rounds: [rec] });
  if (scope === "session") viewId = s.id;
  render();
}

function setFlag(rec, on) {
  rec.flag = on; rec.updatedAt = Date.now();
  persist({ rounds: [rec] });
}

// ---- rendering -----------------------------------------------------------------------------------------
const isRed = (c) => { const s = Math.floor(c / 13); return s === 1 || s === 2; };
function cardEl(c, hidden = false) {
  const d = document.createElement("div");
  d.className = "card" + (hidden ? " back" : isRed(c) ? " red" : "");
  if (hidden) { d.setAttribute("aria-label", "Dealer's hole card, face down"); d.textContent = "?"; return d; }
  d.setAttribute("aria-label", cardName(c));
  const r = document.createElement("span"); r.textContent = RANKS[c % 13];
  const su = document.createElement("span"); su.className = "s"; su.textContent = SUITS[Math.floor(c / 13)];
  d.append(r, su);
  return d;
}

function renderTable() {
  const box = $("table");
  box.replaceChildren();
  const r = play ? play.r : last ? last.round : null;
  $("table").hidden = !(r || openSession());
  if (!r) return;
  const over = !play;
  const dealer = document.createElement("section");
  dealer.setAttribute("aria-label", "Dealer");
  const dl = document.createElement("h3");
  dl.textContent = over ? `Dealer ${total(r.dealer).total}${total(r.dealer).total > 21 ? ", bust" : ""}` : "Dealer";
  const dc = document.createElement("div"); dc.className = "cards";
  r.dealer.forEach((c, i) => dc.append(cardEl(c, !over && i === 1)));
  dealer.append(dl, dc);
  box.append(dealer);
  r.hands.forEach((h, i) => {
    const sec = document.createElement("section");
    const active = play && i === r.active && !h.done;
    sec.className = "hand" + (active ? " active" : "");
    sec.setAttribute("aria-label", r.hands.length > 1 ? `Your hand ${i + 1}` : "Your hand");
    const t = total(h.cards);
    const label = document.createElement("h3");
    const bits = [r.hands.length > 1 ? `Hand ${i + 1}` : "You", `${t.total > 21 ? "bust" : (t.soft ? "soft " : "") + t.total}`, money(h.bet)];
    if (over && h.result) bits.push(`${h.result}, ${signed(h.net)}`);
    label.textContent = bits.join(" · ");
    const cc = document.createElement("div"); cc.className = "cards";
    h.cards.forEach((c) => cc.append(cardEl(c)));
    sec.append(label, cc);
    box.append(sec);
  });
}

/** Dollars with cents, signed: +$1.20, −$5.00. */
const cents = (n) => `${n < 0 ? "−" : n > 0 ? "+" : ""}$${Math.abs(n).toFixed(2)}`;
/** An expected result for a bet: "+$1.20 (+12.0% of the bet)". `ev` is per $1 bet. */
const expected = (ev, bet) => `${cents(ev * bet)} (${ev >= 0 ? "+" : "−"}${Math.abs(ev * 100).toFixed(1)}% of the bet)`;

/**
 * What the Coach says about one decision: the play the chart makes, what it is expected to return, and, when you
 * chose something else, what yours was expected to return and what the difference cost. Figures are estimates.
 */
function verdictLines(d) {
  const name = situationLabel(d);
  const bet = d.bet || (last ? last.rec.bet : 0);
  const lines = [];
  if (d.ok) {
    lines.push(`${name}: ${MOVE_VERB[d.chosen]} was right.`);
    if (d.evBest !== null && d.evBest !== undefined) lines.push(`Expected return: ${expected(d.evBest, bet)}.`);
    return lines;
  }
  lines.push(`${name}: you ${MOVE_PAST[d.chosen]}; the chart says ${MOVE_VERB[d.best]}.`);
  if (d.evBest !== null && d.evBest !== undefined) lines.push(`Chart play, ${MOVE_VERB[d.best]}: ${expected(d.evBest, bet)}.`);
  if (d.evChosen !== null && d.evChosen !== undefined) lines.push(`Your play, ${MOVE_VERB[d.chosen]}: ${expected(d.evChosen, bet)}.`);
  if (d.cost !== null && d.cost !== undefined) lines.push(`Cost of the mistake: ${money(Math.round(d.cost * bet * 100) / 100)} on average.`);
  return lines;
}

/** A heading with lines under it. `cls` goes on every line. */
function section(title, lines, cls = "") {
  const box = document.createElement("div");
  const h = document.createElement("h3"); h.textContent = title; box.append(h);
  for (const text of lines) {
    const p = document.createElement("p"); p.textContent = text;
    if (cls) p.className = cls;
    box.append(p);
  }
  return box;
}

/** Most decisions explained at once; the rest are in the review list. Keeps the block from growing without limit. */
const MAX_SHOWN = 1;

/**
 * Always the same two sections, Result and Coach, with dashes until there is something to say, so the buttons below
 * do not move between hands. The page reserves the tallest block seen (see #msg in the styles).
 */
function renderMessage() {
  const m = $("msg");
  m.replaceChildren();
  const s = openSession();
  m.hidden = !s && !last;
  if (m.hidden) return;
  if (play) {
    const open = legalMoves(play.r, s.rules, free());
    m.append(section("Your hand", [open.length ? "Choose your play." : "—"], "lead"), section("Coach", ["—"], "ph"));
    return;
  }
  if (!last) {
    m.append(section("Result", ["—"], "ph"), section("Coach", ["—"], "ph"));
    return;
  }
  const { rec } = last;
  const result = [`${signed(rec.net)}.`];
  if (rec.dealerBJ) result.push("Dealer has blackjack.");
  if (rec.missed) result.push("Flagged for review.");
  const done = sessions.find((x) => x.id === rec.sessionId);
  if (done && done.endedAt) result.push(done.endedWhy === "hands" ? `Session over after ${done.cap} hands.` : done.endedWhy === "broke" ? "Out of money. Session over." : "Session ended.");
  const misses = rec.decisions.filter((d) => !d.ok);
  // A missed hand explains its misses; a correct one explains its decisions.
  const explain = misses.length ? misses : rec.decisions;
  const coach = rec.decisions.length === 0 ? ["No decisions on this hand."]
    : [misses.length ? "Incorrect play" : "Correct play", ...explain.slice(0, MAX_SHOWN).flatMap(verdictLines),
      ...(explain.length > MAX_SHOWN ? [`${explain.length - MAX_SHOWN} more in the review list.`] : [])];
  const box = section("Coach", coach, "lead");
  if (rec.decisions.length) {
    // The words already say right or wrong, so the mark is decoration for screen readers.
    const mark = document.createElement("span");
    mark.textContent = misses.length ? "❌ " : "✅ ";
    mark.setAttribute("aria-hidden", "true");
    box.querySelector("p").prepend(mark);
  }
  m.append(section("Result", result, rec.net < 0 ? "loss" : "win"), box);
}

function renderControls() {
  const s = openSession();
  $("setup").hidden = !!s;
  $("playbar").hidden = !s;
  $("flag").disabled = !(play || last);
  const flagged = play ? play.flag : last ? last.rec.flag : false;
  $("flag").checked = flagged;
  if (s) {
    const open = play ? legalMoves(play.r, s.rules, free()) : [];
    for (const mv of ["hit", "stand", "double", "split", "surrender"]) { $(mv).disabled = !open.includes(mv); }
    $("next").disabled = !!play;
    const n = roundsOf(s).length;
    $("count").textContent = s.cap ? `${n} of ${s.cap} hands` : `${n} ${n === 1 ? "hand" : "hands"}`;
    $("bankroll").textContent = money(bankroll(s) - (play ? atRisk(play.r) : 0));
    $("betNow").textContent = money(Math.min(s.bet, bankroll(s)));
    $("rulesNow").textContent = shortRules(s.rules);
    $("endSession").disabled = !!play;
  }
  $("start").disabled = !(wanted.bankroll >= wanted.bet && wanted.bet >= 1);
  $("setupNote").textContent = wanted.bankroll >= wanted.bet ? "" : "The bankroll has to cover at least one bet.";
  $("rulesLine").textContent = "6 decks, dealer hits soft 17, blackjack pays 3:2, double after split, late surrender.";
  $("note").className = saveBroken ? "err" : "muted";
  $("note").textContent = saveBroken ? "This browser is not saving. Stats last until you close the page." : "";
}

const pct = (n) => (n === null || n === undefined ? "n/a" : `${n.toFixed(1)}%`);

function scoped() {
  if (scope === "all") return { recs: rounds, sess: null, label: `All time, ${rounds.length.toLocaleString()} hands, ${sessions.length} ${sessions.length === 1 ? "session" : "sessions"}` };
  const sess = sessions.find((x) => x.id === viewId) || openSession() || sessions.slice().sort((a, b) => b.at - a.at)[0] || null;
  if (!sess) return { recs: [], sess: null, label: "No session yet." };
  return { recs: roundsOf(sess), sess, label: `Session started ${when(sess.at)}${sess.endedAt ? `, ended ${when(sess.endedAt)}` : ", in progress"}` };
}

function renderReport() {
  const { recs, sess, label } = scoped();
  $("scopeSession").setAttribute("aria-pressed", String(scope === "session"));
  $("scopeAll").setAttribute("aria-pressed", String(scope === "all"));
  $("scopeLabel").textContent = label;
  const s = analyze(recs);
  renderEarnings(sess);
  $("report").hidden = !s.hands;
  $("reportEmpty").hidden = s.hands > 0;
  if (!s.hands) return;

  const facts = [
    ["Chart accuracy", pct(s.accuracy)],
    ["Decisions", `${s.right.toLocaleString()} of ${s.decisions.toLocaleString()} right`],
    ["Hands with a miss", `${s.handsWithMiss.toLocaleString()} of ${s.hands.toLocaleString()}`],
    ["Longest right run", s.longest.toLocaleString()],
    ["Value given up", s.evGivenKnown ? money(-s.evGiven) : "$0"],
    ["Net", signed(s.net)],
    ["Wagered", money(s.wagered)],
    ["Flagged", `${s.flagged.toLocaleString()} (${s.flaggedByYou.toLocaleString()} by you)`],
  ];
  if (sess) facts.push([sess.endedAt ? "Ending bankroll" : "Bankroll", `${money(bankroll(sess))} from ${money(sess.bankroll)}`]);
  const dl = $("facts"); dl.replaceChildren();
  for (const [k, v] of facts) {
    const d = document.createElement("div");
    const dt = document.createElement("dt"); dt.textContent = k;
    const dd = document.createElement("dd"); dd.textContent = v;
    d.append(dt, dd); dl.append(d);
  }
  $("verdict").textContent = verdictText(s);

  fill($("byKind"), [["Hard totals", s.byKind.hard], ["Soft totals", s.byKind.soft], ["Pairs", s.byKind.pair]]
    .map(([n, [seen, right]]) => [n, String(seen), seen ? pct((right / seen) * 100) : "n/a"]));
  const order = ["hit", "stand", "double", "split", "surrender"];
  fill($("byBest"), order.filter((k) => s.byBest.has(k)).map((k) => { const [seen, right] = s.byBest.get(k); return [`Chart says ${MOVE_VERB[k]}`, String(seen), pct((right / seen) * 100)]; }));

  const worst = worstSituations(s);
  $("worstBox").hidden = !worst.length;
  fill($("worst"), worst.map((w) => [w.label, `${w.missed} of ${w.seen}`, `${MOVE_PAST[w.chosen]}, not ${MOVE_VERB[w.best]}`, w.cost ? money(-w.cost) : "n/a"]));
  const pat = patterns(s);
  $("patterns").replaceChildren(...pat.map((p) => { const li = document.createElement("li"); li.textContent = `Chose ${MOVE_VERB[p.chosen]} when the chart says ${MOVE_VERB[p.best]}: ${p.count} ${p.count === 1 ? "time" : "times"}`; return li; }));
  $("patternsBox").hidden = !pat.length;
  renderReview(recs);
}

/** Expected against actual earnings, for sessions that are over. */
function renderEarnings(sess) {
  const box = $("earn");
  const done = scope === "all" ? sessions.filter((x) => x.endedAt) : sess && sess.endedAt ? [sess] : [];
  const open = scope === "session" && sess && !sess.endedAt;
  box.hidden = !done.length && !open;
  if (box.hidden) return;
  $("earnNote").textContent = open ? "The earnings analysis appears when this session ends." : "";
  $("earnTable").hidden = !!open;
  $("earnText").textContent = "";
  if (open) return;
  const ids = new Set(done.map((x) => x.id));
  const recs = rounds.filter((r) => ids.has(r.sessionId));
  const e = earnings(recs, (rec) => {
    const x = sessions.find((q) => q.id === rec.sessionId);
    return x ? { rules: x.rules, strategy: strategyFor(x.rules) } : null;
  });
  $("earnTitle").textContent = scope === "all" ? `Expected against actual, ${done.length} completed ${done.length === 1 ? "session" : "sessions"}` : "Expected against actual";
  const rows = [
    [`Perfect strategy on the ${e.hands} hands dealt`, signed(e.perfect)],
    [`Your deviations (${e.deviations} in ${e.deviationHands} ${e.deviationHands === 1 ? "hand" : "hands"})`, e.deviation ? signed(e.deviation) : "$0"],
    ["Expected the way you played", signed(e.asPlayed)],
    ["Actual result", signed(e.actual)],
    ["Actual against expected, as played", signed(e.vsPlayed)],
    ["Actual against perfect strategy", signed(e.vsPerfect)],
  ];
  fill($("earnTable"), rows);
  const swing = Math.round(e.swing);
  $("earnText").textContent = `Deviations cost about ${money(-e.deviation)} of expected earnings. Luck, the gap between what happened and what was expected for your play, was ${signed(e.vsPlayed)}. ` +
    `Over ${e.hands} hands a typical swing is about ${money(swing)} either way, so ${Math.abs(e.vsPlayed) <= swing ? "the result is within normal variance" : e.vsPlayed > 0 ? "you ran well above expectation" : "you ran well below expectation"}.` +
    (e.unknown ? ` ${e.unknown} ${e.unknown === 1 ? "deviation has" : "deviations have"} no cost estimate and ${e.unknown === 1 ? "is" : "are"} not counted.` : "");
}

function verdictText(s) {
  if (s.decisions < 20) return "Play more hands for a reliable read. Under 20 decisions is a small sample.";
  const a = s.accuracy;
  const tier = a >= 98 ? "Excellent. You are playing close to the chart." : a >= 95 ? "Solid. A few spots to tighten." : a >= 90 ? "Decent, but misses are costing you. Work the list below." : "Plenty of room to improve. Drill the situations below.";
  return tier;
}

function fill(table, rows) {
  const body = table.querySelector("tbody"); body.replaceChildren();
  for (const row of rows) {
    const tr = document.createElement("tr");
    for (const c of row) { const td = document.createElement("td"); td.textContent = c; tr.append(td); }
    body.append(tr);
  }
}

function handText(rec) {
  return rec.hands.map((h) => `${h.cards.join(" ")} (${h.result}, ${signed(h.net)})`).join("  |  ");
}

/** The all-time list shows this many flagged hands until "Show all" is pressed. */
const HISTORY_CAP = 20;
let showAllHands = false;

function renderReview(recs) {
  const flagged = recs.filter(isFlagged).sort((a, b) => b.at - a.at);
  // A session is short, so it lists every flagged hand; all time lists the latest few, with a link for the rest.
  const capped = scope === "all" && !showAllHands && flagged.length > HISTORY_CAP;
  const shown = capped ? flagged.slice(0, HISTORY_CAP) : flagged;
  const more = $("reviewMore");
  more.hidden = !(scope === "all" && flagged.length > HISTORY_CAP);
  $("reviewMoreBtn").textContent = capped ? `Show all ${flagged.length.toLocaleString()} flagged hands` : "Show only the latest 20";
  $("reviewMoreBtn").setAttribute("aria-expanded", String(!capped));
  $("reviewBox").hidden = !flagged.length;
  $("reviewCount").textContent = `${flagged.length} flagged ${flagged.length === 1 ? "hand" : "hands"}${capped ? `, latest ${HISTORY_CAP} shown` : ""}`;
  const ol = $("review"); ol.replaceChildren();
  for (const rec of shown) {
    const li = document.createElement("li");
    const head = document.createElement("div"); head.className = "when";
    const why = flagWhy(rec);
    head.textContent = `${when(rec.at)} · hand ${rec.number} · ${why === "both" ? "missed and flagged by you" : why === "yours" ? "flagged by you" : "missed"}`;
    const line = document.createElement("div");
    line.textContent = `Dealer ${rec.dealer.join(" ")}: ${handText(rec)}`;
    li.append(head, line);
    for (const d of rec.decisions) {
      const p = document.createElement("div");
      p.className = d.ok ? "muted" : "miss";
      p.textContent = `${d.cards.join(" ")} vs ${rec.up}: ${d.ok ? `${MOVE_VERB[d.chosen]} (right)` : `${MOVE_VERB[d.chosen]}, chart says ${MOVE_VERB[d.best]}`}`;
      li.append(p);
    }
    const b = document.createElement("button"); b.type = "button";
    b.textContent = rec.flag ? "Remove my flag" : "Flag it myself";
    b.addEventListener("click", () => setFlag(rec, !rec.flag));
    li.append(b);
    ol.append(li);
  }
}

function renderSessions() {
  const rows = sessionRows(sessions, rounds);
  $("sessionsEmpty").hidden = rows.length > 0;
  const ol = $("sessions"); ol.replaceChildren();
  const shown = scoped().sess;
  for (const { session: x, stats: st } of rows.slice(0, 30)) {
    const li = document.createElement("li");
    li.className = "swipe";
    const b = document.createElement("button"); b.type = "button"; b.className = "swiper";
    b.setAttribute("aria-pressed", String(scope === "session" && shown && shown.id === x.id));
    const a = document.createElement("span"); a.textContent = `${when(x.at)}${x.endedAt ? "" : " (in progress)"}`;
    const m = document.createElement("span"); m.className = "muted"; m.textContent = `${st.hands} hands, ${pct(st.accuracy)}`;
    const n = document.createElement("span"); n.className = "net"; n.textContent = signed(st.net);
    b.append(a, m, n);
    b.addEventListener("click", () => {
      if (li.classList.contains("open")) closeSwipe(li);
      else { scope = "session"; viewId = x.id; render(); }
    });
    li.append(b);
    // The session being played can't be deleted until its hand is finished.
    if (!(play && !x.endedAt)) {
      const del = document.createElement("button"); del.type = "button"; del.className = "del"; del.textContent = "Delete session";
      del.tabIndex = -1;
      del.addEventListener("click", () => deleteSession(x, st));
      li.append(del);
      makeSwipeable(li, b);
    }
    ol.append(li);
  }
}

/** How far a row slides to show its Delete button, in pixels. */
const SWIPE_OPEN = 112;
let openRow = null;

function closeSwipe(li) {
  li.classList.remove("open");
  li.firstChild.style.transform = "";
  li.querySelector(".del").tabIndex = -1;
  if (openRow === li) openRow = null;
}

function openSwipe(li) {
  if (openRow && openRow !== li) closeSwipe(openRow);
  li.classList.add("open");
  li.firstChild.style.transform = `translateX(${-SWIPE_OPEN}px)`;
  li.querySelector(".del").tabIndex = 0;
  openRow = li;
}

/** Swipe a session row left to show Delete; swipe right, tap the row or press Escape to hide it again. */
function makeSwipeable(li, row) {
  let startX = 0; let startY = 0; let from = 0; let dragging = false; let moved = false;
  row.addEventListener("pointerdown", (e) => {
    startX = e.clientX; startY = e.clientY; dragging = false; moved = false;
    from = li.classList.contains("open") ? -SWIPE_OPEN : 0;
  });
  row.addEventListener("pointermove", (e) => {
    const dx = e.clientX - startX; const dy = e.clientY - startY;
    if (!dragging) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy)) return;
      dragging = true; moved = true;
      row.setPointerCapture(e.pointerId);
      li.classList.add("dragging");
    }
    row.style.transform = `translateX(${Math.min(0, Math.max(-SWIPE_OPEN, from + dx))}px)`;
  });
  const end = (e) => {
    if (!dragging) return;
    dragging = false;
    li.classList.remove("dragging");
    const x = Math.min(0, Math.max(-SWIPE_OPEN, from + (e.clientX - startX)));
    if (x < -SWIPE_OPEN / 2) openSwipe(li); else closeSwipe(li);
  };
  row.addEventListener("pointerup", end);
  row.addEventListener("pointercancel", end);
  // A drag ends in a click on the row; it must not select the session.
  row.addEventListener("click", (e) => { if (moved) { e.stopImmediatePropagation(); moved = false; } }, true);
  row.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") { e.preventDefault(); openSwipe(li); }
    else if (e.key === "ArrowRight" || e.key === "Escape") closeSwipe(li);
  });
}

function deleteSession(x, st) {
  if (!confirm(`Delete the session started ${when(x.at)}, with its ${st.hands} hands? This can't be undone.`)) return;
  const ids = rounds.filter((r) => r.sessionId === x.id).map((r) => r.id);
  sessions = sessions.filter((s) => s.id !== x.id);
  rounds = rounds.filter((r) => r.sessionId !== x.id);
  if (viewId === x.id) viewId = null;
  openRow = null;
  if (last && last.rec.sessionId === x.id) last = null;
  persist({ removeSessions: [x.id], removeRounds: ids });
}

// ---- backup --------------------------------------------------------------------------------------------
function renderBackup() {
  const now = Date.now();
  const lastAt = ls.get("lastBackupAt");
  $("lastBackup").textContent = `Last backup: ${backupLastText(lastAt, now)}`;
  $("banner").hidden = !!openSession() || !backupDue({ hasData: rounds.length > 0, lastBackupAt: lastAt, remindAfter: ls.get("remindAfter"), now });
  $("bannerText").textContent = `Last backup: ${backupLastText(lastAt, now)}. Export now.`;
  const lab = $("deviceLabel");
  if (document.activeElement !== lab) lab.value = device.label;
  $("deviceCode").textContent = `Device code ${device.id.slice(0, 6)}`;
  $("merge").disabled = $("replace").disabled = !!play;
}

function exportData() {
  return JSON.stringify({
    app: APP, schema: SCHEMA, exportedAt: new Date().toISOString(), device: deviceInfo(device), settings: {},
    sessions, rounds,
  }, null, 1);
}

async function doExport() {
  const name = deviceBackupName(APP, new Date().toISOString().slice(0, 10), device);
  const how = await saveBackupFile(name, exportData());
  if (how !== "cancelled") { ls.set("lastBackupAt", new Date().toISOString()); ls.del("remindAfter"); }
  render();
}

function cleanSession(s) {
  if (!s || typeof s !== "object" || typeof s.id !== "string" || !Number.isFinite(s.at)) return null;
  const out = { ...s, rules: normalizeRules(s.rules || {}) };
  out.bankroll = Number(s.bankroll) > 0 ? Number(s.bankroll) : DEFAULT_BANKROLL;
  out.bet = Number(s.bet) > 0 ? Number(s.bet) : DEFAULT_BET;
  out.edge = Number.isFinite(s.edge) ? s.edge : 0;
  out.cap = Number(s.cap) > 0 ? Math.round(Number(s.cap)) : null;
  out.deviceId = cleanDeviceId(s.deviceId);
  out.updatedAt = Number.isFinite(s.updatedAt) ? s.updatedAt : s.at;
  if (!out.deviceId) delete out.deviceId;
  return out;
}
function cleanRound(r) {
  if (!r || typeof r !== "object" || typeof r.id !== "string" || typeof r.sessionId !== "string" || !Number.isFinite(r.at) || !Array.isArray(r.hands) || !Array.isArray(r.decisions)) return null;
  if (![...r.dealer || [], ...r.hands.flatMap((h) => h.cards || [])].every((c) => parseCard(c) >= 0)) return null;
  const out = { ...r, flag: !!r.flag, missed: r.decisions.some((d) => !d.ok), updatedAt: Number.isFinite(r.updatedAt) ? r.updatedAt : r.at };
  out.deviceId = cleanDeviceId(r.deviceId);
  if (!out.deviceId) delete out.deviceId;
  return out;
}

async function doImport(replace) {
  const file = $("file").files[0];
  const msg = $("importMsg"); msg.className = "muted";
  if (!file) { msg.textContent = "Choose a backup file first."; return; }
  let data;
  try { data = JSON.parse(await file.text()); } catch { msg.className = "err"; msg.textContent = "That file is not a backup."; return; }
  const problem = backupProblem(data, APP, SCHEMA, { label: "blackjack practice" });
  if (problem) { msg.className = "err"; msg.textContent = problem; return; }
  const inS = (Array.isArray(data.sessions) ? data.sessions : []).map(cleanSession).filter(Boolean);
  const inR = (Array.isArray(data.rounds) ? data.rounds : []).map(cleanRound).filter(Boolean);
  if (replace) {
    if (!confirm(`Replace the ${rounds.length} hands on this device with the ${inR.length} in the file? Export first if you want to keep them.`)) return;
    sessions = inS; rounds = inR; last = null; viewId = null;
    persist({ replace: true, sessions, rounds });
    ls.set("lastBackupAt", new Date().toISOString());
    msg.textContent = `Replaced with ${inR.length} hands in ${inS.length} sessions.`;
  } else {
    const later = (a, b) => (a.updatedAt || 0) > (b.updatedAt || 0);
    const ms = mergeById(sessions, inS, later); const mr = mergeById(rounds, inR, later);
    sessions = ms.items; rounds = mr.items;
    persist({ sessions: inS, rounds: inR });
    msg.textContent = `Added ${mr.added} hands and ${ms.added} sessions; ${mr.kept} hands were already here.`;
  }
  $("file").value = "";
  render();
}

// ---- wiring --------------------------------------------------------------------------------------------
// ---- strategy guide ------------------------------------------------------------------------------------
const upLabel = (u) => (u === 11 ? "A" : String(u));
function groupRows(keys, table, label, merge = true) {
  const out = [];
  for (const k of keys) {
    const sig = UPCARDS.map((u) => table[k][u].code).join();
    const last = out[out.length - 1];
    if (merge && last && last.sig === sig) last.keys.push(k); else out.push({ sig, keys: [k] });
  }
  return out.map((g) => ({ ...g, label: label(g.keys[0], g.keys[g.keys.length - 1]) }));
}
function guideTable(title, keys, table, label, merge = true) {
  const head = UPCARDS.map((u) => `<th scope="col">${upLabel(u)}</th>`).join("");
  const rows = groupRows(keys, table, label, merge).map((g) => {
    const cells = UPCARDS.map((u) => {
      const code = table[g.keys[0]][u].code;
      return `<td class="${code}">${code[0]}${code.length > 1 ? `<small>${code.slice(1)}</small>` : ""}</td>`;
    }).join("");
    return `<tr><th scope="row">${g.label}</th>${cells}</tr>`;
  }).join("");
  return `<table class="chart"><caption>${title}</caption><thead><tr><th scope="col"></th>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}
/** The chart for the table being played, drawn the first time the guide is opened. */
function renderGuide() {
  const box = $("guideBody");
  if (box.dataset.done) return;
  box.dataset.done = "1";
  const st = strategyFor(rules());
  const card = (c) => (c === 11 ? "A" : String(c));
  const hard = (a, b) => (a === b ? (b === 17 ? "17+" : String(a)) : `${a}–${b === 17 ? "17+" : b}`);
  const soft = (a, b) => (a === b ? `A,${a - 11}` : `A,${a - 11}–A,${b - 11}`);
  box.innerHTML = `<p class="muted">Dealer upcard across, your hand down. ${shortRules(rules())}.</p>
    <div class="charts">${guideTable("Hard totals", HARD_TOTALS, st.hard, hard)}${guideTable("Soft totals", SOFT_TOTALS, st.soft, soft)}${guideTable("Pairs", PAIR_CARDS, st.pairs, (a) => `${card(a)},${card(a)}`, false)}</div>
    <ul class="key">
      <li><b class="k S">S</b> stand</li><li><b class="k H">H</b> hit</li>
      <li><b class="k D">D</b> double, else hit</li><li><b class="k Ds">Ds</b> double, else stand</li>
      <li><b class="k P">P</b> split</li><li><b class="k Rh">R</b> surrender; the letter after it is the play if surrender is not open</li>
    </ul>
    <p class="muted">With three or more cards you cannot double, split or surrender: D means hit, Ds means stand. Never take insurance.</p>`;
}

function render() {
  renderTable(); renderMessage(); renderControls(); renderReport(); renderSessions(); renderBackup();
}

function readSetup() {
  const num = (id) => { const v = $(id).value.trim(); return v === "" ? null : Number(v); };
  wanted.bankroll = num("wantBank") ?? 0;
  wanted.hands = num("wantHands");
  wanted.bet = num("wantBet") ?? 0;
}

async function init() {
  $("wantBank").value = wanted.bankroll ?? ""; $("wantHands").value = wanted.hands ?? ""; $("wantBet").value = wanted.bet ?? "";
  for (const id of ["wantBank", "wantHands", "wantBet"]) $(id).addEventListener("input", () => { readSetup(); renderControls(); });
  $("start").addEventListener("click", startSession);
  $("next").addEventListener("click", dealHand);
  for (const mv of ["hit", "stand", "double", "split", "surrender"]) $(mv).addEventListener("click", () => move(mv));
  $("flag").addEventListener("change", () => {
    if (play) play.flag = $("flag").checked;
    else if (last) setFlag(last.rec, $("flag").checked);
    render();
  });
  $("guide").addEventListener("toggle", () => { if ($("guide").open) renderGuide(); });
  $("endSession").addEventListener("click", () => endSession("ended"));
  $("scopeSession").addEventListener("click", () => { scope = "session"; render(); });
  $("scopeAll").addEventListener("click", () => { scope = "all"; render(); });
  $("reviewMoreBtn").addEventListener("click", () => { showAllHands = !showAllHands; render(); });
  $("export").addEventListener("click", doExport);
  $("bannerExport").addEventListener("click", doExport);
  $("bannerLater").addEventListener("click", () => { ls.set("remindAfter", backupRemindAfter(Date.now())); render(); });
  $("merge").addEventListener("click", () => doImport(false));
  $("replace").addEventListener("click", () => doImport(true));
  $("deviceLabel").maxLength = DEVICE_LABEL_MAX;
  $("deviceLabel").addEventListener("change", () => { saveDeviceLabel(deviceStore, `${NAME}:`, device, $("deviceLabel").value); render(); });
  addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey) return;
    const keys = { h: "hit", s: "stand", d: "double", p: "split", r: "surrender" };
    if (play && keys[e.key]) { const b = $(keys[e.key]); if (!b.disabled) move(keys[e.key]); }
  });

  db = await openDb();
  sessions = await readAll("sessions");
  rounds = await readAll("rounds");
  // A session left open from an earlier visit continues; a hand that was in play is not kept.
  viewId = (openSession() || sessions.slice().sort((a, b) => b.at - a.at)[0] || {}).id ?? null;
  render();
}
init();

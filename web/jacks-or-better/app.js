import {
  HANDS, EXPECTED, MIN_BET, MAX_BET, BUY_IN, SUITS, RANKS, APP, SCHEMA,
  handInfo, evaluate, payout, computeStats, parseBackup, mergeById, mergeSessions, activeSession, sessionRows, planDeal, endCurrent, endIfStale,
  shownSession, scopeHands, upsertById, newRound, finishRound, roundToJson, roundFromJson,
  startsSession, cardName, heldFromMask, heldMask, parseCap, parseBankroll, endIfFull, sessionHandCount, sessionBuyIns, assignBuyIns, flaggedHands, removeSession,
} from '/jacks-or-better/game.js';
import { PLAYS, judge, playInfo, coachStats, missedHands, reviewHands, describeHold, lossText, holdReturn, perCoin, sessionWorth, worthKnown, worthSummary, nextBest } from '/jacks-or-better/coach.js';

/** Prefix for this page's localStorage keys and database name. It predates the page's move to /jacks-or-better/ and stays so saved hands are found. */
const NAME = 'video-poker';
const $ = (id) => document.getElementById(id);

/** @type {import('/jacks-or-better/game.js').Hand[]} */
let hands = [];
/** @type {import('/jacks-or-better/game.js').BuyIn[]} */
let buyIns = [];
/** @type {import('/jacks-or-better/game.js').Session[]} */
let sessions = [];
/** Which hands the stats cover: all of them, or one session (the one picked in `viewId`, else the open one). */
let scope = 'session';
let viewId = null;
let bet = MAX_BET;
/** The hand in play: dealt cards, the rest of the deck, which cards are held. Null between hands. */
let round = null;
/** What the last finished hand looked like, kept on screen until the next deal. */
let last = null;
let saveBroken = false;
/** Whether the next session starts with the coach on. Only changeable before a session starts. */
let coachWanted = false;
/** The hand limit the next session starts with, or null for none. Only changeable before a session starts. */
let capWanted = null;
/** The bankroll the next session starts with, or null for none. Only changeable before a session starts. */
let bankrollWanted = BUY_IN;
/** Whether the next deal opens a new session. Refreshed at the top of each render, since it depends on the clock. */
let startsNow = true;
const refreshStarts = () => { startsNow = startsSession(sessions, hands, Date.now()); };

const money = (n) => (n < 0 ? '−' : '') + '$' + Math.abs(n).toLocaleString();
const signed = (n) => (n > 0 ? '+' : '') + money(n);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const offset = () => -new Date().getTimezoneOffset();

// ---- storage -------------------------------------------------------------------------------

const ls = {
  get(k) { try { return localStorage.getItem(`${NAME}:${k}`); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(`${NAME}:${k}`, v); } catch { /* storage blocked: the page still works */ } },
  del(k) { try { localStorage.removeItem(`${NAME}:${k}`); } catch { /* ignore */ } },
};

/** @type {IDBDatabase | null} */
let db = null;
function openDb() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(`${NAME}:db`, 2);
      req.onupgradeneeded = () => {
        const names = req.result.objectStoreNames;
        for (const n of ['hands', 'buyins', 'sessions']) if (!names.contains(n)) req.result.createObjectStore(n, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
}
const done = (tx) => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });
const readAll = (store) => new Promise((resolve) => {
  if (!db) return resolve([]);
  const req = db.transaction(store).objectStore(store).getAll();
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => resolve([]);
});
/** Saves go through one queue so they reach the database in the order they were made. */
let writes = Promise.resolve();
function persist(records, replace = false) {
  writes = writes.then(async () => {
    if (!db) { saveBroken = true; return; }
    try {
      const tx = db.transaction(['hands', 'buyins', 'sessions'], 'readwrite');
      if (replace) for (const n of ['hands', 'buyins', 'sessions']) tx.objectStore(n).clear();
      for (const r of records.sessions || []) tx.objectStore('sessions').put(r);
      for (const r of records.hands || []) tx.objectStore('hands').put(r);
      for (const r of records.buyIns || []) tx.objectStore('buyins').put(r);
      const rm = records.remove;
      if (rm) {
        for (const id of rm.sessions) tx.objectStore('sessions').delete(id);
        for (const id of rm.hands) tx.objectStore('hands').delete(id);
        for (const id of rm.buyIns) tx.objectStore('buyins').delete(id);
      }
      await done(tx);
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    } catch { saveBroken = true; }
  });
  return writes;
}

// ---- state changes -------------------------------------------------------------------------

// ---- what sessions were worth ---------------------------------------------------------------

/** Ended sessions being scored now, by id. */
const scoring = new Set();
let worker = null;
let workerFailed = false;

/** A session's worth has arrived: save it on the session, so it is scored once and travels in backups. */
function gotWorth(id, worth) {
  scoring.delete(id);
  const s = sessions.find((x) => x.id === id);
  if (!s || !s.endedAt) return Promise.resolve();
  const saved = { ...s, worth, updatedAt: Date.now() };
  return commit(() => { sessions = upsertById(sessions, [saved]); }, { records: { sessions: [saved] } });
}

/** Score one session without a worker: the page waits while it runs. */
function scoreHere(id, list) {
  setTimeout(() => gotWorth(id, sessionWorth(list)), 0);
}

/** Start scoring every ended session that has not been, newest first. Safe to call on every redraw. */
function wantWorth() {
  for (const { id, list } of derived().unscored) {
    if (scoring.has(id)) continue;
    scoring.add(id);
    if (!worker && !workerFailed) {
      try {
        worker = new Worker('/jacks-or-better/ev-worker.js', { type: 'module' });
        worker.onmessage = (e) => gotWorth(e.data.id, e.data.worth);
        worker.onerror = () => { workerFailed = true; worker = null; scoring.clear(); render(); }; // render scores them here instead
      } catch { workerFailed = true; }
    }
    if (worker) worker.postMessage({ id, hands: list.map((h) => ({ dealt: h.dealt, held: h.held, bet: h.bet, coach: h.coach })) });
    else scoreHere(id, list);
  }
}

/** Ended sessions with hands that have not been scored, newest first, with their hands. */
function unscoredSessions() {
  const by = new Map();
  for (const h of hands) by.set(h.sessionId, [...(by.get(h.sessionId) || []), h]);
  return sessions.filter((x) => x.endedAt && !worthKnown(x, (by.get(x.id) || []).length))
    .sort((p, q) => q.at - p.at).map((x) => ({ id: x.id, list: by.get(x.id) }));
}

/** Bumped whenever hands, buy-ins or sessions change, so `derived()` knows to recompute. */
let rev = 0;
let memo = null;

/**
 * Everything the page shows that comes from the records, computed once per change and shared by
 * every render function.
 */
function derived() {
  const key = `${rev}|${scope}|${viewId}`;
  if (memo && memo.key === key) return memo;
  const all = computeStats(hands, buyIns);
  const shown = shownSession(sessions, viewId);
  const inView = scopeHands(hands, scope, shown);
  const open = activeSession(sessions);
  const openBuys = open ? sessionBuyIns(open, buyIns) : [];
  memo = {
    key, all, shown, inView,
    view: scope === 'all' ? all : computeStats(inView, shown ? sessionBuyIns(shown, buyIns) : []),
    coach: coachStats(inView),
    worth: worthSummary(scope === 'all' ? sessions : shown ? [shown] : [], scope === 'all' ? hands : inView),
    unscored: unscoredSessions(),
    review: reviewHands(missedHands(inView), flaggedHands(inView)),
    rows: sessionRows(sessions, hands),
    open,
    openCount: open ? sessionHandCount(open, hands) : 0,
    // The open session's money (starting bankroll, anything added, and what it has won or lost) and what it started with.
    openMoney: open ? computeStats(hands.filter((h) => h.sessionId === open.id), openBuys).balance : 0,
    openStart: openBuys.length ? openBuys[0].amount : BUY_IN,
  };
  return memo;
}

/**
 * Money available to bet. Each session has its own: what it started with, plus anything added, plus what it has won
 * or lost. The coins on a hand in play are already out of it. Before a session starts it is the bankroll chosen for it.
 */
function balance() {
  const { openMoney } = derived();
  if (round) return openMoney - round.bet;
  return startsNow ? (bankrollWanted ?? 0) : openMoney;
}

/**
 * The only way state changes: `mutate` updates the in-memory state, the page redraws from it, and
 * then `records` (if any) are saved. Pass `dataChanged` when hands, buy-ins or sessions changed.
 * Resolves once the save has finished.
 */
async function commit(mutate, { records = null, replace = false, dataChanged = !!records } = {}) {
  mutate();
  if (dataChanged) rev++;
  if (round) ls.set('pending', roundToJson(round)); else ls.del('pending');
  const hadError = saveBroken;
  render();
  if (records) {
    await persist(records, replace);
    if (saveBroken !== hadError) render();
  }
}

// ---- rendering -----------------------------------------------------------------------------

const isRed = (c) => { const s = Math.floor(c / 13); return s === 1 || s === 2; };

function cardLabel(c) { return `${RANKS[c % 13]} of ${['clubs', 'diamonds', 'hearts', 'spades'][Math.floor(c / 13)]}`; }

function renderCards() {
  const box = $('cards');
  box.replaceChildren();
  const shown = round ? round.hand : last ? last.final : null;
  const held = round ? round.held : last ? last.held : null;
  for (let i = 0; i < 5; i++) {
    const slot = document.createElement('div');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'card';
    const tag = document.createElement('div');
    tag.className = 'tag';
    if (shown) {
      const c = shown[i];
      b.classList.toggle('red', isRed(c));
      const r = document.createElement('span'); r.textContent = RANKS[c % 13];
      const s = document.createElement('span'); s.className = 's'; s.textContent = SUITS[Math.floor(c / 13)];
      b.append(r, s);
      const isHeld = held[i];
      slot.className = 'slot' + (isHeld ? ' held' : '');
      b.setAttribute('aria-label', `${cardLabel(c)}${isHeld ? ', held' : ''}`);
      b.setAttribute('aria-pressed', String(isHeld));
      b.disabled = !round;
      if (round) b.addEventListener('click', () => toggle(i));
      tag.textContent = isHeld ? 'Held' : '';
    } else {
      slot.className = 'slot';
      b.classList.add('empty');
      b.disabled = true;
      b.setAttribute('aria-label', 'No card yet');
    }
    slot.append(b, tag);
    box.append(slot);
  }
}

/** The winning hand to light up: the dealt hand while in play, else the last finished hand. */
function shownRank() {
  if (round) return evaluate(round.hand);
  return last ? last.rank : null;
}

function renderPay() {
  const body = $('pay').querySelector('tbody');
  const head = $('pay').querySelectorAll('thead th');
  head.forEach((th, i) => th.classList.toggle('bet', i === bet));
  if (!body.children.length) {
    for (const h of HANDS.filter((x) => x.pay > 0)) {
      const tr = document.createElement('tr');
      tr.dataset.key = h.key;
      const name = document.createElement('td'); name.textContent = h.name; tr.append(name);
      for (let c = 1; c <= MAX_BET; c++) {
        const td = document.createElement('td'); td.textContent = payout(h.key, c).toLocaleString(); tr.append(td);
      }
      body.append(tr);
    }
  }
  for (const tr of body.children) {
    tr.children[bet].classList.add('bet');
    for (let c = 1; c <= MAX_BET; c++) if (c !== bet) tr.children[c].classList.remove('bet');
    tr.classList.toggle('won', shownRank() === tr.dataset.key);
  }
}

function renderBets() {
  const box = $('bets');
  if (!box.children.length) {
    for (let n = MIN_BET; n <= MAX_BET; n++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = String(n);
      b.setAttribute('aria-label', `Bet $${n}`);
      b.addEventListener('click', () => commit(() => { bet = n; ls.set('bet', String(n)); }));
      box.append(b);
    }
  }
  const bal = balance();
  [...box.children].forEach((b, i) => {
    b.setAttribute('aria-pressed', String(bet === i + 1));
    b.disabled = !!round || i + 1 > Math.max(bal, 1);
  });
}

function renderControls() {
  const bal = balance();
  $('balance').textContent = money(bal);
  const broke = !round && bal < MIN_BET;
  $('main').textContent = round ? 'Draw' : startsNow ? 'Start session' : 'Deal';
  $('main').disabled = broke;
  $('max').hidden = !!round || startsNow;
  $('flagBox').hidden = !round;
  $('flag').checked = !!(round && round.flag);
  $('max').disabled = bal < MIN_BET;
  $('max').textContent = `Bet $${Math.min(MAX_BET, Math.max(bal, MIN_BET))} and deal`;
  const { open: cur, openStart } = derived();
  $('buyin').hidden = !!round || startsNow || !cur || bal >= MAX_BET;
  $('buyin').textContent = `Add $${openStart.toLocaleString()}`;
  $('merge').disabled = $('replace').disabled = !!round;
  renderCoach();
  renderHandCount();
  $('note').className = saveBroken ? 'err' : 'muted';
  $('note').textContent = saveBroken ? 'This browser is not saving. Stats last until you close the page.' : '';
}

/** The coach switch and hand limit are open only before a session starts; after that they show what the session chose. */
function renderCoach() {
  const open = !round && startsNow;
  const cur = derived().open;
  const on = open ? coachWanted : !!(cur && cur.coach);
  $('coach').checked = on;
  $('coach').disabled = !open;
  const cap = $('cap');
  cap.disabled = !open;
  if (!open) cap.value = cur && cur.cap ? String(cur.cap) : '';
  else if (document.activeElement !== cap) cap.value = capWanted === null ? '' : String(capWanted); // leave it alone while typing
  const bank = $('bankroll');
  bank.disabled = !open;
  if (!open) bank.value = cur ? String(derived().openStart) : '';
  else if (document.activeElement !== bank) bank.value = bankrollWanted === null ? '' : String(bankrollWanted);
  $('coachNote').textContent = open ? '' : 'Set for this session. End the session to change it.';
}

/** Hands played in the session, beside the deal buttons. Before a session starts it shows the one about to begin. */
function renderHandCount() {
  const { open: cur, openCount } = derived();
  const next = round || !startsNow ? cur : null;
  const n = next ? openCount : 0;
  const cap = next ? next.cap : capWanted;
  $('handCount').textContent = cap ? `${n} of ${cap.toLocaleString()} hands` : `${n} ${n === 1 ? 'hand' : 'hands'}`;
}

/** Why the next deal cannot happen, in a sentence, or an empty string when it can. */
function dealBlocked() {
  if (round) return '';
  if (startsNow) return bankrollWanted === null ? 'Enter a starting bankroll to start a session.' : '';
  return derived().open && balance() < MIN_BET ? 'Out of money: add more or end the session.' : '';
}

/** A block of lines under a heading (or none). The first line takes `cls`; `all` puts `cls` on every line. */
function section(title, lines, cls = '', all = false) {
  const box = document.createElement('div');
  if (title) { const h = document.createElement('h3'); h.textContent = title; box.append(h); }
  lines.forEach((text, i) => {
    const p = document.createElement('p');
    p.textContent = text;
    if (cls && (all || i === 0)) p.className = cls;
    box.append(p);
  });
  return box;
}

/** What the Coach section shows before there is a verdict, so the block keeps its shape. */
const COACH_PLACEHOLDER = ['Play: —', 'Return: —', 'Next best: —', 'Difference: —'];

/**
 * The result of the last hand and the coach's verdict, always in the same two sections so the block does not change
 * size: placeholders stand in until there is something to show.
 */
function renderMessage() {
  const m = $('msg');
  m.replaceChildren();
  const open = derived().open;
  const coachOn = round ? !!round.coach : last ? !!last.coach : open ? !!open.coach : coachWanted;
  m.classList.toggle('withCoach', coachOn);
  if (round) {
    const r = evaluate(round.hand);
    m.append(section('Your hand', [r === 'none' ? 'Tap the cards to keep, then draw.' : `Dealt ${handInfo(r).name.toLowerCase()}. Tap the cards to keep, then draw.`], 'lead'));
  } else if (last) {
    const h = handInfo(last.rank);
    const result = last.won > 0 ? [`${h.name}. Paid ${money(last.won)}.`] : [`No win. Lost ${money(last.bet)}.`];
    if (last.flag) result.push('Flagged for review.');
    if (last.capped) result.push(`Session over after ${last.capped.toLocaleString()} hands.`);
    if (dealBlocked()) result.push(dealBlocked());
    const box = section('Result', result, last.won > 0 ? 'win' : 'loss');
    m.append(box);
  } else {
    const blocked = dealBlocked();
    m.append(blocked ? section('Result', [blocked], 'lead') : section('Result', ['—'], 'ph'));
  }
  if (!coachOn) return;
  if (!round && last && last.coach) {
    const box = section('Coach', coachLines(last), 'lead');
    if (last.coach.ok) {
      const mark = document.createElement('span');
      mark.textContent = '✅ ';
      mark.setAttribute('aria-hidden', 'true'); // the line already says "Right play"
      box.querySelector('p').prepend(mark);
    }
    m.append(box);
  } else m.append(section('Coach', COACH_PLACEHOLDER, 'ph', true));
}

/** A play name inside a sentence: "High pair" becomes "high pair", but "A only" and "4 to a flush" keep their card letters and numbers. */
const inline = (name) => name.replace(/^([A-Z])([a-z]+)/, (_, f, rest) => f.toLowerCase() + rest);

const runnerUps = new Map();
/** The next best hold for a hand just played, worked out once. */
function runnerUp(hand) {
  // The hand just played carries its hold as a list of true and false; a saved one as a number.
  const mask = Array.isArray(hand.held) ? heldMask(hand.held) : hand.held;
  if (!runnerUps.has(hand.id)) runnerUps.set(hand.id, nextBest(hand.dealt, mask));
  return runnerUps.get(hand.id);
}

/** The coach's verdict on the hand that just finished, one fact to a line. */
function coachLines(hand) {
  const c = hand.coach;
  const name = playInfo(c.play).name;
  const lines = [];
  if (c.ok) {
    lines.push(`Right play: ${inline(name)}`);
    if (c.ev !== undefined) lines.push(`Return: ${perCoin(c.ev)}`);
    const next = c.ev === undefined ? null : runnerUp(hand);
    if (!next && c.ev !== undefined) lines.push('Next best: nothing else on the list');
    if (next) {
      lines.push(`Next best: ${inline(playInfo(next.play).name)}, ${perCoin(next.ev)}`);
      const gap = c.ev - next.ev;
      if (gap >= 0.005) lines.push(`Yours is ${gap.toFixed(2)} better per coin, ${(gap * hand.bet).toFixed(2)} better on this ${hand.bet}-coin bet.`);
      else if (gap > -0.005) lines.push('Yours is about the same return.');
    }
  } else {
    lines.push(`Better play: hold ${describeHold(hand.dealt, c.best, cardName)}`);
    lines.push(c.bestEv === undefined ? name : `${name}: ${perCoin(c.bestEv)}`);
    if (c.ev !== undefined) lines.push(`Your hold: ${perCoin(c.ev)}`);
    const cost = lossText(c.loss, hand.bet);
    if (cost) lines.push(cost);
  }
  // A rare exception: the strategy list is what to learn, and this is only a note.
  if (c.alt) lines.push(`Rare exception: on these cards ${inline(playInfo(c.alt).name)} is slightly better than the list play.`);
  return lines;
}

const when = (ms) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function length(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

function renderSessions() {
  const { open: cur, shown: sh, rows } = derived();
  $('scopeSession').setAttribute('aria-pressed', String(scope === 'session'));
  $('scopeAll').setAttribute('aria-pressed', String(scope === 'all'));
  $('endSession').disabled = !cur || !!round;
  $('scopeLabel').textContent = scope === 'all' ? `All time, ${hands.length.toLocaleString()} hands`
    : sh ? `Session started ${when(sh.at)}${sh.endedAt ? `, ended ${when(sh.endedAt)}` : ', in progress'}${sh.coach ? ', coach on' : ''}${sh.cap ? `, ${sh.cap.toLocaleString()} hand limit` : ''}`
    : 'No session yet. A session starts with your first deal.';
  const ol = $('sessions');
  ol.replaceChildren();
  $('sessionsEmpty').hidden = rows.length > 0;
  for (const { session: x, stats: st } of rows.slice(0, 30)) {
    const li = document.createElement('li');
    li.className = 'swipe';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swiper';
    b.setAttribute('aria-pressed', String(scope === 'session' && sh && sh.id === x.id));
    const l = document.createElement('span');
    l.textContent = `${when(x.at)}${x.endedAt ? '' : ' (in progress)'}`;
    const m = document.createElement('span');
    m.className = 'muted';
    m.textContent = `${st.hands} hands, ${length(st.ms)}`;
    const n = document.createElement('span');
    n.className = 'net';
    n.textContent = signed(st.net);
    b.append(l, m, n);
    b.addEventListener('click', () => {
      if (li.classList.contains('open')) closeSwipe(li);
      else commit(() => { scope = 'session'; viewId = x.id; });
    });
    li.append(b);
    // A hand in play belongs to its session, so that session can't be deleted until the hand is drawn.
    if (!(round && round.sessionId === x.id)) {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'del';
      del.textContent = 'Delete session';
      del.tabIndex = -1;
      del.addEventListener('click', () => deleteSession(x, st));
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
  li.classList.remove('open');
  li.firstChild.style.transform = '';
  li.querySelector('.del').tabIndex = -1;
  if (openRow === li) openRow = null;
}

function openSwipe(li) {
  if (openRow && openRow !== li) closeSwipe(openRow);
  li.classList.add('open');
  li.firstChild.style.transform = `translateX(${-SWIPE_OPEN}px)`;
  li.querySelector('.del').tabIndex = 0;
  openRow = li;
}

/** Swipe a session row left to show Delete; swipe right, tap the row or press Escape to hide it again. */
function makeSwipeable(li, row) {
  let startX = 0; let startY = 0; let from = 0; let dragging = false; let moved = false;
  row.addEventListener('pointerdown', (e) => {
    startX = e.clientX; startY = e.clientY; dragging = false; moved = false;
    from = li.classList.contains('open') ? -SWIPE_OPEN : 0;
  });
  row.addEventListener('pointermove', (e) => {
    const dx = e.clientX - startX; const dy = e.clientY - startY;
    if (!dragging) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy)) return;
      dragging = true; moved = true;
      row.setPointerCapture(e.pointerId);
      li.classList.add('dragging');
    }
    row.style.transform = `translateX(${Math.min(0, Math.max(-SWIPE_OPEN, from + dx))}px)`;
  });
  const end = (e) => {
    if (!dragging) return;
    dragging = false;
    li.classList.remove('dragging');
    const x = Math.min(0, Math.max(-SWIPE_OPEN, from + (e.clientX - startX)));
    if (x < -SWIPE_OPEN / 2) openSwipe(li); else closeSwipe(li);
  };
  row.addEventListener('pointerup', end);
  row.addEventListener('pointercancel', end);
  // A drag ends in a click on the row; it must not select the session.
  row.addEventListener('click', (e) => { if (moved) { e.stopImmediatePropagation(); moved = false; } }, true);
  row.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); openSwipe(li); }
    else if (e.key === 'ArrowRight' || e.key === 'Escape') closeSwipe(li);
  });
}

/** Ask, then delete a session with its hands and buy-ins. */
function deleteSession(x, st) {
  if (round && round.sessionId === x.id) return;
  const text = `Delete the session started ${when(x.at)}, with its ${st.hands} hands (${signed(st.net)})? This can't be undone.`;
  if (!confirm(text)) return;
  const out = removeSession(sessions, hands, buyIns, x.id);
  commit(() => {
    sessions = out.sessions; hands = out.hands; buyIns = out.buyIns;
    if (viewId === x.id) viewId = null;
    if (openRow) openRow = null;
  }, { records: { remove: out.removed } });
}

const money2 = (n) => (n < 0 ? '−' : '') + '$' + Math.abs(n).toFixed(2);
const signed2 = (n) => (n > 0 ? '+' : '') + money2(n);

/**
 * Whether you ran above or below what your cards were worth, for a session once it has ended, or over all ended sessions.
 * Expected net is what the hands you were dealt and the cards you held were worth; best-play is the same deals held by
 * the strategy list; the cost of mistakes is the difference.
 */
function expectFacts() {
  const x = derived().worth;
  const sh = derived().shown;
  if (scope === 'session' && sh && !sh.endedAt) return derived().inView.length ? [['Expected net', 'When the session ends']] : [];
  if (!x.ended) return [];
  if (!x.scored) return [['Expected net', 'Working it out']];
  const gap = Math.abs(x.over) < 0.005 ? ['On expected', '$0.00'] : [x.over > 0 ? 'Over expected' : 'Under expected', money2(Math.abs(x.over))];
  return [['Expected net', signed2(x.expected)], gap, ['Best-play expected', signed2(x.best)], ['Cost of mistakes', money2(Math.max(0, x.cost))],
    ...(scope === 'all' ? [['Sessions scored', `${x.scored.toLocaleString()} of ${x.ended.toLocaleString()} ended`]] : [])];
}

function renderStats() {
  const s = derived().view;
  const facts = [
    ['Hands', s.hands.toLocaleString()],
    ['Net', s.hands ? signed(s.net) : '$0'],
    ...expectFacts(),
    ['Wagered', money(s.wagered)],
    ['Returned', money(s.returned)],
    ['Return', s.returnPct === null ? 'n/a' : s.returnPct.toFixed(1) + '%'],
    ['Hands won', s.winPct === null ? 'n/a' : s.winPct.toFixed(1) + '%'],
    ['Biggest win', money(s.biggest)],
    ['Average bet', s.avgBet === null ? 'n/a' : '$' + s.avgBet.toFixed(2)],
    ['Longest losing run', s.longestLosing.toLocaleString()],
    ['Highest net', signed(s.peak)],
    ['Lowest net', signed(s.low)],
    ['Added', money(s.deposited)],
    ...(scope === 'session' && derived().shown
      ? [[derived().shown.endedAt ? 'Ending bankroll' : 'Bankroll', money(s.balance)]] : []),
  ];
  const co = derived().coach;
  if (co.decisions) {
    facts.push(['Coached hands', co.decisions.toLocaleString()], ['Right plays', co.right.toLocaleString()],
      ['Accuracy', co.accuracy.toFixed(1) + '%'], ['Longest right run', co.longest.toLocaleString()]);
    if (co.exceptions) facts.push(['Exception hands', co.exceptions.toLocaleString()]);
  }
  const dl = $('facts');
  dl.replaceChildren();
  for (const [k, v] of facts) {
    const d = document.createElement('div');
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    d.append(dt, dd); dl.append(d);
  }
  $('missed').hidden = co.misses.length === 0;
  const mb = $('missed').querySelector('tbody');
  mb.replaceChildren();
  for (const m of co.misses.slice(0, 8)) {
    const tr = document.createElement('tr');
    for (const c of [playInfo(m.play).name, String(m.count)]) { const td = document.createElement('td'); td.textContent = c; tr.append(td); }
    mb.append(tr);
  }
  const body = $('dist').querySelector('tbody');
  body.replaceChildren();
  for (const h of HANDS) {
    const tr = document.createElement('tr');
    const cells = [h.name, (s.counts[h.key] || 0).toLocaleString(),
      s.hands ? ((s.counts[h.key] || 0) / s.hands * 100).toFixed(2) + '%' : 'n/a',
      (EXPECTED[h.key] * 100).toFixed(h.pay >= 25 ? 4 : 2) + '%'];
    for (const c of cells) { const td = document.createElement('td'); td.textContent = c; tr.append(td); }
    body.append(tr);
  }
}

/** Cards as colored text, red suits in red, like the recent hands list. */
function cardsEl(cards) {
  const box = document.createElement('span');
  cards.forEach((c, i) => {
    const sp = document.createElement('span');
    if (isRed(c)) sp.className = 'r';
    sp.textContent = cardName(c) + (i < cards.length - 1 ? ' ' : '');
    box.append(sp);
  });
  return box;
}

/** One line of the missed hands log: a label, the cards, and the play they make. */
function logLine(label, hand, mask, play, ev) {
  const row = document.createElement('div');
  const l = document.createElement('span'); l.className = 'lbl'; l.textContent = label;
  const cards = hand.filter((_, i) => mask & (1 << i));
  const v = document.createElement('span');
  if (cards.length) v.append(cardsEl(cards)); else v.textContent = 'Nothing';
  const note = [play, typeof ev === 'number' ? perCoin(ev) : ''].filter(Boolean).join(', ');
  if (note) v.append(document.createTextNode(` (${note})`));
  row.append(l, v);
  return row;
}

/** The most entries a log shows. Every change redraws the page, so a long history is capped. */
const LOG_SHOWN = 25;

/** Fill a report list with its newest entries and say how many there are in total. */
function fillLog(name, items, box, count, list, entry) {
  $(box).hidden = items.length === 0;
  $(count).textContent = items.length > LOG_SHOWN
    ? `${name}, latest ${LOG_SHOWN} of ${items.length.toLocaleString()}`
    : `${name}, ${items.length.toLocaleString()}`;
  const ol = $(list);
  ol.replaceChildren();
  for (const item of items.slice(0, LOG_SHOWN)) ol.append(entry(item));
}

/** A log entry's time line. */
function logTime(at) {
  const t = document.createElement('div');
  t.className = 'when';
  t.textContent = when(at);
  return t;
}

/** One entry per hand to review. A missed hand shows what you were dealt, held and should hold; a flagged hand shows the result. */
function reviewEntry(r) {
  const li = document.createElement('li');
  if (r.kind === 'missed') {
    const m = r.miss;
    const mine = m.mine ? playInfo(m.mine).name : 'not a play on the list';
    li.append(logTime(m.at), logLine('Dealt', m.dealt, 0b11111), logLine('You held', m.dealt, m.held, mine,
      m.ev ?? holdReturn(m.dealt, m.held)),
      logLine('Better hold', m.dealt, m.best, playInfo(m.play).name, m.bestEv ?? holdReturn(m.dealt, m.best)));
    const cost = lossText(m.loss, m.bet);
    if (cost) li.append(logNote(cost));
    if (m.alt) li.append(logNote(`Rare exception: ${playInfo(m.alt).name} is slightly better than the list play.`));
    if (r.flagged) li.append(logNote('Also flagged for review.'));
    return li;
  }
  const h = r.hand;
  const mine = h.coach ? (h.coach.mine ? playInfo(h.coach.mine).name : 'not a play on the list') : null;
  li.append(logTime(h.at), logLine('Dealt', h.dealt, 0b11111), logLine('You held', h.dealt, h.held, mine,
    h.coach?.ev ?? holdReturn(h.dealt, h.held)));
  li.append(logLine('Result', h.final, 0b11111, `${handInfo(h.rank).name}, ${signed(h.won - h.bet)}`));
  li.append(logNote('Flagged for review.'));
  return li;
}

/** A small note line under a log entry. */
function logNote(text) {
  const note = document.createElement('div');
  note.className = 'when';
  note.textContent = text;
  return note;
}

/** The hands to review in this view: the coach's misses (marked when also flagged), then the other flagged hands. */
function renderReviewLog() {
  fillLog('Hands to review', derived().review, 'reviewLogBox', 'reviewLogCount', 'reviewLog', reviewEntry);
}

function renderHistory() {
  const ol = $('history');
  ol.replaceChildren();
  const recent = [...derived().inView].sort((a, b) => b.at - a.at).slice(0, 20);
  $('historyEmpty').hidden = recent.length > 0;
  $('historyEmpty').textContent = hands.length ? 'No hands in this view.' : 'No hands yet. Deal to start a session.';
  for (const h of recent) {
    const li = document.createElement('li');
    const left = document.createElement('div');
    const cards = document.createElement('div');
    h.final.forEach((c, i) => {
      const sp = document.createElement('span');
      if (isRed(c)) sp.className = 'r';
      sp.textContent = RANKS[c % 13] + SUITS[Math.floor(c / 13)] + (i < 4 ? ' ' : '');
      cards.append(sp);
    });
    const when = document.createElement('div');
    when.className = 'when';
    when.textContent = `${new Date(h.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}, ${handInfo(h.rank).name.toLowerCase()}, bet $${h.bet}`;
    if (h.coach && !h.coach.ok) when.textContent += `, coach: ${playInfo(h.coach.play).name.toLowerCase()}`;
    if (h.flag) when.textContent += ', flagged';
    left.append(cards, when);
    const net = document.createElement('div');
    net.className = 'net';
    net.textContent = signed(h.won - h.bet);
    li.append(left, net);
    ol.append(li);
  }
}

const DAY = 86400000;
function ago(ms) {
  const mins = Math.floor((Date.now() - ms) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
  const days = Math.floor(hrs / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

function renderBackup() {
  const at = Date.parse(ls.get('lastBackupAt') || '');
  const has = hands.length > 0;
  $('lastBackup').textContent = Number.isFinite(at)
    ? `Last backup: ${new Date(at).toLocaleString()} (${ago(at)})`
    : 'Last backup: never';
  const stale = !Number.isFinite(at) || Date.now() - at > 7 * DAY;
  const snoozed = Number(ls.get('remindAfter')) > Date.now();
  $('banner').hidden = !(has && stale && !snoozed);
  $('bannerText').textContent = Number.isFinite(at) ? `Last backup: ${ago(at)}. Export now.` : 'Last backup: never. Export now.';
}

function render() {
  refreshStarts();
  renderPay(); renderCards(); renderBets(); renderControls(); renderMessage();
  renderSessions(); renderStats(); renderReviewLog(); renderHistory(); renderBackup();
  wantWorth();
}

// ---- play ----------------------------------------------------------------------------------

/**
 * Start a session. Nothing starts one for you: after a session ends, or goes stale, you press Start session.
 * It opens the session with the coach, hand limit and bankroll chosen, and closes a stale or full one at its last hand.
 */
function startSession() {
  if (round || !startsNow) return Promise.resolve();
  const plan = planDeal(sessions, hands, Date.now(), uid(), offset(),
    { coach: coachWanted, cap: capWanted, bankroll: bankrollWanted, buyInId: uid() });
  const amount = plan.buyIns.length ? plan.buyIns[0].amount : 0;
  if (amount < MIN_BET) return Promise.resolve();
  return commit(() => {
    sessions = upsertById(sessions, plan.changes);
    buyIns = buyIns.concat(plan.buyIns);
    bet = Math.min(bet, amount, MAX_BET);
    last = null;
    if (scope === 'session') viewId = null;
  }, { records: { sessions: plan.changes, buyIns: plan.buyIns } });
}

function startRound(wanted) {
  if (startsNow) return Promise.resolve();
  const now = Date.now();
  const plan = planDeal(sessions, hands, now, uid(), offset(), {});
  // The clock can pass the session's six hour limit between the last redraw and this tap: start nothing, show Start session.
  if (plan.changes.length) { render(); return Promise.resolve(); }
  const bal = derived().openMoney;
  if (bal < MIN_BET) return Promise.resolve();
  return commit(() => {
    bet = Math.min(wanted, bal, MAX_BET);
    ls.set('bet', String(bet));
    round = newRound(bet, plan.session.id, now, undefined, plan.session.coach);
    last = null;
    if (scope === 'session') viewId = null;
  });
}

function finishHand() {
  if (!round) return Promise.resolve();
  const verdict = round.coach ? judge(round.hand, round.held) : null;
  const rec = finishRound(round, uid(), offset(), verdict);
  const next = hands.concat(rec);
  const closed = endIfFull(sessions, next, Date.now());
  return commit(() => {
    hands = next;
    if (closed) sessions = upsertById(sessions, [closed]);
    last = { ...rec, held: round.held, capped: closed ? closed.cap : null };
    round = null;
  }, { records: { hands: [rec], ...(closed ? { sessions: [closed] } : {}) } });
}

function toggle(i) {
  if (!round) return;
  commit(() => { round.held[i] = !round.held[i]; });
}

$('coach').addEventListener('change', () => commit(() => { coachWanted = $('coach').checked; ls.set('coach', coachWanted ? '1' : '0'); }));
$('flag').addEventListener('change', () => commit(() => { if (round) round.flag = $('flag').checked; }));
$('bankroll').addEventListener('input', () => commit(() => {
  bankrollWanted = parseBankroll($('bankroll').value);
  ls.set('bankroll', bankrollWanted === null ? '' : String(bankrollWanted));
}));
$('cap').addEventListener('input', () => commit(() => {
  capWanted = parseCap($('cap').value);
  ls.set('cap', capWanted === null ? '' : String(capWanted));
}));
$('guide').addEventListener('click', () => {
  const ol = $('guideList');
  if (!ol.children.length) {
    for (const p of PLAYS) {
      const li = document.createElement('li');
      li.textContent = `${p.name} (${p.value.toFixed(4)})`;
      ol.append(li);
    }
  }
  $('guideDialog').showModal();
});
$('guideClose').addEventListener('click', () => $('guideDialog').close());
$('main').addEventListener('click', () => (round ? finishHand() : startsNow ? startSession() : startRound(bet)));
$('max').addEventListener('click', () => startRound(MAX_BET));
$('endSession').addEventListener('click', () => {
  const ended = round ? null : endCurrent(sessions, hands, Date.now());
  if (!ended) return;
  return commit(() => { sessions = upsertById(sessions, [ended]); scope = 'session'; viewId = ended.id; }, { records: { sessions: [ended] } });
});
$('scopeSession').addEventListener('click', () => commit(() => { scope = 'session'; viewId = null; }));
$('scopeAll').addEventListener('click', () => commit(() => { scope = 'all'; }));
$('buyin').addEventListener('click', () => {
  const { open: cur, openStart } = derived();
  if (!cur || round) return Promise.resolve();
  const rec = { id: uid(), at: Date.now(), offset: offset(), sessionId: cur.id, amount: openStart };
  return commit(() => { buyIns = buyIns.concat(rec); }, { records: { buyIns: [rec] } });
});
/**
 * Coming back to the page on a new day, six or more hours after the last hand, ends that session.
 * Skipped while a hand is in play.
 */
function endStaleSession() {
  const ended = round ? null : endIfStale(sessions, hands, Date.now());
  if (!ended) return;
  return commit(() => { sessions = upsertById(sessions, [ended]); }, { records: { sessions: [ended] } });
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') endStaleSession(); });
addEventListener('pageshow', (e) => { if (e.persisted) endStaleSession(); });

// ---- backup --------------------------------------------------------------------------------

function backupFile() {
  const stamp = new Date().toISOString().slice(0, 10);
  const data = { app: APP, schema: SCHEMA, exportedAt: new Date().toISOString(), settings: { bet }, sessions, hands, buyins: buyIns };
  return new File([JSON.stringify(data, null, 2)], `${NAME}-backup-${stamp}.json`, { type: 'application/json' });
}
function download(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = file.name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function markBackedUp() { ls.set('lastBackupAt', new Date().toISOString()); ls.del('remindAfter'); renderBackup(); }

function exportJson() { download(backupFile()); markBackedUp(); }
$('export').addEventListener('click', exportJson);
$('bannerExport').addEventListener('click', exportJson);
$('bannerLater').addEventListener('click', () => { ls.set('remindAfter', String(Date.now() + DAY)); renderBackup(); });
$('share').addEventListener('click', async () => {
  try { await navigator.share({ files: [backupFile()], title: 'Jacks or Better backup' }); markBackedUp(); } catch { /* cancelled */ }
});
try { if (navigator.canShare && navigator.canShare({ files: [new File(['{}'], 'a.json', { type: 'application/json' })] })) $('share').hidden = false; } catch { /* no share */ }

function importMsg(text, err = false) { const m = $('importMsg'); m.textContent = text; m.className = err ? 'err' : 'muted'; }

async function doImport(replace) {
  const f = $('file').files[0];
  if (!f) return importMsg('Choose a backup file first.', true);
  let parsed;
  try { parsed = parseBackup(JSON.parse(await f.text())); } catch (e) {
    return importMsg(e instanceof SyntaxError ? 'That file is not valid JSON.' : e.message, true);
  }
  const dropped = parsed.dropped ? ` ${parsed.dropped} damaged record${parsed.dropped === 1 ? ' was' : 's were'} skipped.` : '';
  if (replace) {
    if (!confirm(`Replace the ${hands.length} hands on this device with the ${parsed.hands.length} in the file? `
      + 'This cannot be undone. Choose Cancel and export first to keep a copy.')) return;
    await commit(() => {
      hands = parsed.hands; buyIns = parsed.buyIns; sessions = parsed.sessions; viewId = null; last = null;
      if (parsed.settings.bet) { bet = parsed.settings.bet; ls.set('bet', String(bet)); }
    }, { records: { hands: parsed.hands, buyIns: parsed.buyIns, sessions: parsed.sessions }, replace: true });
    ls.set('lastBackupAt', new Date().toISOString());
    importMsg(`Replaced with ${parsed.hands.length} hands.${dropped}`);
  } else {
    const newHands = mergeById(hands, parsed.hands);
    const newBuyIns = mergeById(buyIns, parsed.buyIns);
    const newSessions = mergeSessions(sessions, parsed.sessions);
    await commit(() => {
      hands = hands.concat(newHands); buyIns = buyIns.concat(newBuyIns); sessions = upsertById(sessions, newSessions);
    }, { records: { hands: newHands, buyIns: newBuyIns, sessions: newSessions } });
    importMsg(`Added ${newHands.length} hands. Settings on this device were kept.${dropped}`);
  }
  $('file').value = '';
  renderBackup();
}
$('merge').addEventListener('click', () => doImport(false));
$('replace').addEventListener('click', () => doImport(true));

// ---- start ---------------------------------------------------------------------------------

(async function init() {
  coachWanted = ls.get('coach') === '1';
  capWanted = parseCap(ls.get('cap') || '');
  const savedBank = ls.get('bankroll');
  bankrollWanted = savedBank === null ? BUY_IN : parseBankroll(savedBank);
  const saved = Number(ls.get('bet'));
  if (Number.isInteger(saved) && saved >= MIN_BET && saved <= MAX_BET) bet = saved;
  db = await openDb();
  if (!db) saveBroken = true;
  else { hands = await readAll('hands'); buyIns = await readAll('buyins'); sessions = await readAll('sessions'); }
  // Buy-ins saved before sessions owned money name no session: give them one, once.
  const assigned = assignBuyIns(buyIns, sessions);
  const moved = assigned.filter((b, i) => b !== buyIns[i]);
  if (moved.length) { buyIns = assigned; persist({ buyIns: moved }); }
  rev++;
  round = roundFromJson(ls.get('pending'));
  if (!round) ls.del('pending');
  if (round) bet = round.bet;
  refreshStarts();
  if (!round && balance() >= MIN_BET && bet > balance()) bet = Math.max(MIN_BET, Math.floor(balance()));
  render();
  endStaleSession();
})();

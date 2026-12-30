import { HANDS, SUITS, RANKS, MIN_BET, MAX_BET, handInfo, cardName } from '/jacks-or-better/game.js';
import { describeHold, playInfo, lossText, perCoin } from '/jacks-or-better/coach.js';
import {
  UNITS, MAX_MONEY, MAX_COINS, startLive, addMoney, setHands, setNote, setPayoutNote, endLive, openLive, liveTotals, allTime, coinsToMoney,
  buildPhoto, buildEntry, sessionEntries, removeLive, parseBackup, mergeNewer, toBackup, parseWhole, judgeHold,
} from '/jacks-or-better/journal.js';

const NAME = 'jacks-or-better-journal';
const $ = (id) => document.getElementById(id);

/** @type {import('/jacks-or-better/journal.js').Live[]} */
let sessions = [];
/** @type {import('/jacks-or-better/journal.js').Entry[]} */
let entries = [];
/** @type {import('/jacks-or-better/journal.js').Photo[]} */
let photos = [];
/** The session whose logged hands and photo are shown: the one picked, else the open one, else the latest. */
let viewId = null;
let saveBroken = false;
/** The hand being logged: five dealt cards (null while empty), the slot being filled, the hold and its verdict. */
const blank = () => ({ dealt: [null, null, null, null, null], slot: 0, rank: null, held: [false, false, false, false, false], verdict: null, editing: true });
let draft = blank();
/** Which view is showing: the session at the machine, the history, or the backup. */
let tab = 'now';
/** Which kind of hand is being logged: a hold to check, or a win to record. */
let mode = 'check';
let bet = MAX_BET;

const money = (n) => (n < 0 ? '−' : '') + '$' + Math.abs(n).toLocaleString();
const signed = (n) => (n > 0 ? '+' : '') + money(n);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const offset = () => -new Date().getTimezoneOffset();
const when = (ms) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const isRed = (c) => { const s = Math.floor(c / 13); return s === 1 || s === 2; };
const unitName = (u) => (u < 100 ? `${u}¢` : `$${u / 100}`);
function length(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

// ---- storage -------------------------------------------------------------------------------

const ls = {
  get(k) { try { return localStorage.getItem(`${NAME}:${k}`); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(`${NAME}:${k}`, v); } catch { /* storage blocked: the page still works */ } },
  del(k) { try { localStorage.removeItem(`${NAME}:${k}`); } catch { /* ignore */ } },
};
const STORES = ['sessions', 'entries', 'photos'];
/** @type {IDBDatabase | null} */
let db = null;

function openDb() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(`${NAME}:db`, 1);
      req.onupgradeneeded = () => { for (const n of STORES) if (!req.result.objectStoreNames.contains(n)) req.result.createObjectStore(n, { keyPath: 'id' }); };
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
      const tx = db.transaction(STORES, 'readwrite');
      if (replace) for (const n of STORES) tx.objectStore(n).clear();
      for (const n of STORES) for (const r of records[n] || []) tx.objectStore(n).put(r);
      const rm = records.remove;
      if (rm) for (const n of STORES) for (const id of rm[n] || []) tx.objectStore(n).delete(id);
      await done(tx);
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    } catch { saveBroken = true; }
  });
  return writes;
}

/** Change state, redraw, then save. Every change goes through here so the page and the database agree. */
async function commit(mutate, records = null, replace = false) {
  mutate();
  const hadError = saveBroken;
  render();
  if (records) {
    await persist(records, replace);
    if (saveBroken !== hadError) render();
  }
}

const upsert = (list, items) => { const ids = new Set(items.map((r) => r.id)); return list.filter((r) => !ids.has(r.id)).concat(items); };
const shown = () => sessions.find((s) => s.id === viewId) || openLive(sessions) || [...sessions].sort((a, b) => b.at - a.at)[0] || null;

// ---- cards ---------------------------------------------------------------------------------

function cardEl(c, tag = 'span') {
  const el = document.createElement(tag);
  el.className = 'card' + (c !== null && isRed(c) ? ' red' : '') + (c === null ? ' empty' : '');
  if (c === null) { el.textContent = 'Card'; return el; }
  const r = document.createElement('span'); r.textContent = RANKS[c % 13];
  const s = document.createElement('span'); s.className = 's'; s.textContent = SUITS[Math.floor(c / 13)];
  el.append(r, s);
  return el;
}

/** Cards in a line of text, red ones coloured. */
function cardsInline(cards) {
  const out = document.createElement('span');
  cards.forEach((c, i) => {
    const sp = document.createElement('span');
    if (isRed(c)) sp.className = 'r';
    sp.textContent = cardName(c) + (i < cards.length - 1 ? ' ' : '');
    out.append(sp);
  });
  return out;
}

/** A play name inside a sentence: "High pair" becomes "high pair", but "A only" and "4 to a flush" keep their card letters and numbers. */
const inline = (name) => name.replace(/^([A-Z])([a-z]+)/, (_, f, rest) => f.toLowerCase() + rest);

/** The coach's lines for a checked hold, in the same order as the practice page. */
function coachLines(d) {
  const v = d.verdict;
  const name = playInfo(v.play).name;
  const lines = [];
  if (v.ok) {
    lines.push(`Right play: ${inline(name)}`);
    if (typeof v.ev === 'number') lines.push(`Return: ${perCoin(v.ev)}`);
  } else {
    lines.push(`Better play: hold ${describeHold(d.dealt, v.best, cardName)}`);
    lines.push(typeof v.bestEv === 'number' ? `${name}: ${perCoin(v.bestEv)}` : name);
    lines.push(`Your hold: ${describeHold(d.dealt, heldMaskOf(d.held), cardName)}${typeof v.ev === 'number' ? `, ${perCoin(v.ev)}` : ''}`);
    const cost = lossText(v.loss, bet);
    if (cost) lines.push(cost);
  }
  if (v.alt) lines.push(`Rare exception: on these cards ${inline(playInfo(v.alt).name)} is slightly better than the list play.`);
  return lines;
}

/** Fills the verdict block: always a Coach heading, with placeholders until a hold is checked, so the page does not jump. */
function showVerdict(box, d) {
  box.replaceChildren();
  const h = document.createElement('h3');
  h.textContent = 'Coach';
  box.append(h);
  const add = (text, cls, mark) => {
    const p = document.createElement('p');
    if (cls) p.className = cls;
    if (mark) { const m = document.createElement('span'); m.textContent = '✅ '; m.setAttribute('aria-hidden', 'true'); p.append(m); }
    p.append(text);
    box.append(p);
  };
  if (!d.verdict) {
    ['Tap the cards to keep, then Check hold.', 'Play: —', 'Return: —'].forEach((t) => add(t, 'ph'));
    return;
  }
  coachLines(d).forEach((t, i) => add(t, i === 0 ? (d.verdict.ok ? 'lead' : 'lead bad') : '', i === 0 && d.verdict.ok));
}

function line(label, ...content) {
  const row = document.createElement('div');
  row.className = 'line';
  const l = document.createElement('span'); l.className = 'lbl'; l.textContent = label;
  const v = document.createElement('span');
  v.append(...content.map((c) => (typeof c === 'string' ? document.createTextNode(c) : c)));
  row.append(l, v);
  return row;
}

// ---- drawing -------------------------------------------------------------------------------

function fact(dl, name, value) {
  const d = document.createElement('div');
  const dt = document.createElement('dt'); dt.textContent = name;
  const dd = document.createElement('dd'); dd.textContent = value;
  d.append(dt, dd);
  dl.append(d);
}

function renderTabs() {
  const cur = openLive(sessions);
  $('tabNow').textContent = cur ? 'Session' : 'Start';
  for (const [id, name] of [['tabNow', 'now'], ['tabHistory', 'history'], ['tabBackup', 'backup']]) {
    $(id).setAttribute('aria-pressed', String(tab === name));
  }
  $('viewNow').hidden = tab !== 'now';
  $('viewHistory').hidden = tab !== 'history';
  $('viewBackup').hidden = tab !== 'backup';
}

function renderNow() {
  const cur = openLive(sessions);
  $('startForm').hidden = !!cur;
  $('live').hidden = !cur;
  if (!cur) return;
  const t = liveTotals(cur, Date.now());
  $('liveSummary').textContent = `Started ${when(cur.at)} · ${length(t.ms)} · ${money(t.moneyIn)} in · ${unitName(cur.unit)} coins`
    + (cur.note ? ` · ${cur.note}` : '');
  $('handsPlayed').textContent = String(cur.hands);
  $('handsDown').disabled = cur.hands === 0;
  if (document.activeElement !== $('payoutNote')) $('payoutNote').value = cur.payoutNote;
  const photo = photos.find((p) => p.id === cur.id);
  $('photoBtn').textContent = photo ? 'Retake photo' : 'Take photo';
  $('photoLib').textContent = photo ? 'Choose another' : 'Choose photo';
  $('photoRemove').hidden = !photo;
  const thumb = $('photoThumb');
  thumb.hidden = !photo;
  if (photo) thumb.src = photo.data; else thumb.removeAttribute('src');
  renderLogger();
  const list = sessionEntries(entries, cur.id);
  $('liveEntries').replaceChildren(...list.map((e) => entryEl(e, cur.unit)));
  $('liveEntriesEmpty').hidden = list.length > 0;
}

const heldMaskOf = (held) => held.reduce((m, h, i) => (h ? m | (1 << i) : m), 0);

function renderLogger() {
  const d = draft;
  for (const b of $('bets').children) b.setAttribute('aria-pressed', String(Number(b.dataset.bet) === bet));
  $('modeCheck').setAttribute('aria-pressed', String(mode === 'check'));
  $('modeWin').setAttribute('aria-pressed', String(mode === 'win'));
  $('checkPane').hidden = mode !== 'check';
  $('winPane').hidden = mode !== 'win';
  const full = d.dealt.every((c) => c !== null);
  if (mode === 'check') {
    const row = $('cardRow');
    row.replaceChildren();
    $('dealtLabel').textContent = d.editing ? 'Dealt' : 'Held';
    d.dealt.forEach((c, i) => {
      const b = cardEl(c, 'button');
      b.type = 'button';
      if (d.editing) {
        b.setAttribute('aria-label', c === null ? `Card ${i + 1}, empty` : `Card ${i + 1}, ${cardName(c)}`);
        if (d.slot === i) b.classList.add('active');
        b.addEventListener('click', () => { d.slot = i; d.rank = null; render(); });
      } else {
        b.setAttribute('aria-pressed', String(d.held[i]));
        b.setAttribute('aria-label', `${cardName(c)}, ${d.held[i] ? 'held' : 'not held'}`);
        b.addEventListener('click', () => { d.held[i] = !d.held[i]; d.verdict = null; render(); });
      }
      row.append(b);
    });
    $('picker').hidden = !d.editing;
    const used = new Set(d.dealt.filter((c) => c !== null));
    for (const b of $('ranks').children) b.setAttribute('aria-pressed', String(Number(b.dataset.rank) === d.rank));
    for (const b of $('suits').children) {
      const c = d.rank === null ? null : d.rank + 13 * Number(b.dataset.suit);
      b.disabled = d.rank === null || (used.has(c) && d.dealt[d.slot] !== c);
    }
    $('check').hidden = d.editing;
    $('changeCards').hidden = d.editing;
    showVerdict($('verdict'), d);
    $('save').disabled = !full;
  } else {
    $('save').disabled = !($('result').value || $('handWon').value.trim() !== '');
  }
}

function entryEl(e, unit) {
  const li = document.createElement('li');
  li.className = 'entry';
  const t = document.createElement('div'); t.className = 'when';
  t.textContent = `${when(e.at)}, bet ${e.bet}`;
  li.append(t);
  if (e.dealt) {
    li.append(line('Dealt', cardsInline(e.dealt)));
    if (e.held !== null) {
      const mask = e.held;
      const cards = e.dealt.filter((_, i) => mask & (1 << i));
      const ev = e.verdict && typeof e.verdict.ev === 'number' ? ` (${perCoin(e.verdict.ev)})` : '';
      li.append(line('You held', cards.length ? cardsInline(cards) : 'Nothing', ev));
    }
    if (e.verdict) {
      if (e.verdict.ok) li.append(line('Coach', 'Optimal'));
      else {
        const better = e.dealt.filter((_, i) => e.verdict.best & (1 << i));
        li.append(line('Better hold', better.length ? cardsInline(better) : 'Nothing', ` (${playInfo(e.verdict.play).name}${typeof e.verdict.bestEv === 'number' ? `, ${perCoin(e.verdict.bestEv)}` : ''})`));
        const cost = lossText(e.verdict.loss, e.bet);
        if (cost) li.append(line('Cost', cost.replace(/^Expected return: /, '')));
      }
    }
  }
  if (e.rank || e.won !== null) {
    const paid = e.won === null ? null : `${e.won.toLocaleString()} coins (${coinsToMoney(e.won, unit)})`;
    li.append(line('Result', [e.rank ? handInfo(e.rank).name : null, paid].filter(Boolean).join(', ')));
  }
  if (e.note) li.append(line('Note', e.note));
  const del = document.createElement('button');
  del.type = 'button';
  del.textContent = 'Delete hand';
  del.addEventListener('click', () => {
    if (!confirm('Delete this logged hand? This can\'t be undone.')) return;
    commit(() => { entries = entries.filter((x) => x.id !== e.id); }, { remove: { entries: [e.id] } });
  });
  li.append(del);
  return li;
}

function renderHistory() {
  const a = allTime(sessions, entries);
  const dl = $('totals');
  dl.replaceChildren();
  fact(dl, 'Sessions', a.sessions.toLocaleString());
  fact(dl, 'Hands played', a.hands.toLocaleString());
  fact(dl, 'Time played', length(a.ms));
  fact(dl, 'Money in', money(a.moneyIn));
  fact(dl, 'Money out', a.ended ? money(a.moneyOut) : 'n/a');
  fact(dl, 'Net', a.ended ? signed(a.net) : 'n/a');
  fact(dl, 'Hands logged', a.logged.toLocaleString());
  fact(dl, 'Held right', a.judged ? `${Math.round((100 * a.optimal) / a.judged)}% of ${a.judged}` : 'n/a');

  const ol = $('sessions');
  ol.replaceChildren();
  const rows = [...sessions].sort((x, y) => y.at - x.at);
  $('sessionsEmpty').hidden = rows.length > 0;
  const cur = shown();
  for (const s of rows.slice(0, 50)) {
    const t = liveTotals(s, Date.now());
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pick';
    b.setAttribute('aria-pressed', String(!!cur && cur.id === s.id));
    const x = document.createElement('span');
    x.textContent = `${when(s.at)}${s.endedAt ? '' : ' (in progress)'}`;
    const m = document.createElement('span');
    m.className = 'muted';
    m.textContent = `${t.hands} hands`;
    const n = document.createElement('span');
    n.className = 'net';
    n.textContent = t.net === null ? '' : signed(t.net);
    b.append(x, m, n);
    b.addEventListener('click', () => commit(() => { viewId = s.id; }));
    li.append(b);
    ol.append(li);
  }

  const s = cur;
  $('detail').hidden = !s;
  if (!s) return;
  const t = liveTotals(s, Date.now());
  $('detailTitle').textContent = `Session ${when(s.at)}`;
  const f = $('detailFacts');
  f.replaceChildren();
  fact(f, 'Hands', String(t.hands));
  fact(f, 'Length', length(t.ms));
  fact(f, 'Money in', money(t.moneyIn));
  fact(f, 'Money out', t.moneyOut === null ? 'n/a' : money(t.moneyOut));
  fact(f, 'Net', t.net === null ? 'n/a' : signed(t.net));
  fact(f, 'Coin value', unitName(s.unit));
  const where = $('detailWhere');
  where.hidden = !s.note;
  where.textContent = s.note ? `Where: ${s.note}` : '';
  const paid = $('detailPayout');
  paid.hidden = !s.payoutNote;
  paid.textContent = s.payoutNote ? `Pay table note: ${s.payoutNote}` : '';
  const photo = photos.find((p) => p.id === s.id);
  const img = $('photoImg');
  img.hidden = !photo;
  if (photo) img.src = photo.data; else img.removeAttribute('src');
  const list = sessionEntries(entries, s.id);
  $('entries').replaceChildren(...list.map((e) => entryEl(e, s.unit)));
  $('entriesEmpty').hidden = list.length > 0;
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
  $('lastBackup').textContent = Number.isFinite(at) ? `Last backup: ${new Date(at).toLocaleString()} (${ago(at)})` : 'Last backup: never';
  const stale = !Number.isFinite(at) || Date.now() - at > 7 * DAY;
  const snoozed = Number(ls.get('remindAfter')) > Date.now();
  $('banner').hidden = !(sessions.length > 0 && stale && !snoozed && tab !== 'backup');
  $('bannerText').textContent = Number.isFinite(at) ? `Last backup: ${ago(at)}.` : 'Last backup: never.';
  if (saveBroken) $('endMsg').textContent = 'Saving is off in this browser. Export to keep your journal.';
}

function render() {
  renderTabs(); renderNow(); renderHistory(); renderBackup();
}

function say(id, text, err = false) {
  const el = $(id);
  el.textContent = text;
  el.classList.toggle('err', err);
}

// ---- actions -------------------------------------------------------------------------------

for (const [id, name] of [['tabNow', 'now'], ['tabHistory', 'history'], ['tabBackup', 'backup']]) {
  $(id).addEventListener('click', () => { tab = name; render(); });
}

$('startForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const raw = $('startIn').value.trim();
  const moneyIn = raw === '' ? 0 : parseWhole(raw, 0, MAX_MONEY);
  if (moneyIn === null) return say('startMsg', `Money in is a whole number of dollars up to ${MAX_MONEY.toLocaleString()}.`, true);
  say('startMsg', '');
  const s = startLive(Date.now(), uid(), offset(), { unit: Number($('unit').value), note: $('startNote').value, moneyIn, inId: uid() });
  ls.set('unit', String(s.unit));
  $('startIn').value = ''; $('startNote').value = '';
  commit(() => { sessions = upsert(sessions, [s]); viewId = s.id; draft = blank(); tab = 'now'; }, { sessions: [s] });
});

function change(fn) {
  const cur = openLive(sessions);
  if (!cur) return;
  const next = fn(cur, Date.now());
  commit(() => { sessions = upsert(sessions, [next]); }, { sessions: [next] });
}
$('handsUp').addEventListener('click', () => change((s, now) => setHands(s, now, s.hands + 1)));
$('handsTen').addEventListener('click', () => change((s, now) => setHands(s, now, s.hands + 10)));
$('handsDown').addEventListener('click', () => change((s, now) => setHands(s, now, s.hands - 1)));
$('payoutNote').addEventListener('change', () => change((s, now) => setPayoutNote(s, now, $('payoutNote').value)));
$('addInBtn').addEventListener('click', () => {
  const n = parseWhole($('addIn').value, 1, MAX_MONEY);
  if (n === null) return say('addMsg', 'Add a whole number of dollars, 1 or more.', true);
  say('addMsg', `Added ${money(n)}.`);
  $('addIn').value = '';
  change((s, now) => addMoney(s, now, uid(), n));
});
$('endBtn').addEventListener('click', () => {
  const cur = openLive(sessions);
  if (!cur) return;
  const out = parseWhole($('moneyOut').value, 0, MAX_MONEY);
  if (out === null) return say('endMsg', 'Enter the money out in whole dollars, 0 or more.', true);
  const t = liveTotals(cur, Date.now());
  if (!confirm(`End the session with ${money(out)} out? Money in is ${money(t.moneyIn)}, so the net is ${signed(out - t.moneyIn)}.`)) return;
  say('endMsg', '');
  $('moneyOut').value = '';
  const next = endLive(cur, Date.now(), out);
  commit(() => { sessions = upsert(sessions, [next]); viewId = cur.id; tab = 'history'; draft = blank(); }, { sessions: [next] });
});

/** Shrink a photo so the journal stays small: at most 1280 px on the long side, saved as JPEG. */
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c.toDataURL('image/jpeg', 0.7);
}
$('photoBtn').addEventListener('click', () => $('photoFile').click());
$('photoLib').addEventListener('click', () => $('photoPick').click());
/** A photo from the camera or the photo library: both are read the same way. */
async function takePhoto(input) {
  const f = input.files[0];
  input.value = '';
  const cur = openLive(sessions);
  if (!f || !cur) return;
  let data;
  try { data = await shrink(f); } catch { return say('photoMsg', 'That photo could not be read. Try another.', true); }
  const p = buildPhoto(cur.id, Date.now(), data);
  if (!p) return say('photoMsg', 'That photo is too large. Try a smaller one.', true);
  say('photoMsg', 'Photo saved.');
  commit(() => { photos = upsert(photos, [p]); }, { photos: [p] });
}
$('photoFile').addEventListener('change', () => takePhoto($('photoFile')));
$('photoPick').addEventListener('change', () => takePhoto($('photoPick')));
$('photoRemove').addEventListener('click', () => {
  const cur = openLive(sessions);
  if (!cur || !confirm('Remove the pay table photo?')) return;
  say('photoMsg', '');
  commit(() => { photos = photos.filter((p) => p.id !== cur.id); }, { remove: { photos: [cur.id] } });
});

$('deleteSession').addEventListener('click', () => {
  const s = shown();
  if (!s) return;
  const n = sessionEntries(entries, s.id).length;
  if (!confirm(`Delete the session started ${when(s.at)}, with its ${n} logged hand${n === 1 ? '' : 's'} and photo? This can't be undone.`)) return;
  const out = removeLive(sessions, entries, s.id, photos);
  commit(() => { sessions = out.sessions; entries = out.entries; photos = out.photos; viewId = null; }, { remove: out.removed });
});

// the hand logger
for (const [i, r] of RANKS.entries()) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = r; b.dataset.rank = String(i);
  b.addEventListener('click', () => { draft.rank = i; render(); });
  $('ranks').append(b);
}
for (const [i, s] of SUITS.entries()) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = s; b.dataset.suit = String(i);
  b.setAttribute('aria-label', ['Clubs', 'Diamonds', 'Hearts', 'Spades'][i]);
  if (i === 1 || i === 2) b.classList.add('red');
  b.addEventListener('click', () => {
    if (draft.rank === null) return;
    draft.dealt[draft.slot] = draft.rank + 13 * i;
    draft.rank = null; draft.verdict = null;
    const next = draft.dealt.findIndex((c) => c === null);
    if (next !== -1) draft.slot = next; else draft.editing = false;
    render();
  });
  $('suits').append(b);
}
for (let n = MIN_BET; n <= MAX_BET; n++) {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = String(n); b.dataset.bet = String(n);
  b.addEventListener('click', () => { bet = n; ls.set('bet', String(n)); render(); });
  $('bets').append(b);
}
$('modeCheck').addEventListener('click', () => { mode = 'check'; say('logMsg', ''); render(); });
$('modeWin').addEventListener('click', () => { mode = 'win'; say('logMsg', ''); render(); });
const resultSel = $('result');
resultSel.append(new Option('No result yet', ''));
for (const h of HANDS) resultSel.append(new Option(h.name, h.key));
resultSel.addEventListener('change', render);
$('handWon').addEventListener('input', render);
$('check').addEventListener('click', () => { draft.verdict = judgeHold(draft.dealt, draft.held); render(); });
$('changeCards').addEventListener('click', () => { draft.editing = true; draft.slot = 0; draft.rank = null; draft.verdict = null; render(); });
function clearLogger() { draft = blank(); $('result').value = ''; $('handWon').value = ''; $('handNote').value = ''; }
$('clear').addEventListener('click', () => { clearLogger(); say('logMsg', ''); render(); });
$('save').addEventListener('click', () => {
  const cur = openLive(sessions);
  if (!cur) return;
  let input;
  if (mode === 'check') {
    if (!draft.dealt.every((c) => c !== null)) return say('logMsg', 'Enter all five dealt cards first.', true);
    input = { dealt: draft.dealt, held: draft.verdict ? draft.held : null };
  } else {
    const rawWon = $('handWon').value.trim();
    const won = rawWon === '' ? null : parseWhole(rawWon, 0, MAX_COINS);
    if (rawWon !== '' && won === null) return say('logMsg', `Coins paid is a whole number, 0 to ${MAX_COINS.toLocaleString()}.`, true);
    input = { rank: $('result').value || null, won };
  }
  const e = buildEntry({ sessionId: cur.id, now: Date.now(), id: uid(), offset: offset(), bet, note: $('handNote').value, ...input });
  if (!e) return say('logMsg', mode === 'check' ? 'Enter all five dealt cards first.' : 'Enter a result or the coins paid first.', true);
  say('logMsg', 'Hand saved.');
  commit(() => { entries = upsert(entries, [e]); viewId = cur.id; clearLogger(); }, { entries: [e] });
});

// ---- backup --------------------------------------------------------------------------------

function backupFile() {
  const stamp = new Date().toISOString().slice(0, 10);
  return new File([JSON.stringify(toBackup(sessions, entries, Date.now(), photos), null, 2)], `${NAME}-backup-${stamp}.json`, { type: 'application/json' });
}
function download(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = file.name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportJson() { download(backupFile()); ls.set('lastBackupAt', new Date().toISOString()); ls.del('remindAfter'); renderBackup(); }
$('export').addEventListener('click', exportJson);
$('bannerExport').addEventListener('click', exportJson);
$('bannerLater').addEventListener('click', () => { ls.set('remindAfter', String(Date.now() + DAY)); renderBackup(); });

async function doImport(replace) {
  const f = $('file').files[0];
  if (!f) return say('importMsg', 'Choose a backup file first.', true);
  let parsed;
  try { parsed = parseBackup(JSON.parse(await f.text())); } catch (e) {
    return say('importMsg', e instanceof SyntaxError ? 'That file is not valid JSON.' : e.message, true);
  }
  const dropped = parsed.dropped ? ` ${parsed.dropped} damaged record${parsed.dropped === 1 ? ' was' : 's were'} skipped.` : '';
  if (replace) {
    if (!confirm(`Replace the ${sessions.length} sessions on this device with the ${parsed.sessions.length} in the file? `
      + 'This cannot be undone. Choose Cancel and export first to keep a copy.')) return;
    await commit(() => { sessions = parsed.sessions; entries = parsed.entries; photos = parsed.photos; viewId = null; draft = blank(); },
      { sessions: parsed.sessions, entries: parsed.entries, photos: parsed.photos }, true);
    ls.set('lastBackupAt', new Date().toISOString());
    say('importMsg', `Replaced with ${parsed.sessions.length} sessions.${dropped}`);
  } else {
    const s = mergeNewer(sessions, parsed.sessions);
    const e = mergeNewer(entries, parsed.entries);
    const p = mergeNewer(photos, parsed.photos);
    await commit(() => { sessions = upsert(sessions, s); entries = upsert(entries, e); photos = upsert(photos, p); },
      { sessions: s, entries: e, photos: p });
    say('importMsg', `Added ${s.length} sessions and ${e.length} logged hands.${dropped}`);
  }
  $('file').value = '';
  renderBackup();
}
$('merge').addEventListener('click', () => doImport(false));
$('replace').addEventListener('click', () => doImport(true));
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

// ---- start ---------------------------------------------------------------------------------

(async function init() {
  for (const u of UNITS) $('unit').append(new Option(unitName(u), String(u)));
  const savedUnit = Number(ls.get('unit'));
  if (UNITS.includes(savedUnit)) $('unit').value = String(savedUnit); else $('unit').value = '100';
  const savedBet = Number(ls.get('bet'));
  if (Number.isInteger(savedBet) && savedBet >= MIN_BET && savedBet <= MAX_BET) bet = savedBet;
  db = await openDb();
  if (!db) saveBroken = true;
  else { sessions = await readAll('sessions'); entries = await readAll('entries'); photos = await readAll('photos'); }
  render();
})();

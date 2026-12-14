import {
  HANDS, EXPECTED, MIN_BET, MAX_BET, BUY_IN, SUITS, RANKS, APP, SCHEMA,
  handInfo, payout, deal, draw, evaluate, heldMask, computeStats, parseBackup, mergeById, mergeSessions,
  activeSession, lastActivity, sessionStats, SESSION_GAP, toCsv,
} from '/video-poker/game.js';

const NAME = 'video-poker';
const $ = (id) => document.getElementById(id);

/** @type {import('/video-poker/game.js').Hand[]} */
let hands = [];
/** @type {import('/video-poker/game.js').BuyIn[]} */
let buyIns = [];
/** @type {import('/video-poker/game.js').Session[]} */
let sessions = [];
/** Which numbers the stats show: all hands, or the session picked (the current one unless `viewId` is set). */
let scope = 'session';
let viewId = null;
let bet = MAX_BET;
/** The hand in play: dealt cards, the rest of the deck, which cards are held. Null between hands. */
let round = null;
/** What the last finished hand looked like, kept on screen until the next deal. */
let last = null;
let saveBroken = false;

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
async function writeRecords(records, replace = false) {
  if (!db) { saveBroken = true; return; }
  try {
    const tx = db.transaction(['hands', 'buyins', 'sessions'], 'readwrite');
    if (replace) for (const n of ['hands', 'buyins', 'sessions']) tx.objectStore(n).clear();
    for (const r of records.sessions || []) tx.objectStore('sessions').put(r);
    for (const r of records.hands || []) tx.objectStore('hands').put(r);
    for (const r of records.buyIns || []) tx.objectStore('buyins').put(r);
    await done(tx);
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch { saveBroken = true; }
}

function saveRound() {
  if (round) ls.set('pending', JSON.stringify({ hand: round.hand, deck: round.deck, bet: round.bet, at: round.at, held: round.held, sessionId: round.sessionId }));
  else ls.del('pending');
}
function loadRound() {
  try {
    const p = JSON.parse(ls.get('pending') || 'null');
    const cards = (a, n) => Array.isArray(a) && a.length >= n && a.every((c) => Number.isInteger(c) && c >= 0 && c < 52);
    if (p && cards(p.hand, 5) && p.hand.length === 5 && cards(p.deck, 5) && Number.isInteger(p.bet)
      && p.bet >= MIN_BET && p.bet <= MAX_BET && Array.isArray(p.held) && p.held.length === 5
      && new Set([...p.hand, ...p.deck]).size === p.hand.length + p.deck.length) {
      return { hand: p.hand, deck: p.deck, bet: p.bet, at: Number(p.at) || Date.now(), held: p.held.map(Boolean),
        sessionId: typeof p.sessionId === 'string' ? p.sessionId : null };
    }
  } catch { /* fall through */ }
  ls.del('pending');
  return null;
}

// ---- derived state -------------------------------------------------------------------------

const stats = () => computeStats(hands, buyIns);
const bySession = (id) => sessions.find((x) => x.id === id) || null;
/** The session the stats are showing: the one picked, else the one in progress, else the latest. */
function shownSession() {
  return bySession(viewId) || activeSession(sessions) || [...sessions].sort((a, b) => b.at - a.at)[0] || null;
}
function scopeHands() {
  if (scope === 'all') return hands;
  const sh = shownSession();
  return sh ? hands.filter((h) => h.sessionId === sh.id) : [];
}
/** Money available to bet. The coins on a hand in play are already out of it. */
const balance = () => stats().balance - (round ? round.bet : 0);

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
      b.setAttribute('aria-keyshortcuts', String(i + 1));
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
    tr.classList.toggle('won', !round && !!last && last.rank === tr.dataset.key);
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
      b.addEventListener('click', () => { bet = n; ls.set('bet', String(n)); render(); });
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
  $('main').textContent = round ? 'Draw' : 'Deal';
  $('main').title = round ? 'Draw (D)' : 'Deal (D)';
  $('main').disabled = broke;
  $('max').hidden = !!round;
  $('max').disabled = bal < MIN_BET;
  $('max').textContent = `Bet $${Math.min(MAX_BET, Math.max(bal, MIN_BET))} and deal`;
  $('buyin').hidden = !!round || bal >= MAX_BET;
  $('merge').disabled = $('replace').disabled = !!round;
  $('note').className = saveBroken ? 'err' : 'muted';
  $('note').textContent = saveBroken ? 'This browser is not saving. Stats last until you close the page.' : '';
}

function renderMessage() {
  const m = $('msg');
  m.className = '';
  if (round) m.textContent = 'Tap the cards to keep, then draw.';
  else if (last) {
    const h = handInfo(last.rank);
    if (last.won > 0) m.textContent = `${h.name}. Paid ${money(last.won)}.`;
    else { m.textContent = `No win. Lost ${money(last.bet)}.`; m.className = 'loss'; }
  } else if (!hands.length && balance() < MIN_BET) m.textContent = 'Add $100 to start.';
  else m.textContent = '';
}

const when = (ms) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function length(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

function renderSessions() {
  const cur = activeSession(sessions);
  const sh = shownSession();
  $('scopeSession').setAttribute('aria-pressed', String(scope === 'session'));
  $('scopeAll').setAttribute('aria-pressed', String(scope === 'all'));
  $('endSession').disabled = !cur || !!round;
  $('scopeLabel').textContent = scope === 'all' ? `All time, ${hands.length.toLocaleString()} hands`
    : sh ? `Session started ${when(sh.at)}${sh.endedAt ? `, ended ${when(sh.endedAt)}` : ', in progress'}`
    : 'No session yet. A session starts with your first deal.';
  const ol = $('sessions');
  ol.replaceChildren();
  const list = [...sessions].sort((a, b) => b.at - a.at);
  $('sessionsEmpty').hidden = list.length > 0;
  for (const x of list.slice(0, 30)) {
    const st = sessionStats(x, hands);
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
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
    b.addEventListener('click', () => { scope = 'session'; viewId = x.id; render(); });
    li.append(b);
    ol.append(li);
  }
}

function renderStats() {
  const s = computeStats(scopeHands(), buyIns);
  const facts = [
    ['Hands', s.hands.toLocaleString()],
    ['Net', s.hands ? signed(s.net) : '$0'],
    ['Wagered', money(s.wagered)],
    ['Returned', money(s.returned)],
    ['Return', s.returnPct === null ? 'n/a' : s.returnPct.toFixed(1) + '%'],
    ['Hands won', s.winPct === null ? 'n/a' : s.winPct.toFixed(1) + '%'],
    ['Biggest win', money(s.biggest)],
    ['Average bet', s.avgBet === null ? 'n/a' : '$' + s.avgBet.toFixed(2)],
    ['Longest losing run', s.longestLosing.toLocaleString()],
    ['Highest net', signed(s.peak)],
    ['Lowest net', signed(s.low)],
    ...(scope === 'all' ? [['Added', money(s.deposited)]] : []),
  ];
  const dl = $('facts');
  dl.replaceChildren();
  for (const [k, v] of facts) {
    const d = document.createElement('div');
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    d.append(dt, dd); dl.append(d);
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

function renderHistory() {
  const ol = $('history');
  ol.replaceChildren();
  const recent = [...scopeHands()].sort((a, b) => b.at - a.at).slice(0, 20);
  $('historyEmpty').hidden = recent.length > 0;
  $('historyEmpty').textContent = hands.length ? 'No hands in this view.' : 'No hands yet. Add $100 and deal.';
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
  renderPay(); renderCards(); renderBets(); renderControls(); renderMessage();
  renderSessions(); renderStats(); renderHistory(); renderBackup();
}

// ---- play ----------------------------------------------------------------------------------

function startRound(wanted) {
  const bal = balance();
  if (bal < MIN_BET) return;
  bet = Math.min(wanted, bal, MAX_BET);
  ls.set('bet', String(bet));
  const now = Date.now();
  let cur = activeSession(sessions);
  if (cur && now - lastActivity(cur, hands.filter((h) => h.sessionId === cur.id)) > SESSION_GAP) {
    closeSession(cur, lastActivity(cur, hands.filter((h) => h.sessionId === cur.id)));
    cur = null;
  }
  if (!cur) {
    cur = { id: uid(), at: now, offset: offset(), endedAt: null, updatedAt: now };
    sessions.push(cur);
    writeRecords({ sessions: [cur] });
  }
  if (scope === 'session') viewId = null;
  const { hand, deck } = deal();
  round = { hand, deck, bet, at: now, held: [false, false, false, false, false], sessionId: cur.id };
  last = null;
  saveRound();
  render();
}

function closeSession(x, at) {
  x.endedAt = Math.max(at, x.at);
  x.updatedAt = Date.now();
  return writeRecords({ sessions: [x] });
}

async function finishRound() {
  if (!round) return;
  const final = draw(round.hand, round.held, round.deck);
  const rank = evaluate(final);
  const rec = { id: uid(), at: round.at, offset: offset(), sessionId: round.sessionId, bet: round.bet, dealt: round.hand, held: heldMask(round.held),
    final, rank, won: payout(rank, round.bet) };
  hands.push(rec);
  last = { ...rec, held: round.held };
  round = null;
  saveRound();
  render();
  await writeRecords({ hands: [rec] });
  render();
}

function toggle(i) {
  if (!round) return;
  round.held[i] = !round.held[i];
  saveRound();
  renderCards();
}

$('main').addEventListener('click', () => (round ? finishRound() : startRound(bet)));
$('max').addEventListener('click', () => startRound(MAX_BET));
$('endSession').addEventListener('click', async () => {
  const cur = activeSession(sessions);
  if (!cur || round) return;
  const saved = closeSession(cur, lastActivity(cur, hands.filter((h) => h.sessionId === cur.id)));
  viewId = cur.id;
  render();
  await saved;
});
$('scopeSession').addEventListener('click', () => { scope = 'session'; viewId = null; render(); });
$('scopeAll').addEventListener('click', () => { scope = 'all'; render(); });
$('buyin').addEventListener('click', async () => {
  const rec = { id: uid(), at: Date.now(), offset: offset(), amount: BUY_IN };
  buyIns.push(rec);
  render();
  await writeRecords({ buyIns: [rec] });
  render();
});
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || (e.target instanceof HTMLInputElement)) return;
  if (round && /^[1-5]$/.test(e.key)) { toggle(Number(e.key) - 1); e.preventDefault(); }
  else if (e.key.toLowerCase() === 'd' && !$('main').disabled) { $('main').click(); e.preventDefault(); }
});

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
$('csv').addEventListener('click', () => {
  download(new File([toCsv(hands, sessions)], `${NAME}-hands-${new Date().toISOString().slice(0, 10)}.csv`, { type: 'text/csv' }));
});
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
    hands = parsed.hands; buyIns = parsed.buyIns; sessions = parsed.sessions; viewId = null;
    if (parsed.settings.bet) { bet = parsed.settings.bet; ls.set('bet', String(bet)); }
    last = null;
    await writeRecords({ hands, buyIns, sessions }, true);
    ls.set('lastBackupAt', new Date().toISOString());
    importMsg(`Replaced with ${parsed.hands.length} hands.${dropped}`);
  } else {
    const newHands = mergeById(hands, parsed.hands);
    const newBuyIns = mergeById(buyIns, parsed.buyIns);
    const newSessions = mergeSessions(sessions, parsed.sessions);
    hands = hands.concat(newHands); buyIns = buyIns.concat(newBuyIns);
    const ids = new Set(newSessions.map((x) => x.id));
    sessions = sessions.filter((x) => !ids.has(x.id)).concat(newSessions);
    await writeRecords({ hands: newHands, buyIns: newBuyIns, sessions: newSessions });
    importMsg(`Added ${newHands.length} hands. Settings on this device were kept.${dropped}`);
  }
  $('file').value = '';
  render();
}
$('merge').addEventListener('click', () => doImport(false));
$('replace').addEventListener('click', () => doImport(true));

// ---- start ---------------------------------------------------------------------------------

(async function init() {
  const saved = Number(ls.get('bet'));
  if (Number.isInteger(saved) && saved >= MIN_BET && saved <= MAX_BET) bet = saved;
  db = await openDb();
  if (!db) saveBroken = true;
  else { hands = await readAll('hands'); buyIns = await readAll('buyins'); sessions = await readAll('sessions'); }
  round = loadRound();
  if (round) bet = round.bet;
  if (!round && balance() >= MIN_BET && bet > balance()) bet = Math.max(MIN_BET, Math.floor(balance()));
  render();
})();

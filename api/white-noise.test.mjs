import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNoise, parseBackup, averageVolume, normalizeSession, mergeSessions, buildBackup, summarize, backupDue, formatDuration, formatClock, dayOf,
} from '../web/white-noise/logic.js';

const s = (id, time, ms, extra = {}) => ({ id, type: 'brown', time, offset: 0, ms, updatedAt: time + ms, vol: [], ...extra });

test('buildNoise loops without a jump and matches loudness across types', () => {
  for (const type of ['white', 'pink', 'brown']) {
    const x = buildNoise(type, { rate: 8000, seconds: 3, fade: 0.5 });
    assert.equal(x.length, 24000);
    const rms = Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);
    assert.ok(Math.abs(rms - 0.15) < 0.02, `${type} rms ${rms}`);
  }
  const b = buildNoise('brown', { rate: 8000, seconds: 3, fade: 0.5 });
  assert.ok(Math.abs(b[0] - b[b.length - 1]) < 0.1);
});

test('parseBackup rejects other apps, newer schemas and junk', () => {
  assert.ok('error' in parseBackup('nope'));
  assert.ok('error' in parseBackup(JSON.stringify({ app: 'other', schema: 1 })));
  assert.ok('error' in parseBackup(JSON.stringify({ app: 'white-noise', schema: 99 })));
});

test('parseBackup drops malformed sessions and normalizes the rest', () => {
  const file = JSON.stringify({ app: 'white-noise', schema: 2, settings: { type: 'bogus', volume: 9 }, sessions: [s('a', 1000, 60000), { id: 'b' }, null] });
  const r = parseBackup(file);
  assert.equal(r.sessions.length, 1);
  assert.equal(r.dropped, 2);
  assert.equal(r.settings.volume, 1);
  assert.equal(r.settings.type, 'brown');
});

test('import twice adds nothing; later updatedAt wins', () => {
  const a = [s('a', 1000, 5000)];
  const once = mergeSessions(a, [s('a', 1000, 9000), s('b', 2000, 1000)]);
  assert.equal(once.length, 2);
  assert.equal(once[0].ms, 9000);
  assert.deepEqual(mergeSessions(once, once), once);
});

test('backup round-trips through parseBackup', () => {
  const list = [s('a', 1000, 5000), s('b', 2000, 7000)];
  const r = parseBackup(JSON.stringify(buildBackup({ type: 'pink', volume: 0.3, timer: 60 }, list)));
  assert.deepEqual(r.sessions, list);
  assert.equal(r.settings.timer, 60);
});

test('summarize totals, days and types', () => {
  const day = 86400000, now = 10 * day + 3600000;
  const r = summarize([s('a', now - 1000, 3600000), s('b', now - 2 * day, 60000, { type: 'white' })], now, 0);
  assert.equal(r.total, 3660000);
  assert.equal(r.today, 3600000);
  assert.equal(r.week, 3660000);
  assert.equal(r.byType.white, 60000);
  assert.equal(r.days.length, 14);
  assert.equal(r.days[13].day, dayOf(now, 0));
});

test('backup reminder timing', () => {
  const now = Date.parse('2026-12-15T12:00:00Z');
  assert.equal(backupDue(0, null, null, now), false);
  assert.equal(backupDue(3, null, null, now), true);
  assert.equal(backupDue(3, '2026-12-14T12:00:00Z', null, now), false);
  assert.equal(backupDue(3, '2026-12-01T12:00:00Z', null, now), true);
  assert.equal(backupDue(3, null, '2026-12-16T12:00:00Z', now), false);
});

test('duration formats', () => {
  assert.equal(formatDuration(125 * 60000), '2h 05m');
  assert.equal(formatDuration(40000), '40s');
  assert.equal(formatClock(3723000), '1:02:03');
});

test('volume history is cleaned and averaged by time', () => {
  const clean = normalizeSession(s('a', 1000, 1000, { vol: [[0, 0.5], [400, 2], ['x', 1], [200, 0.1], [600, 0.333]] }));
  assert.deepEqual(clean.vol, [[0, 0.5], [400, 1], [600, 0.33]]);
  assert.equal(averageVolume(s('a', 1, 1000, { vol: [[0, 0.2], [500, 0.6]] })), 0.4);
  assert.equal(averageVolume(s('a', 1, 1000)), null);
});

test('a version 1 backup still imports, with empty volume history', () => {
  const { vol, ...old } = s('a', 1000, 5000);
  const r = parseBackup(JSON.stringify({ app: 'white-noise', schema: 1, settings: {}, sessions: [old] }));
  assert.equal(r.dropped, 0);
  assert.deepEqual(r.sessions[0].vol, []);
});

test('summarize reports average volume weighted by session length', () => {
  const r = summarize([s('a', 1, 3000, { vol: [[0, 0.2]] }), s('b', 2, 1000, { vol: [[0, 0.6]] }), s('c', 3, 9000)], 10, 0);
  assert.ok(Math.abs(r.averageVolume - 0.3) < 1e-9);
});

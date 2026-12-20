// Tests for web/spinner/wheel.js: the wheel's physics, release speed, recording, totals and import cleaning.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DRAG, FRICTION, PEGS, REST_SPEED, SpinRecorder, angleDelta, cleanSpin, coast, eventCount, lastGapMs, launchSpeed, peakPush, pegsCrossed, summarize,
} from "../web/spinner/wheel.js";

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} is not within ${eps} of ${b}`);

test("angleDelta: the short way round, in turns", () => {
  close(angleDelta(0.9, 0.1), 0.2);
  close(angleDelta(0.1, 0.9), -0.2);
  close(angleDelta(0, 0.25), 0.25);
});

test("launchSpeed: speed over the last 100 ms, signed, zero when the hand stopped first", () => {
  const moving = [{ t: 0, a: 0 }, { t: 50, a: 0.1 }, { t: 100, a: 0.2 }];
  close(launchSpeed(moving, 100), 2);
  close(launchSpeed(moving.map((s) => ({ ...s, a: -s.a })), 100), -2);
  assert.equal(launchSpeed(moving, 400), 0);
  assert.equal(launchSpeed([{ t: 0, a: 0 }], 0), 0);
  assert.equal(launchSpeed([{ t: 0, a: 0 }, { t: 5, a: 100 }], 5), 0, "too short a stretch to trust");
  const wild = [{ t: 0, a: 0 }, { t: 20, a: 50 }];
  assert.equal(launchSpeed(wild, 20), 20, "capped");
});

test("peakPush: the biggest change of speed", () => {
  // speed climbs 1 turn/s every 30 ms: a = a0 + 0.5 * g * t^2 with g = 1/0.03 turns/s^2
  const g = 1 / 0.03;
  const samples = [];
  for (let t = 0; t <= 300; t += 10) samples.push({ t, a: 0.5 * g * (t / 1000) ** 2 });
  const p = peakPush(samples);
  assert.ok(p > g * 0.8 && p < g * 1.2, `push ${p} should be near ${g}`);
  assert.equal(peakPush([{ t: 0, a: 0 }]), 0);
});

test("pegsCrossed: pegs that pass the flapper", () => {
  assert.equal(pegsCrossed(0, 1), PEGS);
  assert.equal(pegsCrossed(0.01, 0.02), 0);
  assert.equal(pegsCrossed(0.05, 0.07), 1);
  assert.equal(pegsCrossed(0.07, 0.05), 1);
  assert.equal(pegsCrossed(0.05, 0.04), 0);
});

test("coast: slows by drag and friction, stops at rest speed, and one long step equals many short ones", () => {
  const one = coast(6, 1);
  assert.ok(one.omega < 6 && one.omega > 0 && one.turns > 0 && !one.stopped);
  let w = 6, turns = 0, time = 0, stopped = false;
  while (!stopped) {
    const r = coast(w, 0.01);
    w = r.omega; turns += r.turns; time += r.elapsed; stopped = r.stopped;
  }
  const whole = coast(6, 100);
  assert.ok(whole.stopped);
  close(whole.elapsed, time, 0.02);
  close(whole.turns, turns, 0.01);
  const c = FRICTION / DRAG;
  close(whole.elapsed, Math.log((6 + c) / (REST_SPEED + c)) / DRAG);
  const back = coast(-6, 1);
  close(back.omega, -one.omega);
  close(back.turns, -one.turns);
  assert.deepEqual(coast(0.01, 1), { omega: 0, turns: 0, elapsed: 0, stopped: true });
});

const start = { id: "a", t: 1700000000000, offset: -300, deviceId: "0b9d7a54-1c1e-4f0c-8f1e-2b6f2a8c9d10", launch: 5, push: 40.04, dragMs: 400, dragTurns: 0.6, pxs: 1200.4, pointer: "touch", pressure: 0.75, pointerEvents: 22 };

test("SpinRecorder: clicks with their times, turns, hang time and a speed trace", () => {
  const rec = new SpinRecorder(start, 0, 5);
  let w = 5, angle = 0, stopped = false;
  while (!stopped) {
    const r = coast(w, 1 / 60);
    angle += r.turns; w = r.omega; stopped = r.stopped;
    rec.advance(angle, w, r.elapsed);
  }
  const s = rec.finish("stopped");
  assert.equal(s.clicks, Math.floor(angle * PEGS));
  assert.equal(s.clickAt.length, s.clicks);
  assert.deepEqual(s.clickAt, [...s.clickAt].sort((a, b) => a - b));
  assert.ok(s.clickAt.at(-1) <= s.hangMs);
  close(s.turns, angle, 1e-3);
  assert.equal(s.dir, 1);
  assert.equal(s.trace[0], 500);
  assert.ok(Math.abs(s.trace.length - s.hangMs / 100) <= 2);
  assert.equal(s.push, 40);
  assert.equal(s.pxs, 1200);
  assert.equal(s.end, "stopped");
  assert.equal(eventCount(s), 22 + 1 + s.clicks + 1);
  assert.ok(lastGapMs(s) > 100, "the last clicks come slowly");
  assert.equal(lastGapMs({ clickAt: [5] }), 0);
});

test("SpinRecorder: counter-clockwise, caught early, no pressure on a mouse", () => {
  const rec = new SpinRecorder({ ...start, pointer: "mouse", pressure: undefined, deviceId: undefined }, 0.5, -3);
  rec.advance(0.4, -2.9, 0.1);
  const s = rec.finish("caught");
  assert.equal(s.dir, -1);
  assert.equal(s.end, "caught");
  assert.equal("pressure" in s, false);
  assert.equal("deviceId" in s, false);
  assert.equal(s.hangMs, 100);
  assert.equal(s.clicks, 2);
});

test("summarize: totals and bests", () => {
  assert.equal(summarize([]).spins, 0);
  assert.equal(summarize([]).averageHangMs, 0);
  const a = cleanSpin({ ...start, id: "a", clicks: 10, turns: 1, hangMs: 2000, launch: 3, push: 10, clickAt: [], trace: [], pointerEvents: 5 }, (v) => v);
  const b = cleanSpin({ ...start, id: "b", clicks: 30, turns: 2, hangMs: 4000, launch: 5, push: 50, dir: -1, end: "caught", clickAt: [], trace: [], pointerEvents: 7 }, (v) => v);
  const t = summarize([a, b]);
  assert.equal(t.spins, 2);
  assert.equal(t.clicks, 40);
  assert.equal(t.turns, 3);
  assert.equal(t.hangMs, 6000);
  assert.equal(t.averageHangMs, 3000);
  assert.equal(t.longestHangMs, 4000);
  assert.equal(t.fastestLaunch, 5);
  assert.equal(t.hardestPush, 50);
  assert.equal(t.mostClicks, 30);
  assert.equal(t.clockwise, 1);
  assert.equal(t.counter, 1);
  assert.equal(t.caught, 1);
  assert.equal(t.events, 5 + 2 + 10 + 7 + 2 + 30);
});

test("cleanSpin: keeps known fields, drops bad records, checks the device id", () => {
  const ok = { ...start, clicks: 3, turns: 0.2, hangMs: 900, clickAt: [100, 400, 800], trace: [500, 300], extra: "x" };
  const s = cleanSpin(ok, (v) => v);
  assert.equal(s.id, "a");
  assert.equal("extra" in s, false);
  assert.equal(s.deviceId, start.deviceId);
  assert.equal(cleanSpin(ok, () => undefined).deviceId, undefined);
  assert.equal(cleanSpin({ ...ok, id: "" }, (v) => v), null);
  assert.equal(cleanSpin({ ...ok, hangMs: -1 }, (v) => v), null);
  assert.equal(cleanSpin({ ...ok, clickAt: [1, "x"] }, (v) => v), null);
  assert.equal(cleanSpin(null, (v) => v), null);
  assert.equal(cleanSpin({ ...ok, pointer: "other", end: "?" }, (v) => v).pointer, "mouse");
  assert.equal(cleanSpin({ ...ok, end: "?" }, (v) => v).end, "stopped");
});

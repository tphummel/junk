// Spinner: the wheel. Pure functions and one class, no DOM or storage, so the page and the tests share them.
// Angles are in turns (1 = a full revolution) and speeds in turns per second, so a number reads as "revolutions".
// The wheel has PEGS pegs; a flapper at the top clicks each time one passes.

export const PEGS = 16;
/** Slows the wheel in proportion to its speed (per second). */
export const DRAG = 0.4;
/** Slows the wheel by a fixed amount whatever its speed (turns per second, each second). */
export const FRICTION = 0.35;
/** Below this speed the wheel is at rest (turns per second). */
export const REST_SPEED = 0.05;
/** A release slower than this is a nudge, not a spin (turns per second). */
export const MIN_LAUNCH = 0.25;
/** No hand is faster; a bigger number is a glitch in the pointer events (turns per second). */
export const MAX_LAUNCH = 20;
/** How far back from the release the launch speed looks (ms). */
export const LAUNCH_WINDOW_MS = 100;
/** The trace keeps one speed reading this often (ms). */
export const TRACE_MS = 100;
/** The most clicks and trace readings a record keeps. A spin that long is not real. */
export const MAX_CLICKS = 2000;
export const MAX_TRACE = 1200;

/** Signed shortest distance from one angle to another, in turns: between -0.5 and 0.5. @param {number} from @param {number} to */
export function angleDelta(from, to) {
  let d = (to - from) % 1;
  if (d > 0.5) d -= 1;
  else if (d <= -0.5) d += 1;
  return d;
}

/** @typedef {{ t: number, a: number }} Sample a pointer reading: time in ms and the unwrapped angle in turns */

/**
 * The speed the wheel leaves the hand at, in turns per second (negative is counter-clockwise): the movement over the last
 * LAUNCH_WINDOW_MS before the release. A hand that has stopped moving before it lets go gives 0.
 * @param {Sample[]} samples oldest first @param {number} releaseT the time of the release, in ms
 */
export function launchSpeed(samples, releaseT) {
  const recent = samples.filter((s) => releaseT - s.t <= LAUNCH_WINDOW_MS);
  if (recent.length < 2) return 0;
  const first = recent[0], last = recent[recent.length - 1];
  const dt = last.t - first.t;
  if (dt < 8) return 0;
  const v = ((last.a - first.a) / dt) * 1000;
  return Math.max(-MAX_LAUNCH, Math.min(MAX_LAUNCH, v));
}

/**
 * The hardest push of the drag: the biggest change of speed, in turns per second each second. Speeds are taken over
 * stretches of at least 30 ms so one noisy reading does not count.
 * @param {Sample[]} samples oldest first
 */
export function peakPush(samples) {
  /** @type {{ t: number, v: number }[]} */
  const speeds = [];
  let from = 0;
  for (let i = 1; i < samples.length; i++) {
    const dt = samples[i].t - samples[from].t;
    if (dt >= 30) {
      speeds.push({ t: (samples[i].t + samples[from].t) / 2, v: ((samples[i].a - samples[from].a) / dt) * 1000 });
      from = i;
    }
  }
  let peak = 0;
  for (let i = 1; i < speeds.length; i++) {
    const dt = speeds[i].t - speeds[i - 1].t;
    if (dt > 0) peak = Math.max(peak, Math.abs(speeds[i].v - speeds[i - 1].v) / dt * 1000);
  }
  return peak;
}

/**
 * How many pegs pass the flapper when the wheel turns from one angle to another (always positive).
 * @param {number} from @param {number} to @param {number} [pegs]
 */
export function pegsCrossed(from, to, pegs = PEGS) {
  return Math.abs(Math.floor(to * pegs) - Math.floor(from * pegs));
}

/**
 * Let a free wheel run for `dt` seconds. Speed falls by DRAG times itself plus FRICTION, so it can be worked out exactly for
 * any `dt`, however long a frame took. Stops at REST_SPEED.
 * @param {number} omega speed in turns per second, signed @param {number} dt seconds
 * @returns {{ omega: number, turns: number, elapsed: number, stopped: boolean }} `turns` is the signed angle moved and `elapsed` the time used, shorter than `dt` when the wheel stopped
 */
export function coast(omega, dt) {
  const sign = omega < 0 ? -1 : 1;
  const w0 = Math.abs(omega);
  if (w0 <= REST_SPEED) return { omega: 0, turns: 0, elapsed: 0, stopped: true };
  const c = FRICTION / DRAG;
  const tStop = Math.log((w0 + c) / (REST_SPEED + c)) / DRAG;
  const t = Math.min(dt, tStop);
  const turns = ((w0 + c) * (1 - Math.exp(-DRAG * t))) / DRAG - c * t;
  const stopped = dt >= tStop;
  const w = stopped ? 0 : (w0 + c) * Math.exp(-DRAG * t) - c;
  return { omega: sign * w, turns: sign * turns, elapsed: t, stopped };
}

/**
 * @typedef {object} Spin
 * @property {string} id
 * @property {number} t when the wheel was let go, epoch ms
 * @property {number} offset UTC offset in minutes where the person was
 * @property {string} [deviceId]
 * @property {1 | -1} dir 1 clockwise, -1 counter-clockwise
 * @property {number} launch speed at release, turns per second, always positive
 * @property {number} push hardest push during the grab, turns per second each second
 * @property {number} dragMs how long the wheel was held
 * @property {number} dragTurns how far the hand turned it while held, in turns
 * @property {number} pxs how fast the pointer moved at release, in pixels per second
 * @property {string} pointer "mouse", "touch" or "pen"
 * @property {number} [pressure] the hardest pressure the screen reported, 0 to 1, where the device reports it
 * @property {number} pointerEvents pointer events from grab to release
 * @property {number} clicks pegs that passed the flapper after the release
 * @property {number[]} clickAt each click's time after the release, in ms
 * @property {number} turns how far the wheel turned after the release
 * @property {number} hangMs release to rest or catch
 * @property {"stopped" | "caught"} end
 * @property {number[]} trace speed every TRACE_MS after the release, in hundredths of a turn per second
 */

/** Records one spin as the page feeds it the wheel's frames. Make one at the release, call `advance` each frame, then `finish`. */
export class SpinRecorder {
  /**
   * @param {{ id: string, t: number, offset: number, deviceId?: string, launch: number, push: number, dragMs: number, dragTurns: number, pxs: number, pointer: string, pressure?: number, pointerEvents: number }} start
   * @param {number} startAngle the wheel's angle at release, in turns
   * @param {number} omega signed speed at release
   */
  constructor(start, startAngle, omega) {
    this.start = start;
    this.dir = omega < 0 ? -1 : 1;
    this.angle = startAngle;
    this.elapsed = 0;
    this.turns = 0;
    /** @type {number[]} */ this.clickAt = [];
    /** @type {number[]} */ this.trace = [Math.round(Math.abs(omega) * 100)];
    this.clicks = 0;
    this.nextTrace = TRACE_MS;
  }

  /**
   * Add one frame: the wheel moved to `angle` over `dt` seconds and now runs at `omega`.
   * @param {number} angle @param {number} omega @param {number} dt seconds
   * @returns {number} the clicks in this frame
   */
  advance(angle, omega, dt) {
    const n = pegsCrossed(this.angle, angle);
    const t0 = this.elapsed * 1000;
    this.elapsed += dt;
    this.turns += Math.abs(angle - this.angle);
    for (let i = 1; i <= n; i++) {
      if (this.clickAt.length < MAX_CLICKS) this.clickAt.push(Math.round(t0 + (dt * 1000 * i) / n));
    }
    this.clicks += n;
    const ms = this.elapsed * 1000;
    while (ms >= this.nextTrace) {
      if (this.trace.length < MAX_TRACE) this.trace.push(Math.round(Math.abs(omega) * 100));
      this.nextTrace += TRACE_MS;
    }
    this.angle = angle;
    return n;
  }

  /** Close the record. @param {"stopped" | "caught"} end @returns {Spin} */
  finish(end) {
    const s = this.start;
    /** @type {Spin} */
    const spin = {
      id: s.id, t: s.t, offset: s.offset,
      ...(s.deviceId ? { deviceId: s.deviceId } : {}),
      dir: this.dir, launch: round(s.launch, 3), push: round(s.push, 1), dragMs: Math.round(s.dragMs), dragTurns: round(s.dragTurns, 3),
      pxs: Math.round(s.pxs), pointer: s.pointer,
      ...(s.pressure !== undefined ? { pressure: round(s.pressure, 2) } : {}),
      pointerEvents: s.pointerEvents, clicks: this.clicks, clickAt: this.clickAt, turns: round(this.turns, 3),
      hangMs: Math.round(this.elapsed * 1000), end, trace: this.trace,
    };
    return spin;
  }
}

/** @param {number} n @param {number} places */
function round(n, places) {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

/** Every input and wheel event in one spin: the grab's pointer events, the release, each click, and the stop or catch. @param {Spin} s */
export function eventCount(s) {
  return s.pointerEvents + 1 + s.clicks + 1;
}

/** The gap between the last two clicks, in ms: how slowly the wheel crept to a stop. 0 when there were fewer than two. @param {Spin} s */
export function lastGapMs(s) {
  const c = s.clickAt;
  return c.length >= 2 ? c[c.length - 1] - c[c.length - 2] : 0;
}

/**
 * Totals and bests over all spins.
 * @param {Spin[]} spins
 */
export function summarize(spins) {
  const t = {
    spins: spins.length, clicks: 0, turns: 0, hangMs: 0, events: 0, clockwise: 0, counter: 0,
    longestHangMs: 0, fastestLaunch: 0, hardestPush: 0, mostClicks: 0, mostTurns: 0, caught: 0,
  };
  for (const s of spins) {
    t.clicks += s.clicks;
    t.turns += s.turns;
    t.hangMs += s.hangMs;
    t.events += eventCount(s);
    if (s.dir === 1) t.clockwise++;
    else t.counter++;
    if (s.end === "caught") t.caught++;
    t.longestHangMs = Math.max(t.longestHangMs, s.hangMs);
    t.fastestLaunch = Math.max(t.fastestLaunch, s.launch);
    t.hardestPush = Math.max(t.hardestPush, s.push);
    t.mostClicks = Math.max(t.mostClicks, s.clicks);
    t.mostTurns = Math.max(t.mostTurns, s.turns);
  }
  return { ...t, averageHangMs: spins.length ? t.hangMs / spins.length : 0 };
}

/** @param {any} v @param {number} lo @param {number} hi @returns {number | null} */
function num(v, lo, hi) {
  return typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null;
}

/** @param {any} v @param {number} max @returns {number[] | null} a list of non-negative integers, or null */
function ints(v, max) {
  if (!Array.isArray(v)) return null;
  const out = [];
  for (const x of v.slice(0, max)) {
    const n = num(x, 0, 1e9);
    if (n === null) return null;
    out.push(Math.round(n));
  }
  return out;
}

/**
 * A spin read from a backup file, copying only the fields it knows, or null when it is not a usable record. `cleanId` makes
 * a device id from what the file holds (`cleanDeviceId` from browser-data.js).
 * @param {any} raw @param {(v: any) => string | undefined} cleanId @returns {Spin | null}
 */
export function cleanSpin(raw, cleanId) {
  if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !raw.id || raw.id.length > 80) return null;
  const t = num(raw.t, 1, 4e12);
  const offset = num(raw.offset, -1440, 1440);
  const launch = num(raw.launch, 0, MAX_LAUNCH * 2);
  const hangMs = num(raw.hangMs, 0, 3.6e6);
  const clicks = num(raw.clicks, 0, 1e6);
  const turns = num(raw.turns, 0, 1e6);
  const clickAt = ints(raw.clickAt ?? [], MAX_CLICKS);
  const trace = ints(raw.trace ?? [], MAX_TRACE);
  if (t === null || launch === null || hangMs === null || clicks === null || turns === null || !clickAt || !trace) return null;
  const pressure = num(raw.pressure, 0, 1);
  const deviceId = cleanId(raw.deviceId);
  return {
    id: raw.id, t, offset: offset ?? 0,
    ...(deviceId ? { deviceId } : {}),
    dir: raw.dir === -1 ? -1 : 1,
    launch, push: num(raw.push, 0, 1e5) ?? 0, dragMs: num(raw.dragMs, 0, 3.6e6) ?? 0, dragTurns: num(raw.dragTurns, 0, 1e4) ?? 0,
    pxs: num(raw.pxs, 0, 1e6) ?? 0,
    pointer: raw.pointer === "touch" || raw.pointer === "pen" ? raw.pointer : "mouse",
    ...(pressure !== null ? { pressure } : {}),
    pointerEvents: Math.round(num(raw.pointerEvents, 0, 1e6) ?? 0),
    clicks: Math.round(clicks), clickAt, turns, hangMs: Math.round(hangMs),
    end: raw.end === "caught" ? "caught" : "stopped", trace,
  };
}

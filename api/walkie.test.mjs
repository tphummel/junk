// Tests for Walkie's track logic (web/walkie/track.js): stats, fitting a track to a drawing, and the export formats.
// Run with `npm test`.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cleanPoint, defaultName, distanceBetween, elevationGain, exportable, fitTrack, formatClock, formatDistance, formatPace, gapTime, scaleBar, segmentStarts,
  segments, toCSV, toGeoJSON, toGPX, toKML, toTCX, trackDistance, walkStats,
} from "../web/walkie/track.js";

const T0 = Date.UTC(2026, 11, 20, 14, 0, 0);
/** @type {import("../web/walkie/track.js").Walk} */
const walk = {
  id: "w1", name: "Lunch <loop> & back", startedAt: T0, endedAt: T0 + 3000, offset: -300, deviceId: "0b9d7a54-1c1e-4f0c-8f1e-2b6f2a8c9d10", updatedAt: T0 + 3000,
  track: [[0, 40.0, -75.0, 10, 5], [1000, 40.0005, -75.0, 12, 6], [2000, 40.001, -75.0, 20, null], [3000, 40.001, -75.0005, 21, 4]],
};

test("distance: one degree of latitude is about 111 km", () => {
  assert.ok(Math.abs(distanceBetween([0, 0, 0, null, null], [0, 1, 0, null, null]) - 111195) < 100);
  assert.equal(trackDistance([]), 0);
  assert.ok(Math.abs(trackDistance(walk.track) - (111.2 * 2 * 0.5 + 42.6)) < 3);
});

test("elevation gain ignores noise under 3 m", () => {
  const p = (/** @type {number} */ a) => /** @type {any} */ ([0, 0, 0, a, null]);
  assert.equal(elevationGain([p(10), p(11), p(10.5), p(12)]), 0);
  assert.equal(elevationGain([p(10), p(15), p(14), p(20)]), 10);
  assert.equal(elevationGain([p(null)]), 0);
});

test("stats, names and formatting", () => {
  const s = walkStats(walk);
  assert.equal(s.duration, 3000);
  assert.equal(s.points, 4);
  assert.equal(defaultName(T0, -300), "Morning walk", "9:00 in the walker's own time");
  assert.equal(defaultName(T0, 0), "Afternoon walk");
  assert.equal(formatClock(3725000), "1:02:05");
  assert.equal(formatClock(65000), "01:05");
  assert.equal(formatDistance(420.4, "km"), "420 m");
  assert.equal(formatDistance(2310, "km"), "2.31 km");
  assert.equal(formatDistance(1609.344, "mi"), "1.00 mi");
  assert.equal(formatDistance(30, "mi"), "98 ft");
  assert.equal(formatPace(0.72, "km"), "12:00 /km");
  assert.equal(formatPace(null, "km"), "–");
});

test("scale bar picks a round length that fits", () => {
  assert.deepEqual(scaleBar(130, "km"), { meters: 100, label: "100 m" });
  assert.deepEqual(scaleBar(2600, "km"), { meters: 2000, label: "2 km" });
  assert.equal(scaleBar(300, "mi").label, "500 ft");
});

test("fitTrack keeps the track inside the drawing, north up, and gives a barely-moving walk a minimum span", () => {
  const { points } = fitTrack(walk.track, 600, 400);
  for (const [x, y] of points) assert.ok(x >= 28 && x <= 572 && y >= 28 && y <= 372);
  assert.ok(points[2][1] < points[0][1], "going north moves up the screen");
  const still = fitTrack([[0, 40, -75, null, null], [1000, 40.000001, -75, null, null]], 600, 400);
  assert.ok(Math.abs(still.points[0][0] - 300) < 1 && still.metersPerUnit < 1, "a still walk is not blown up to the whole drawing");
  assert.deepEqual(fitTrack([], 600, 400).points, []);
});

test("cleanPoint rounds and rejects bad positions", () => {
  assert.deepEqual(cleanPoint([1000.4, 40.12345678, -75.1, 10.04, 5.6]), [1000, 40.123457, -75.1, 10, 6]);
  assert.deepEqual(cleanPoint([0, 1, 2]), [0, 1, 2, null, null]);
  assert.equal(cleanPoint([0, 91, 0]), null);
  assert.equal(cleanPoint([-1, 0, 0]), null);
  assert.equal(cleanPoint("x"), null);
});

test("GeoJSON: a line with times, the device, and no walks without a position", () => {
  const empty = { ...walk, id: "w2", track: [] };
  const g = toGeoJSON([walk, empty], { id: "d", label: "Phone" });
  assert.equal(g.type, "FeatureCollection");
  assert.deepEqual(g.device, { id: "d", label: "Phone" });
  assert.equal(g.features.length, 1);
  const f = g.features[0];
  assert.equal(f.geometry.type, "LineString");
  assert.deepEqual(f.geometry.coordinates[0], [-75, 40, 10], "longitude first, then latitude and altitude");
  assert.equal(f.properties.coordinateProperties.times[1], "2026-12-20T14:00:01.000Z");
  assert.deepEqual(f.properties.coordinateProperties.accuracies, [5, 6, null, 4]);
  assert.equal(f.properties.durationSeconds, 3);
  assert.equal(toGeoJSON([{ ...walk, track: [walk.track[0]] }]).features[0].geometry.type, "Point");
  assert.deepEqual(exportable([empty]), []);
});

test("GPX, KML, TCX and CSV carry every point and escape names", () => {
  const gpx = toGPX([walk]);
  assert.equal(gpx.match(/<trkpt /g)?.length, 4);
  assert.ok(gpx.includes("<name>Lunch &lt;loop&gt; &amp; back</name>"));
  assert.ok(gpx.includes('<trkpt lat="40.0005" lon="-75"><ele>12</ele><time>2026-12-20T14:00:01.000Z</time></trkpt>'));
  const kml = toKML([walk]);
  assert.equal(kml.match(/<gx:coord>/g)?.length, 4);
  assert.ok(kml.includes("<gx:coord>-75 40 10</gx:coord>"));
  const tcx = toTCX([walk]);
  assert.equal(tcx.match(/<Trackpoint>/g)?.length, 4);
  assert.ok(tcx.includes("<TotalTimeSeconds>3</TotalTimeSeconds>"));
  const rows = toCSV([walk]).trim().split("\n");
  assert.equal(rows.length, 5);
  assert.equal(rows[1], 'w1,Lunch <loop> & back,2026-12-20T14:00:00.000Z,0,40,-75,10,5,1');
  assert.ok(toCSV([{ ...walk, name: 'a,"b"' }]).includes('"a,""b"""'));
  for (const text of [gpx, kml, tcx]) assert.ok(text.startsWith('<?xml version="1.0"'));
});

// A walk with the phone locked for a minute in the middle: two stretches of two fixes, 60 s apart.
/** @type {import("../web/walkie/track.js").Walk} */
const gappy = {
  ...walk, id: "g1", endedAt: T0 + 63000,
  track: [[0, 40.0, -75.0, 10, 5], [1000, 40.0005, -75.0, 12, 5], [61000, 40.01, -75.0, 12, 5], [62000, 40.0105, -75.0, 12, 5]],
};

test("gaps: found from the time between fixes, left out of distance, and out of pace", () => {
  assert.deepEqual(segmentStarts(gappy.track), [0, 2]);
  assert.deepEqual(segmentStarts([]), []);
  assert.deepEqual(segments(gappy.track).map((s) => s.length), [2, 2]);
  assert.equal(gapTime(gappy.track), 60000);
  assert.equal(segmentStarts(walk.track).length, 1, "fixes one second apart are not a gap");
  const s = walkStats(gappy);
  assert.equal(s.gaps, 1);
  assert.equal(s.gapMs, 60000);
  assert.ok(Math.abs(s.distance - 111.2) < 1, "only the two short stretches count, not the 1.1 km between them");
  assert.ok(Math.abs((s.secondsPerMeter ?? 0) * s.distance - 3) < 0.01, "pace uses the 3 s that were tracked");
});

test("gaps split the track in every export format", () => {
  const g = toGeoJSON([gappy]).features[0];
  assert.equal(g.geometry.type, "MultiLineString");
  assert.equal(g.geometry.coordinates.length, 2);
  assert.equal(g.properties.coordinateProperties.times.length, 2, "times follow the same nesting");
  assert.equal(toGeoJSON([{ ...gappy, track: [gappy.track[0], gappy.track[2], gappy.track[3]] }]).features[0].geometry.coordinates[0].length, 2, "a lone fix is doubled so the line stays valid");
  assert.equal(toGPX([gappy]).match(/<trkseg>/g)?.length, 2);
  assert.equal(toKML([gappy]).match(/<gx:Track>/g)?.length, 2);
  assert.ok(toKML([gappy]).includes("<gx:MultiTrack>"));
  assert.equal(toKML([walk]).includes("MultiTrack"), false);
  const tcx = toTCX([gappy]);
  assert.equal(tcx.match(/<Track>/g)?.length, 2);
  assert.ok(!tcx.includes("<DistanceMeters>1112"), "TCX distance does not count the gap");
  assert.deepEqual(toCSV([gappy]).trim().split("\n").slice(1).map((r) => r.split(",").pop()), ["1", "1", "2", "2"]);
});

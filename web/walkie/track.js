// Walkie track logic: distance and stats, fitting a track to a drawing, and the export formats. No page state, no storage.
// A track point is [ms since the walk started, latitude, longitude, altitude in meters or null, accuracy in meters or null].

/** @typedef {[number, number, number, number | null, number | null]} Point */
/** @typedef {{ id: string, name: string, startedAt: number, endedAt: number, offset: number, deviceId?: string, updatedAt?: number, track: Point[] }} Walk */

const EARTH = 6371008.8;
/** Fixes less precise than this are not kept. */
export const MAX_ACCURACY = 100;

const rad = (/** @type {number} */ d) => (d * Math.PI) / 180;

/** Meters between two points on the ground. @param {Point} a @param {Point} b */
export function distanceBetween(a, b) {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[2] - a[2]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Fixes further apart in time than this are a gap: tracking was interrupted (phone locked, app in the background, no signal). */
export const GAP_MS = 5000;

/** Index where each unbroken stretch of the track begins; the first is 0. @param {Point[]} track */
export function segmentStarts(track) {
  const starts = track.length ? [0] : [];
  for (let i = 1; i < track.length; i++) if (track[i][0] - track[i - 1][0] > GAP_MS) starts.push(i);
  return starts;
}

/** The track as unbroken stretches. @param {Point[]} track */
export function segments(track) {
  const starts = segmentStarts(track);
  return starts.map((from, i) => track.slice(from, starts[i + 1] ?? track.length));
}

/** Milliseconds the track was interrupted for in total. @param {Point[]} track */
export function gapTime(track) {
  let sum = 0;
  for (let i = 1; i < track.length; i++) if (track[i][0] - track[i - 1][0] > GAP_MS) sum += track[i][0] - track[i - 1][0];
  return sum;
}

/** Total meters along a track. Gaps add nothing, since nothing says how the walker got across them. @param {Point[]} track */
export function trackDistance(track) {
  let sum = 0;
  for (let i = 1; i < track.length; i++) if (track[i][0] - track[i - 1][0] <= GAP_MS) sum += distanceBetween(track[i - 1], track[i]);
  return sum;
}

/** Meters climbed, ignoring changes under 3 m so GPS noise does not add up. @param {Point[]} track */
export function elevationGain(track) {
  let gain = 0;
  let base = null;
  for (const p of track) {
    const alt = p[3];
    if (alt === null || !Number.isFinite(alt)) continue;
    if (base === null) { base = alt; continue; }
    if (alt - base >= 3) { gain += alt - base; base = alt; } else if (base - alt >= 3) base = alt;
  }
  return gain;
}

/** @param {Walk} w */
export function walkStats(w) {
  const duration = Math.max(0, w.endedAt - w.startedAt);
  const distance = trackDistance(w.track);
  const gapMs = gapTime(w.track);
  const gaps = Math.max(0, segmentStarts(w.track).length - 1);
  // Pace counts only the time that was tracked, since the distance leaves the gaps out.
  return { duration, distance, points: w.track.length, gain: elevationGain(w.track), gaps, gapMs, secondsPerMeter: distance > 0 ? Math.max(0, duration - gapMs) / 1000 / distance : null };
}

/** "Morning walk" and so on, from the local hour where the walk started. @param {number} startedAt @param {number} offset minutes east of UTC */
export function defaultName(startedAt, offset) {
  const hour = new Date(startedAt + offset * 60000).getUTCHours();
  const part = hour < 5 ? 'Night' : hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : hour < 21 ? 'Evening' : 'Night';
  return `${part} walk`;
}

/** @param {number} ms */
export function formatClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

const M_PER_MI = 1609.344;
const M_PER_FT = 0.3048;

/** @param {number} meters @param {'km' | 'mi'} units */
export function formatDistance(meters, units) {
  if (units === 'mi') {
    return meters < M_PER_MI / 10 ? `${Math.round(meters / M_PER_FT)} ft` : `${(meters / M_PER_MI).toFixed(2)} mi`;
  }
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(2)} km`;
}

/** Pace as minutes:seconds per km or mile, or a dash when there is no distance. @param {number | null} secondsPerMeter @param {'km' | 'mi'} units */
export function formatPace(secondsPerMeter, units) {
  if (!secondsPerMeter || !Number.isFinite(secondsPerMeter)) return '–';
  const s = Math.round(secondsPerMeter * (units === 'mi' ? M_PER_MI : 1000));
  if (s >= 100 * 60) return '–';
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} /${units}`;
}

/** @param {number} meters @param {'km' | 'mi'} units */
export function formatElevation(meters, units) {
  return units === 'mi' ? `${Math.round(meters / M_PER_FT)} ft` : `${Math.round(meters)} m`;
}

/** A round length for a scale bar that is at most `maxMeters` long, with its label. @param {number} maxMeters @param {'km' | 'mi'} units */
export function scaleBar(maxMeters, units) {
  const feet = units === 'mi';
  const unit = feet ? M_PER_FT : 1;
  const max = maxMeters / unit;
  const steps = [1, 2, 5];
  let best = 1;
  for (let mag = 1; mag <= 1e7; mag *= 10) for (const s of steps) if (s * mag <= max) best = s * mag;
  const meters = best * unit;
  let label;
  if (feet) label = best >= 5280 ? `${best / 5280} mi` : `${best} ft`;
  else label = best >= 1000 ? `${best / 1000} km` : `${best} m`;
  return { meters, label };
}

/**
 * Fit a track into a width by height drawing, north up, with no stretching. Returns screen points and how many meters one
 * unit of the drawing is. A track that barely moved still fits a span of at least `minSpan` meters.
 * @param {Point[]} track @param {number} width @param {number} height @param {number} [pad] @param {number} [minSpan]
 */
export function fitTrack(track, width, height, pad = 28, minSpan = 80) {
  if (track.length === 0) return { points: /** @type {[number, number][]} */ ([]), metersPerUnit: 1 };
  const lat0 = track.reduce((s, p) => s + p[1], 0) / track.length;
  const lon0 = track.reduce((s, p) => s + p[2], 0) / track.length;
  const kx = (Math.PI / 180) * EARTH * Math.cos(rad(lat0));
  const ky = (Math.PI / 180) * EARTH;
  const xy = track.map((p) => [(p[2] - lon0) * kx, -(p[1] - lat0) * ky]);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of xy) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  const spanX = Math.max(maxX - minX, minSpan);
  const spanY = Math.max(maxY - minY, minSpan);
  const unitsPerMeter = Math.min((width - 2 * pad) / spanX, (height - 2 * pad) / spanY);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const points = /** @type {[number, number][]} */ (xy.map(([x, y]) => [round(width / 2 + (x - cx) * unitsPerMeter, 1), round(height / 2 + (y - cy) * unitsPerMeter, 1)]));
  return { points, metersPerUnit: 1 / unitsPerMeter };
}

// ---------- cleaning ----------

/** @param {number} n @param {number} places */
export function round(n, places) {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

/** A track point from anything, or null when it has no usable position. @param {any} p @returns {Point | null} */
export function cleanPoint(p) {
  if (!Array.isArray(p)) return null;
  const [t, lat, lon, alt, acc] = p;
  if (![t, lat, lon].every(Number.isFinite) || t < 0 || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return [Math.round(t), round(lat, 6), round(lon, 6), Number.isFinite(alt) ? round(alt, 1) : null, Number.isFinite(acc) && acc >= 0 ? Math.round(acc) : null];
}

// ---------- export formats ----------

/** @param {string} s */
export function xml(s) {
  return String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] ?? c);
}

/** Walks that have at least one position; the formats below need one. @param {Walk[]} walks */
export function exportable(walks) {
  return walks.filter((w) => w.track.length > 0);
}

const iso = (/** @type {Walk} */ w, /** @type {Point} */ p) => new Date(w.startedAt + p[0]).toISOString();
const isoAt = (/** @type {number} */ ms) => new Date(ms).toISOString();

/** @param {Walk[]} walks @param {{ id: string, label?: string }} [device] */
export function toGeoJSON(walks, device) {
  const features = exportable(walks).map((w) => {
    const s = walkStats(w);
    const withAlt = w.track.every((p) => p[3] !== null);
    const coord = (/** @type {Point} */ p) => (withAlt ? [p[2], p[1], p[3]] : [p[2], p[1]]);
    // After a gap the track becomes a MultiLineString, one line per stretch; a stretch of one fix is doubled to stay a valid line.
    const parts = segments(w.track).map((seg) => (seg.length === 1 ? [seg[0], seg[0]] : seg));
    const multi = parts.length > 1;
    const shape = (/** @type {(p: Point) => any} */ f) => (multi ? parts.map((seg) => seg.map(f)) : w.track.map(f));
    /** @type {Record<string, any>} */
    const coordinateProperties = { times: shape((p) => iso(w, p)) };
    if (w.track.some((p) => p[4] !== null)) coordinateProperties.accuracies = shape((p) => p[4]);
    return {
      type: 'Feature',
      id: w.id,
      properties: {
        name: w.name,
        startedAt: isoAt(w.startedAt),
        endedAt: isoAt(w.endedAt),
        durationSeconds: Math.round(s.duration / 1000),
        distanceMeters: Math.round(s.distance),
        utcOffsetMinutes: w.offset,
        ...(w.deviceId ? { deviceId: w.deviceId } : {}),
        coordinateProperties,
      },
      geometry: multi ? { type: 'MultiLineString', coordinates: parts.map((seg) => seg.map(coord)) }
        : w.track.length === 1 ? { type: 'Point', coordinates: coord(w.track[0]) } : { type: 'LineString', coordinates: w.track.map(coord) },
    };
  });
  return { type: 'FeatureCollection', ...(device ? { device } : {}), features };
}

/** @param {Walk[]} walks */
export function toGPX(walks) {
  const list = exportable(walks);
  const trks = list.map((w) => {
    const segs = segments(w.track).map((seg) => {
      const pts = seg.map((p) => `      <trkpt lat="${p[1]}" lon="${p[2]}">${p[3] !== null ? `<ele>${p[3]}</ele>` : ''}<time>${iso(w, p)}</time></trkpt>`).join('\n');
      return `    <trkseg>\n${pts}\n    </trkseg>`;
    }).join('\n');
    return `  <trk>\n    <name>${xml(w.name)}</name>\n${segs}\n  </trk>`;
  });
  const time = list.length ? `<time>${isoAt(Math.min(...list.map((w) => w.startedAt)))}</time>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Walkie" xmlns="http://www.topografix.com/GPX/1/1">\n  <metadata><name>Walkie</name>${time}</metadata>\n${trks.join('\n')}\n</gpx>\n`;
}

/** @param {Walk[]} walks */
export function toKML(walks) {
  const marks = exportable(walks).map((w) => {
    const s = walkStats(w);
    const tracks = segments(w.track).map((seg) => {
      const whens = seg.map((p) => `        <when>${iso(w, p)}</when>`).join('\n');
      const coords = seg.map((p) => `        <gx:coord>${p[2]} ${p[1]} ${p[3] ?? 0}</gx:coord>`).join('\n');
      return `      <gx:Track>\n${whens}\n${coords}\n      </gx:Track>`;
    });
    const geometry = tracks.length > 1 ? `      <gx:MultiTrack>\n${tracks.join('\n')}\n      </gx:MultiTrack>` : tracks[0];
    return `    <Placemark>\n      <name>${xml(w.name)}</name>\n      <description>${xml(`${Math.round(s.distance)} m in ${Math.round(s.duration / 1000)} s`)}</description>\n      <TimeSpan><begin>${isoAt(w.startedAt)}</begin><end>${isoAt(w.endedAt)}</end></TimeSpan>\n${geometry}\n    </Placemark>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">\n  <Document>\n    <name>Walkie</name>\n${marks.join('\n')}\n  </Document>\n</kml>\n`;
}

/** @param {Walk[]} walks */
export function toTCX(walks) {
  const acts = exportable(walks).map((w) => {
    const s = walkStats(w);
    let run = 0;
    const pts = segments(w.track).map((seg) => {
      const rows = seg.map((p, i) => {
        if (i > 0) run += distanceBetween(seg[i - 1], p);
        return `            <Trackpoint><Time>${iso(w, p)}</Time><Position><LatitudeDegrees>${p[1]}</LatitudeDegrees><LongitudeDegrees>${p[2]}</LongitudeDegrees></Position>${p[3] !== null ? `<AltitudeMeters>${p[3]}</AltitudeMeters>` : ''}<DistanceMeters>${round(run, 1)}</DistanceMeters></Trackpoint>`;
      }).join('\n');
      return `        <Track>\n${rows}\n        </Track>`;
    }).join('\n');
    return `    <Activity Sport="Other">\n      <Id>${isoAt(w.startedAt)}</Id>\n      <Lap StartTime="${isoAt(w.startedAt)}">\n        <TotalTimeSeconds>${Math.round(s.duration / 1000)}</TotalTimeSeconds>\n        <DistanceMeters>${round(s.distance, 1)}</DistanceMeters>\n        <Calories>0</Calories>\n        <Intensity>Active</Intensity>\n        <TriggerMethod>Manual</TriggerMethod>\n${pts}\n      </Lap>\n      <Notes>${xml(w.name)}</Notes>\n    </Activity>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">\n  <Activities>\n${acts.join('\n')}\n  </Activities>\n</TrainingCenterDatabase>\n`;
}

/** @param {string} v */
const csv = (v) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** @param {Walk[]} walks */
export function toCSV(walks) {
  const rows = ['walk_id,walk_name,time,elapsed_seconds,latitude,longitude,altitude_meters,accuracy_meters,segment'];
  for (const w of exportable(walks)) {
    segments(w.track).forEach((seg, n) => {
      for (const p of seg) rows.push([csv(w.id), csv(w.name), iso(w, p), round(p[0] / 1000, 3), p[1], p[2], p[3] ?? '', p[4] ?? '', n + 1].join(','));
    });
  }
  return rows.join('\n') + '\n';
}

/** The export formats a walk can be saved as. */
export const FORMATS = [
  { key: 'geojson', label: 'GeoJSON', ext: 'geojson', mime: 'application/geo+json' },
  { key: 'gpx', label: 'GPX', ext: 'gpx', mime: 'application/gpx+xml' },
  { key: 'kml', label: 'KML', ext: 'kml', mime: 'application/vnd.google-earth.kml+xml' },
  { key: 'tcx', label: 'TCX', ext: 'tcx', mime: 'application/vnd.garmin.tcx+xml' },
  { key: 'csv', label: 'CSV', ext: 'csv', mime: 'text/csv' },
];

/** The text of an export. @param {string} key @param {Walk[]} walks @param {{ id: string, label?: string }} [device] */
export function render(key, walks, device) {
  switch (key) {
    case 'geojson': return JSON.stringify(toGeoJSON(walks, device), null, 2) + '\n';
    case 'gpx': return toGPX(walks);
    case 'kml': return toKML(walks);
    case 'tcx': return toTCX(walks);
    case 'csv': return toCSV(walks);
    default: throw new Error(`unknown format ${key}`);
  }
}

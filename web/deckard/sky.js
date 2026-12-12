// Date facts for a card: the calendar, the moon, and (when there is a location) sunrise and sunset. Pure and offline: everything is
// computed from the card's date, so nothing is stored and nothing is looked up.

const DAY_MS = 86400000;
const rad = Math.PI / 180;

/** @param {string} key YYYY-MM-DD @returns {number} midnight UTC of that date */
const utc = (key) => {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};

/** ISO 8601 week number and the year it belongs to (the week with the year's first Thursday is week 1). @param {string} key */
export function isoWeek(key) {
  const d = new Date(utc(key));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 3); // the Thursday of this week
  const year = d.getUTCFullYear();
  const jan4 = Date.UTC(year, 0, 4);
  const week = 1 + Math.round(((d.getTime() - jan4) / DAY_MS - 3 + ((new Date(jan4).getUTCDay() + 6) % 7)) / 7);
  return { week, year };
}

/** @param {string} key */
export function dayOfYear(key) {
  const y = Number(key.slice(0, 4));
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return { day: Math.round((utc(key) - Date.UTC(y, 0, 1)) / DAY_MS) + 1, of: leap ? 366 : 365 };
}

/** Meteorological season; the southern hemisphere (negative latitude) is six months off. @param {string} key @param {number} [lat] */
export function season(key, lat = 1) {
  const m = Number(key.slice(5, 7));
  const north = ["winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "autumn", "autumn", "autumn", "winter"][m - 1];
  const flip = /** @type {Record<string, string>} */ ({ winter: "summer", summer: "winter", spring: "autumn", autumn: "spring" });
  return lat < 0 ? flip[north] : north;
}

const SYNODIC = 29.530588853; // days from one new moon to the next
const NEW_MOON = Date.UTC(2000, 0, 6, 18, 14); // a known new moon

/**
 * The moon on that date (at noon UTC), from the mean lunar cycle: good to within about a day, which is plenty for a name and a rough
 * percent lit.
 * @param {string} key @returns {{ name: string, lit: number, age: number }}
 */
export function moonPhase(key) {
  const days = (utc(key) + DAY_MS / 2 - NEW_MOON) / DAY_MS;
  const age = ((days % SYNODIC) + SYNODIC) % SYNODIC;
  const f = age / SYNODIC;
  const names = [[0.0338, "new moon"], [0.2162, "waxing crescent"], [0.2838, "first quarter"], [0.4662, "waxing gibbous"], [0.5338, "full moon"], [0.7162, "waning gibbous"], [0.7838, "last quarter"], [0.9662, "waning crescent"]];
  return { name: /** @type {string} */ ((names.find(([max]) => f < /** @type {number} */ (max)) ?? [1, "new moon"])[1]), lit: Math.round(((1 - Math.cos(2 * Math.PI * f)) / 2) * 100), age };
}

/**
 * Sunrise and sunset (UTC milliseconds) on that date at a place, from the NOAA solar equations: within a couple of minutes outside the
 * polar circles. Near the poles the sun may not rise or set at all.
 * @param {string} key @param {number} lat degrees north @param {number} lon degrees east
 * @returns {{ rise: number, set: number } | { polar: "day" | "night" }}
 */
export function sunTimes(key, lat, lon) {
  const n = Math.round((utc(key) + DAY_MS / 2 - Date.UTC(2000, 0, 1, 12)) / DAY_MS); // days since J2000
  const jStar = n - lon / 360; // mean solar time at this longitude
  const M = (((357.5291 + 0.98560028 * jStar) % 360) + 360) % 360;
  const C = 1.9148 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 0.0003 * Math.sin(3 * M * rad);
  const lambda = (((M + C + 180 + 102.9372) % 360) + 360) % 360; // the sun's ecliptic longitude
  const transit = 2451545 + jStar + 0.0053 * Math.sin(M * rad) - 0.0069 * Math.sin(2 * lambda * rad);
  const sinDec = Math.sin(lambda * rad) * Math.sin(23.4397 * rad);
  const cosDec = Math.sqrt(1 - sinDec * sinDec);
  const cosH = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * sinDec) / (Math.cos(lat * rad) * cosDec);
  if (cosH > 1) return { polar: "night" };
  if (cosH < -1) return { polar: "day" };
  const H = Math.acos(cosH) / rad; // half the day, in degrees of the sun's turn
  const ms = (/** @type {number} */ jd) => (jd - 2440587.5) * DAY_MS;
  return { rise: ms(transit - H / 360), set: ms(transit + H / 360) };
}

const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
/** "7:01 AM" for a UTC moment shown at a UTC offset. @param {number} ms @param {number} offset minutes */
const clock = (ms, offset) => {
  const d = new Date(ms + offset * 60000);
  const h = d.getUTCHours();
  return `${h % 12 || 12}:${two(d.getUTCMinutes())} ${h >= 12 ? "PM" : "AM"}`;
};

/** Local noon of a date in the device's time zone (ms): a moment of that day to read the zone's offset and daylight saving status at. @param {string} key */
export const noonOf = (key) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d, 12).getTime();
};

/**
 * The device's time zone at a moment: its IANA name (such as America/New_York), its short name (EST), its UTC offset in minutes, and whether
 * daylight saving time is in effect. `dst` is left out when the zone has no daylight saving time that year. Daylight saving time is the
 * offset that is larger than the zone's smaller one of January and July.
 * @param {number} at
 * @returns {{ zone: string, abbr: string, offset: number, dst?: boolean }}
 */
export function zoneFacts(at) {
  const when = new Date(at);
  const offset = -when.getTimezoneOffset() || 0; // `|| 0` turns -0 (a zone at UTC) into 0
  const year = when.getFullYear();
  const jan = -new Date(year, 0, 1).getTimezoneOffset();
  const jul = -new Date(year, 6, 1).getTimezoneOffset();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  const abbr = new Intl.DateTimeFormat("en-US", { timeZoneName: "short" }).formatToParts(when).find((p) => p.type === "timeZoneName")?.value || "";
  return { zone, abbr, offset, ...(jan !== jul ? { dst: offset > Math.min(jan, jul) } : {}) };
}

/** The sunrise and sunset kept on a card's place, in the shape sunTimes gives. @param {{ rise?: number, set?: number, polar?: "day" | "night" } | undefined} place */
export const placeSun = (place) => (place?.polar ? { polar: place.polar } : place?.rise != null && place?.set != null ? { rise: place.rise, set: place.set } : undefined);

/**
 * Everything about a date. The sun comes from the card's stored place if it has one, otherwise from the location if there is one.
 * @param {string} key @param {{ lat: number, lon: number } | undefined} [loc] @param {{ offset: number, zone?: string, abbr?: string, dst?: boolean, rise?: number, set?: number, polar?: "day" | "night" } | undefined} [place]
 */
export function dateFacts(key, loc, place) {
  const { week, year } = isoWeek(key);
  const { day, of } = dayOfYear(key);
  return {
    weekday: new Date(utc(key)).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }),
    week, weekYear: year, day, daysInYear: of,
    season: season(key, loc?.lat),
    moon: moonPhase(key),
    place,
    sun: placeSun(place) ?? (loc ? sunTimes(key, loc.lat, loc.lon) : undefined),
  };
}

/** Where a moment falls in that day's light: "before sunrise", "daytime" or "after sunset". @param {ReturnType<typeof sunTimes> | undefined} sun @param {number} at */
export function dayPart(sun, at) {
  if (!sun) return undefined;
  if ("polar" in sun) return sun.polar === "day" ? "daytime" : "after dark";
  return at < sun.rise ? "before sunrise" : at <= sun.set ? "daytime" : "after sunset";
}

/** "UTC-05:00". @param {number} minutes */
const offsetText = (minutes) => `UTC${minutes < 0 ? "-" : "+"}${two(Math.floor(Math.abs(minutes) / 60))}:${two(Math.abs(minutes) % 60)}`;

/** "America/New_York (EST, standard time)", "Asia/Kolkata (GMT+5:30)", or just the offset when the name is not known. @param {{ offset: number, zone?: string, abbr?: string, dst?: boolean }} place */
export function zoneText(place) {
  const name = place.zone || offsetText(place.offset);
  const bits = [place.abbr, place.dst === true ? "daylight saving time" : place.dst === false ? "standard time" : ""].filter(Boolean);
  return bits.length ? `${name} (${bits.join(", ")})` : name;
}

/** One readable line. @param {ReturnType<typeof dateFacts>} f @param {number} offset the UTC offset to show sunrise and sunset in, in minutes; the place's own offset wins when there is one */
export function describeFacts(f, offset) {
  const shown = f.place?.offset ?? offset;
  const out = [f.weekday, `week ${f.week}`, `day ${f.day} of ${f.daysInYear}`, f.season, `${f.moon.name}, ${f.moon.lit}% lit`];
  if (f.place) out.push(zoneText(f.place));
  if (f.sun) {
    if ("polar" in f.sun) out.push(f.sun.polar === "day" ? "the sun does not set" : "the sun does not rise");
    else {
      const mins = Math.round((f.sun.set - f.sun.rise) / 60000);
      out.push(`sunrise ${clock(f.sun.rise, shown)}`, `sunset ${clock(f.sun.set, shown)}`, `${Math.floor(mins / 60)}h ${two(mins % 60)}m of daylight`);
    }
  }
  return out.join(" · ");
}

/** Great-circle distance in kilometers between two places (haversine). @param {{ lat: number, lon: number }} a @param {{ lat: number, lon: number }} b */
export function distanceKm(a, b) {
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "34.021296, -118.420355 (±6 m), elevation 71 m, moving 1.4 m/s": a location as one phrase. @param {{ lat: number, lon: number, acc?: number, alt?: number, speed?: number }} loc */
export const locText = (loc) =>
  `${loc.lat}, ${loc.lon}${loc.acc != null ? ` (±${loc.acc} m)` : ""}${loc.alt != null ? `, elevation ${loc.alt.toLocaleString("en-US")} m` : ""}${loc.speed ? `, moving ${loc.speed} m/s` : ""}`;

/** Sentence about a device: "iPhone · portrait · Home Screen app · dark mode · en-US · online". @param {{ name?: string, orientation?: string, app?: boolean, scheme?: string, lang?: string, online?: boolean }} d */
export const deviceText = (d) =>
  [d.name, d.orientation, d.app === undefined ? "" : d.app ? "Home Screen app" : "in the browser", d.scheme && `${d.scheme} mode`, d.lang, d.online === undefined ? "" : d.online ? "online" : "offline"].filter(Boolean).join(" · ");

/** "under 1 km", "4.2 km", "10,838 km". @param {number} km */
export const distanceText = (km) => (km < 1 ? "under 1 km" : km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km).toLocaleString("en-US")} km`);

/**
 * A checkpoint as one line: the zone it was taken in, where, and how far that is from the card's first location (when it has one).
 * @param {{ offset: number, zone?: string, abbr?: string, dst?: boolean, loc: { lat: number, lon: number, acc?: number, alt?: number, speed?: number } }} cp
 * @param {{ lat: number, lon: number } | undefined} from
 */
export function describeCheckpoint(cp, from) {
  const bits = [zoneText(cp), locText(cp.loc)];
  if (from) bits.push(`${distanceText(distanceKm(from, cp.loc))} from the first edit`);
  return bits.join(" · ");
}

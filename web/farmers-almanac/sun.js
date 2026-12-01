// Sunrise and sunset from latitude and longitude, using the NOAA solar position approximation
// (accurate to about a minute away from the poles). Pure math: no network, no dependencies.

const rad = Math.PI / 180;

/**
 * @param {number} year
 * @param {number} month 0-11
 * @param {number} day 1-31
 * @param {number} lat degrees north
 * @param {number} lon degrees east
 * @returns {{ sunrise: Date | null, sunset: Date | null, polar: "day" | "night" | null }}
 */
export function sunTimes(year, month, day, lat, lon) {
  const dayStart = Date.UTC(year, month, day);
  // Julian century at (approximately) local solar noon of this calendar day.
  const noonGuess = dayStart + (720 - 4 * lon) * 60000;
  const t = (noonGuess / 86400000 + 2440587.5 - 2451545) / 36525;

  const l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c =
    Math.sin(m * rad) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2 * m * rad) * (0.019993 - 0.000101 * t) +
    Math.sin(3 * m * rad) * 0.000289;
  const trueLong = l0 + c;
  const omega = 125.04 - 1934.136 * t;
  const lambda = trueLong - 0.00569 - 0.00478 * Math.sin(omega * rad);
  const eps0 = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(omega * rad);
  const decl = Math.asin(Math.sin(eps * rad) * Math.sin(lambda * rad));
  const y = Math.tan((eps / 2) * rad) ** 2;
  const eqTime =
    4 *
    (y * Math.sin(2 * l0 * rad) -
      2 * e * Math.sin(m * rad) +
      4 * e * y * Math.sin(m * rad) * Math.cos(2 * l0 * rad) -
      0.5 * y * y * Math.sin(4 * l0 * rad) -
      1.25 * e * e * Math.sin(2 * m * rad)) /
    rad;

  // Sun center 0.833 degrees below the horizon (refraction plus solar radius).
  const cosH =
    (Math.cos(90.833 * rad) - Math.sin(lat * rad) * Math.sin(decl)) / (Math.cos(lat * rad) * Math.cos(decl));
  if (cosH > 1) return { sunrise: null, sunset: null, polar: "night" };
  if (cosH < -1) return { sunrise: null, sunset: null, polar: "day" };
  const ha = Math.acos(cosH) / rad;
  const noonMin = 720 - 4 * lon - eqTime;
  return {
    sunrise: new Date(dayStart + (noonMin - 4 * ha) * 60000),
    sunset: new Date(dayStart + (noonMin + 4 * ha) * 60000),
    polar: null,
  };
}

/** Every day of `year` as { y, m, d } in calendar order. @param {number} year */
export function daysOfYear(year) {
  const out = [];
  for (let d = new Date(Date.UTC(year, 0, 1)); d.getUTCFullYear() === year; d.setUTCDate(d.getUTCDate() + 1)) {
    out.push({ y: year, m: d.getUTCMonth(), d: d.getUTCDate() });
  }
  return out;
}

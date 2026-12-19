// Month arithmetic and the grid for the History calendar. Pure: it works on months written "YYYY-MM" and days written "YYYY-MM-DD", never on
// the device's clock or time zone, so a card always lands on the date it is for.

/** The month a day is in. @param {string} key "YYYY-MM-DD" */
export const monthOf = (key) => key.slice(0, 7);

/** @param {string} ym @returns {[number, number]} year and month (1 to 12) */
const parts = (ym) => /** @type {[number, number]} */ (ym.split("-").map(Number));

/** The month `n` months after `ym` (negative goes back), carrying over the year. @param {string} ym @param {number} n */
export function shiftMonth(ym, n) {
  const [y, m] = parts(ym);
  const total = y * 12 + (m - 1) + n;
  const year = Math.floor(total / 12);
  return `${String(year).padStart(4, "0")}-${String(total - year * 12 + 1).padStart(2, "0")}`;
}

/** Keep a month between `lo` and `hi` (all "YYYY-MM", so plain string order is date order). @param {string} ym @param {string} lo @param {string} hi */
export const clampMonth = (ym, lo, hi) => (ym < lo ? lo : ym > hi ? hi : ym);

/** How many days the month has. @param {string} ym */
export function monthDays(ym) {
  const [y, m] = parts(ym);
  return new Date(Date.UTC(y, m, 0)).getUTCDate(); // day 0 of the next month is the last day of this one
}

/**
 * The weeks of a month for a calendar whose week starts on Sunday: rows of seven, each cell a "YYYY-MM-DD" or null for the blanks before the
 * 1st and after the last day.
 * @param {string} ym @returns {(string | null)[][]}
 */
export function monthWeeks(ym) {
  const [y, m] = parts(ym);
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); // 0 is Sunday
  /** @type {(string | null)[]} */
  const cells = [...Array(lead).fill(null), ...Array.from({ length: monthDays(ym) }, (_, i) => `${ym}-${String(i + 1).padStart(2, "0")}`)];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}

/** "December 2026". @param {string} ym @param {string | string[]} [locale] */
export function monthLabel(ym, locale = "en-US") {
  const [y, m] = parts(ym);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(locale, { month: "long", year: "numeric", timeZone: "UTC" });
}

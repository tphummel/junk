#!/usr/bin/env node
// Write a show journal's reference data (web/<name>/data.js) from TVmaze, the source for every show journal (ADR 0011).
//
//   node skill/new-show-journal/scripts/fetch-tvmaze.mjs <app> <tvmaze-show-id> [out-file]
//
// <app> is the page's name (`friends`). The default out-file is web/<app>/data.js. Needs api.tvmaze.com on the network
// allowlist. It makes about one request per episode (guest casts), politely, and takes a few minutes for a long show.
// The result is committed; pages never call TVmaze at runtime. Run it again to refresh, and review the diff.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const API = "https://api.tvmaze.com";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** GET JSON, backing off on rate limits (429) and server errors. @param {string} path */
async function get(path) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(API + path, { headers: { accept: "application/json" } });
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    if (res.status !== 429 && res.status < 500) throw new Error(`${path}: HTTP ${res.status}`);
    await sleep(1000 * 2 ** attempt);
  }
  throw new Error(`${path}: gave up`);
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—", hellip: "…" };

/** TVmaze summaries are HTML: plain text out. @param {string | null} html */
export function plain(html) {
  return String(html ?? "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/p>\s*<p>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === "#") return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/** @param {any[]} credits TVmaze cast credits @returns {[string, string][]} [person, character], one per person and character */
export function people(credits) {
  const seen = new Set();
  const out = [];
  for (const c of credits ?? []) {
    const name = c?.person?.name;
    if (!name) continue;
    const character = c.self ? "Self" : (c.character?.name ?? "");
    const key = `${name}\u0000${character}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push([name, character]);
  }
  return out;
}

export const episodeId = (season, number) => `s${String(season).padStart(2, "0")}e${String(number).padStart(2, "0")}`;

/** Shape TVmaze's answers into the data file's shape (see SKILL.md). @param {any} show @param {any[]} episodes @param {Map<number, any[]>} guests @param {string} app */
export function build(show, episodes, guests, app) {
  const regular = episodes.filter((e) => e.type === "regular" && Number.isInteger(e.season) && Number.isInteger(e.number));
  const seasons = new Map();
  for (const e of regular) {
    if (!seasons.has(e.season)) seasons.set(e.season, []);
    seasons.get(e.season).push({
      id: episodeId(e.season, e.number),
      number: e.number,
      title: e.name,
      aired: e.airdate || "",
      minutes: e.runtime ?? show.runtime ?? null,
      synopsis: plain(e.summary),
      guests: people(guests.get(e.id)),
    });
  }
  return {
    app,
    title: show.name,
    source: { name: "TVmaze", url: show.url, licence: "CC BY-SA 4.0", licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/" },
    network: show.network?.name ?? show.webChannel?.name ?? "",
    premiered: show.premiered ?? "",
    ended: show.ended ?? "",
    cast: people(show._embedded?.cast ?? []),
    seasons: [...seasons.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([number, eps]) => {
        eps.sort((a, b) => a.number - b.number);
        return { number, premiere: eps[0].aired, finale: eps[eps.length - 1].aired, episodes: eps };
      }),
  };
}

/** The data file's text: one episode per line so a refresh diffs well. @param {ReturnType<typeof build>} d */
export function format(d) {
  const j = (v) => JSON.stringify(v);
  const seasons = d.seasons.map((s) => `    { "number": ${s.number}, "premiere": ${j(s.premiere)}, "finale": ${j(s.finale)}, "episodes": [\n${s.episodes.map((e) => `      ${j(e)}`).join(",\n")}\n    ] }`);
  return [
    `// Reference data for the ${d.title} journal, written by skill/new-show-journal/scripts/fetch-tvmaze.mjs from TVmaze`,
    `// (${d.source.url}, ${d.source.licence}). Do not edit by hand; run the script again. Shape: skill/new-show-journal/SKILL.md.`,
    "export default {",
    ...["app", "title", "source", "network", "premiered", "ended", "cast"].map((k) => `  ${j(k)}: ${j(d[k])},`),
    `  "seasons": [\n${seasons.join(",\n")}\n  ],`,
    "};",
    "",
  ].join("\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [app, id, out] = process.argv.slice(2);
  if (!app || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(app) || !/^\d+$/.test(id ?? "")) {
    console.error("usage: fetch-tvmaze.mjs <app, lower-case-kebab> <tvmaze-show-id> [out-file]");
    process.exit(2);
  }
  const show = await get(`/shows/${id}?embed=cast`);
  if (!show) throw new Error(`no TVmaze show ${id}`);
  const episodes = (await get(`/shows/${id}/episodes`)) ?? [];
  const guests = new Map();
  let n = 0;
  for (const e of episodes) {
    if (e.type !== "regular") continue;
    guests.set(e.id, (await get(`/episodes/${e.id}/guestcast`)) ?? []);
    if (++n % 25 === 0) console.error(`${n} episodes`);
    await sleep(120);
  }
  const data = build(show, episodes, guests, app);
  const path = resolve(ROOT, out ?? `web/${app}/data.js`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, format(data));
  console.log(`${path}: ${data.seasons.length} seasons, ${n} episodes, ${data.cast.length} main cast`);
}

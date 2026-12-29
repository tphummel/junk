#!/usr/bin/env node
// Start a show journal: writes web/<app>/ (data from TVmaze, the shared code, index.html with a fresh palette, manifest and
// service worker) and registers the show in sync-copies.mjs. Icons, the index entry and the browser-data copy are separate steps.
//
//   node skill/new-show-journal/scripts/scaffold.mjs <app> "<Title>" <tvmaze-show-id> <emoji> [--seed #RRGGBB]
//
// Needs api.tvmaze.com on the network allowlist (and NODE_USE_ENV_PROXY=1 where Node's fetch must go through a proxy).
// See SKILL.md for the whole procedure.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { contrastRatio, fitContrast, palette } from "../../../web/golden-angle-palette/palette.js";
import { ROOT, SHARED, SHOWS, TEMPLATE } from "./sync-copies.mjs";

/** The palette values the index template needs for one seed, checked for contrast in both modes. @param {string} seed #RRGGBB */
export function paletteFor(seed) {
  const hex = seed.replace("#", "").toUpperCase();
  const raw = palette(hex, 1);
  /** @type {Record<string, string>} */
  const out = { seed: `#${hex}` };
  for (const [mode, bg] of [["light", "FFFFFF"], ["dark", "111111"]]) {
    for (const k of /** @type {const} */ (["primary", "support", "accent"])) {
      const f = fitContrast(raw[k], bg, 4.5);
      if (!f.meets) throw new Error(`${k} on #${bg} cannot reach 4.5:1 for seed #${hex}; pick another seed`);
      out[`${mode}_${k}`] = `#${f.hex}`;
    }
    // The text on a primary button is the page background, so that pair needs 4.5:1 too.
    if (contrastRatio(bg, out[`${mode}_primary`].slice(1)) < 4.5) throw new Error(`button text on primary fails in ${mode} mode for seed #${hex}; pick another seed`);
  }
  return out;
}

/** A random seed: random hue, fixed saturation and mid lightness, as skill/golden-angle-styling rolls it. */
export function randomSeed() {
  const h = Math.floor(Math.random() * 360);
  const c = (n) => {
    const k = (n + h / 30) % 12;
    const a = 0.65 * Math.min(0.5, 1 - 0.5);
    return Math.round(255 * (0.5 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return `#${[c(0), c(8), c(4)].map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

/** @param {string} text @param {Record<string, string>} vars */
export const fill = (text, vars) => text.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const args = process.argv.slice(2);
  const si = args.indexOf("--seed");
  const seed = si >= 0 ? args.splice(si, 2)[1] : randomSeed();
  const [app, title, id, emoji] = args;
  if (!app || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(app) || !title || !/^\d+$/.test(id ?? "") || !emoji || !/^#[0-9a-f]{6}$/i.test(seed)) {
    console.error('usage: scaffold.mjs <app, lower-case-kebab> "<Title>" <tvmaze-show-id> <emoji> [--seed #RRGGBB]');
    process.exit(2);
  }
  const dir = resolve(ROOT, "web", app);
  if (existsSync(resolve(dir, "index.html"))) throw new Error(`web/${app}/index.html exists; scaffold only starts a new show`);
  mkdirSync(dir, { recursive: true });

  execFileSync("node", [resolve(ROOT, "skill/new-show-journal/scripts/fetch-tvmaze.mjs"), app, id], { stdio: "inherit", env: { ...process.env, NODE_USE_ENV_PROXY: "1" } });
  const { default: data } = await import(resolve(dir, "data.js"));

  const vars = {
    app, title, emoji, version: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    source_name: data.source.name, source_url: data.source.url, licence: data.source.licence, licence_url: data.source.licenceUrl,
    ...paletteFor(seed),
  };
  for (const f of ["index.html", "manifest.webmanifest", "sw.js"]) writeFileSync(resolve(dir, f), fill(readFileSync(resolve(ROOT, TEMPLATE, f), "utf8"), vars));
  console.log(`wrote web/${app}/ (seed ${seed})`);

  if (!SHOWS.includes(app)) {
    const file = resolve(ROOT, "skill/new-show-journal/scripts/sync-copies.mjs");
    const src = readFileSync(file, "utf8").replace(/(export const SHOWS = \[)([^\]]*)\]/, (m, a, b) => `${a}${b ? `${b}, ` : ""}"${app}"]`);
    writeFileSync(file, src);
  }
  console.log("next: node skill/new-show-journal/scripts/sync-copies.mjs, and add the show to COPIES in skill/browser-data/scripts/sync-copies.mjs");
}

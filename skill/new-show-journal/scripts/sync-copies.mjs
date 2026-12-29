#!/usr/bin/env node
// Copy the show journal code in skill/new-show-journal/template/ into every show that carries it (ADR 0002 keeps a copy in each
// page so a page can move out on its own; this keeps the copies from drifting). Same idea as skill/browser-data.
//
//   node skill/new-show-journal/scripts/sync-copies.mjs          write every copy that is out of date
//   node skill/new-show-journal/scripts/sync-copies.mjs --check  change nothing; exit 1 and list the copies that are out of date
//
// To give a show the code, add its folder name to SHOWS, then run this. Per-show files (data.js, index.html, manifest, sw.js,
// icons) are not copies and are never touched. browser-data.js is a copy too, but of skill/browser-data (its own COPIES list).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const TEMPLATE = "skill/new-show-journal/template";
/** The files every show carries unchanged. */
export const SHARED = ["app.js", "logic.js", "storage.js", "sw.js"];
/** Folder names under web/ of the shows that carry the code. */
export const SHOWS = ["friends"];

/** @param {{ check?: boolean }} [opts] @returns {{ stale: string[], written: string[] }} */
export function syncCopies({ check = false } = {}) {
  const stale = [], written = [];
  for (const show of SHOWS) {
    for (const file of SHARED) {
      const source = readFileSync(resolve(ROOT, TEMPLATE, file), "utf8");
      const to = `web/${show}/${file}`;
      const path = resolve(ROOT, to);
      const current = existsSync(path) ? readFileSync(path, "utf8") : null;
      if (current === source) continue;
      stale.push(to);
      if (!check) {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, source);
        written.push(to);
      }
    }
  }
  return { stale, written };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes("--check");
  const { stale, written } = syncCopies({ check });
  if (check) {
    for (const s of stale) console.error(`out of date: ${s}`);
    if (stale.length) {
      console.error("Run: node skill/new-show-journal/scripts/sync-copies.mjs");
      process.exit(1);
    }
    console.log(`all ${SHOWS.length * SHARED.length} copies are current`);
  } else {
    for (const w of written) console.log(`wrote ${w}`);
    console.log(written.length ? `${written.length} updated` : "nothing to do");
  }
}

#!/usr/bin/env node
// Copy skill/browser-data/browser-data.js into every page that carries it (ADR 0002 keeps a copy in each page so a page can
// move out on its own; this keeps the copies from drifting).
//
//   node skill/browser-data/scripts/sync-copies.mjs          write every copy that is out of date
//   node skill/browser-data/scripts/sync-copies.mjs --check  change nothing; exit 1 and list the copies that are out of date
//
// To give a page the code, add a line to COPIES, then run this. A "file" copy is the whole file, for a page that imports
// modules. A "block" copy replaces the lines between the `// browser-data:begin` and `// browser-data:end` markers already
// in the page, for a page with an inline script (add the two marker lines where the code should go first).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const SOURCE = "skill/browser-data/browser-data.js";

/** @type {{ to: string, mode: "file" | "block" }[]} */
export const COPIES = [
  { to: "web/lost-cities/browser-data.js", mode: "file" },
  { to: "web/blackjack/practice/browser-data.js", mode: "file" },
  { to: "web/pounce/browser-data.js", mode: "file" },
  { to: "web/monopoly-asset-manager/browser-data.js", mode: "file" },
  { to: "web/tetris/src/ui/browser-data.js", mode: "file" },
  { to: "web/square-tetromino-fidget/browser-data.js", mode: "file" },
  { to: "web/mario-3-journal/browser-data.js", mode: "file" },
  { to: "web/mario-64-journal/browser-data.js", mode: "file" },
  { to: "web/mario-galaxy-journal/browser-data.js", mode: "file" },
  { to: "web/sektori/browser-data.js", mode: "file" },
  { to: "web/yahtzee/engine.js", mode: "block" },
  { to: "web/solitaire/index.html", mode: "block" },
  { to: "web/rps/index.html", mode: "block" },
  { to: "web/us-states/browser-data.js", mode: "file" },
];

const BLOCK = /\/\/ browser-data:begin\n[\s\S]*?\/\/ browser-data:end\n/;

/** What a page's file should hold, given what it holds now, or null when a block copy has no markers to fill. @param {{ mode: string }} copy @param {string | null} current @param {string} source */
export function wanted(copy, current, source) {
  if (copy.mode === "file") return source;
  const block = source.match(BLOCK)?.[0];
  if (!block || current === null || !BLOCK.test(current)) return null;
  return current.replace(BLOCK, () => block);
}

/** @param {{ check?: boolean }} [opts] @returns {{ stale: string[], written: string[], problems: string[] }} */
export function syncCopies({ check = false } = {}) {
  const source = readFileSync(resolve(ROOT, SOURCE), "utf8");
  const stale = [], written = [], problems = [];
  for (const copy of COPIES) {
    const path = resolve(ROOT, copy.to);
    const current = existsSync(path) ? readFileSync(path, "utf8") : null;
    const next = wanted(copy, current, source);
    if (next === null) {
      problems.push(`${copy.to}: no \`// browser-data:begin\` and \`// browser-data:end\` lines to fill`);
      continue;
    }
    if (next === current) continue;
    stale.push(copy.to);
    if (!check) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, next);
      written.push(copy.to);
    }
  }
  return { stale, written, problems };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes("--check");
  const { stale, written, problems } = syncCopies({ check });
  for (const p of problems) console.error(p);
  if (check) {
    for (const s of stale) console.error(`out of date: ${s}`);
    if (stale.length || problems.length) {
      console.error("Run: node skill/browser-data/scripts/sync-copies.mjs");
      process.exit(1);
    }
    console.log(`all ${COPIES.length} copies are current`);
  } else {
    for (const w of written) console.log(`wrote ${w}`);
    if (problems.length) process.exit(1);
    console.log(written.length ? `${written.length} updated` : "nothing to do");
  }
}

// A puzzle is named by a random UUID that doubles as the link's secret (ADR 0007 item 4b): 122 random bits from
// crypto.randomUUID(). Anything that is not a canonical v4 UUID is treated as "no such puzzle".
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;
const WHOLE = new RegExp(`^${UUID.source}$`, "i");

export const newPuzzleId = (): string => crypto.randomUUID();

/** The canonical (lowercase) id if `value` is exactly a puzzle UUID, else null. Use for route params. */
export function parsePuzzleId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return WHOLE.test(v) ? v.toLowerCase() : null;
}

/** For the home form: accepts a bare UUID or a pasted link that contains one. Returns null if there is none. */
export function puzzleIdFromText(text: unknown): string | null {
  if (typeof text !== "string" || text.length > 300) return null;
  const m = UUID.exec(text);
  return m ? m[0].toLowerCase() : null;
}

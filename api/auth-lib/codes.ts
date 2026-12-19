// Backup codes (ADR 0008): 16 Crockford base32 characters = 80 random bits, shown once, stored as SHA-256.
import { sha256Hex } from "./util.ts";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // 32 symbols, so a byte & 31 is uniform
export const CODE_COUNT = 10;

export function generateCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const chars = [...bytes].map((b) => ALPHABET[b & 31]).join("");
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}-${chars.slice(12, 16)}`;
}

export function generateCodes(n = CODE_COUNT): string[] {
  return Array.from({ length: n }, generateCode);
}

/** Uppercase, drop separators and spaces, apply Crockford's look-alike mapping. Null if it cannot be a code. */
export function normalizeCode(input: string): string | null {
  const s = input
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  return /^[0-9A-HJKMNP-TV-Z]{16}$/.test(s) ? s : null;
}

export async function hashCode(input: string): Promise<string | null> {
  const n = normalizeCode(input);
  return n ? sha256Hex(n) : null;
}

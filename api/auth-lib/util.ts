// Small helpers shared by the auth modules (ADR 0008).

export type AuthEnv = {
  DB: D1Database;
  RP_ID: string;
  RP_NAME?: string;
  SIGNUP?: string;
};

const enc = new TextEncoder();

export function b64urlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomToken(bytes = 32): string {
  return b64urlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
}

export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

/** Usernames are a label, not a secret: 3-32 of a-z 0-9 _ - (stored case-insensitively). */
export const USERNAME_RE = /^[a-z0-9_-]{3,32}$/i;

/** Trim, drop control characters, cap at 40. Empty becomes the fallback. */
export function cleanNickname(input: unknown, fallback: string): string {
  const s = typeof input === "string" ? input.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 40) : "";
  return s || fallback;
}

/**
 * A same-site path to return to after signing in, or null. Only a path is accepted ("/party-post/abc?n=1"):
 * no scheme or host, no "//" or backslash (browsers read those as another site), no control characters.
 */
export function safeNext(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 300) return null;
  if (!/^\/(?![\/\\])[^\u0000-\u001f\u007f\\]*$/.test(input)) return null;
  return input;
}

/** The sign-in page, remembering where to come back to. */
export function loginPath(next: string | null): string {
  return next ? `/account/login?next=${encodeURIComponent(next)}` : "/account/login";
}

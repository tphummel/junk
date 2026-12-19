// Tokens and secrets for party-post (see README.md). Random values come from crypto.getRandomValues.
import { randomToken, sha256Hex } from "../auth-lib/util.ts";

/** The invitation link token: 128 bits, base64url (22 characters). */
export const newToken = () => randomToken(16);

/** Row ids for parties, guests and comments: 72 bits, 12 characters. */
export const newId = () => randomToken(9);

/** A guest's edit secret, kept in their cookie; only its hash is stored. */
export const newSecret = () => randomToken(16);

export const hashSecret = (secret: string) => sha256Hex(secret);

export const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;

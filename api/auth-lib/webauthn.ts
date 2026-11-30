// WebAuthn glue (ADR 0013): relying party config, origin checks and the four ceremonies.
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import * as store from "./store.ts";
import { b64urlDecode, b64urlEncode, MINUTE, randomToken, type AuthEnv } from "./util.ts";

const CHALLENGE_TTL_MS = 5 * MINUTE;

/** The origin to expect, or null if this request is not on the relying party's domain. */
export function expectedOrigin(env: AuthEnv, url: URL): string | null {
  const rpID = env.RP_ID;
  if (rpID === "localhost") return url.hostname === "localhost" ? url.origin : null;
  if (url.protocol !== "https:") return null;
  return url.hostname === rpID || url.hostname.endsWith(`.${rpID}`) ? url.origin : null;
}

// A few well-known AAGUIDs so the identify tool can name the provider.
const PROVIDERS: Record<string, string> = {
  "fbfc3007-154e-4ecc-8c0b-6e020557d7bd": "iCloud Keychain",
  "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4": "Google Password Manager",
  "adce0002-35bc-c60a-648b-0b25f1f05503": "Chrome on Mac",
  "6028b017-b1d4-4c02-b4b3-afcdafc96bb2": "Windows Hello",
  "bada5566-a7aa-401f-bd96-45619a55120d": "1Password",
  "d548826e-79b4-db40-a3d8-11116f7e8349": "Bitwarden",
  "531126d6-e717-415c-9320-3d9aa6981239": "Dashlane",
};

export function providerName(aaguid: string): string {
  return PROVIDERS[aaguid] ?? "Unknown authenticator";
}

export function transportsOf(p: store.Passkey): AuthenticatorTransport[] {
  try {
    const t = JSON.parse(p.transports);
    return Array.isArray(t) ? t : [];
  } catch {
    return [];
  }
}

const descriptor = (p: store.Passkey) => ({ id: p.id, transports: transportsOf(p) });

async function newChallenge(env: AuthEnv, kind: string, userId: string | null, challenge: string, data: object, now: number): Promise<string> {
  const id = randomToken(18);
  await store.saveChallenge(env.DB, { id, kind, user_id: userId, challenge, data: JSON.stringify(data), expires_at: now + CHALLENGE_TTL_MS }, now);
  return id;
}

export async function registrationOptions(
  env: AuthEnv,
  kind: string,
  opts: { userId: string; username: string; existing: store.Passkey[]; data: object },
  now: number,
) {
  const options = await generateRegistrationOptions({
    rpName: env.RP_NAME ?? "junk",
    rpID: env.RP_ID,
    userName: opts.username,
    userID: new TextEncoder().encode(opts.userId),
    attestationType: "none",
    excludeCredentials: opts.existing.map(descriptor),
    authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
  });
  const challengeId = await newChallenge(env, kind, opts.userId, options.challenge, opts.data, now);
  return { challengeId, type: "create" as const, options };
}

export async function authenticationOptions(env: AuthEnv, kind: string, userId: string | null, allow: store.Passkey[] | null, now: number) {
  const options = await generateAuthenticationOptions({
    rpID: env.RP_ID,
    userVerification: "preferred",
    allowCredentials: allow ? allow.map(descriptor) : undefined,
  });
  const challengeId = await newChallenge(env, kind, userId, options.challenge, {}, now);
  return { challengeId, type: "get" as const, options };
}

export async function verifyNewPasskey(env: AuthEnv, origin: string, response: RegistrationResponseJSON, challenge: string) {
  const v = await verifyRegistrationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: origin,
    expectedRPID: env.RP_ID,
    requireUserVerification: false,
  });
  if (!v.verified) return null;
  const { credential, aaguid, credentialDeviceType, credentialBackedUp } = v.registrationInfo;
  return {
    id: credential.id,
    publicKey: b64urlEncode(credential.publicKey),
    counter: credential.counter,
    transports: JSON.stringify(response.response.transports ?? credential.transports ?? []),
    aaguid,
    deviceType: credentialDeviceType,
    backedUp: credentialBackedUp ? 1 : 0,
  };
}

/** Checks an assertion against a stored passkey. Returns the new counter, or null if it does not verify. */
export async function verifyAssertion(env: AuthEnv, origin: string, response: AuthenticationResponseJSON, challenge: string, passkey: store.Passkey) {
  try {
    const v = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: env.RP_ID,
      requireUserVerification: false,
      credential: {
        id: passkey.id,
        publicKey: b64urlDecode(passkey.public_key),
        counter: passkey.counter,
        transports: transportsOf(passkey),
      },
    });
    return v.verified ? v.authenticationInfo.newCounter : null;
  } catch {
    return null;
  }
}

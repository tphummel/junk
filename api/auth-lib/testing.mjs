// Test helpers for the auth APIs (ADR 0012, 0013): a D1-shaped shim over node:sqlite, a software
// WebAuthn authenticator that produces real attestation/assertion data, and a cookie-keeping browser.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { Hono } from "hono";
import account from "../account.ts";
import auth from "../auth.ts";

// ---- D1 shim ----

/** An empty database. The app creates its own tables on the first request (ensureSchema), as in production. */
export function createD1() {
  const db = new DatabaseSync(":memory:");
  let queue = Promise.resolve();
  const clean = (args) => args.map((a) => (a === undefined ? null : a));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, clean(a)),
    first: async (col) => {
      const row = db.prepare(sql).get(...args) ?? null;
      return col && row ? row[col] : row;
    },
    all: async () => ({ results: db.prepare(sql).all(...args).map((r) => ({ ...r })), success: true }),
    run: async () => {
      const r = db.prepare(sql).run(...args);
      return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
    },
  });
  return {
    prepare: (sql) => stmt(sql),
    // Batches are atomic and run one at a time, as in D1.
    batch: (stmts) => {
      const run = async () => {
        db.exec("BEGIN");
        try {
          const out = [];
          for (const s of stmts) out.push(await s.run());
          db.exec("COMMIT");
          return out;
        } catch (e) {
          db.exec("ROLLBACK");
          throw e;
        }
      };
      const result = queue.then(run, run);
      queue = result.catch(() => {});
      return result;
    },
    raw: db,
  };
}

// ---- software authenticator ----

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const sha256 = (data) => createHash("sha256").update(data).digest();

function head(major, n) {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
}

function cbor(v) {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") {
    const b = Buffer.from(v);
    return Buffer.concat([head(3, b.length), b]);
  }
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, val]) => [cbor(k), cbor(val)])]);
  throw new Error("cbor: unsupported value");
}

export class SoftAuthenticator {
  constructor({ aaguid = "fbfc3007-154e-4ecc-8c0b-6e020557d7bd" } = {}) {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.privateKey = privateKey;
    this.jwk = publicKey.export({ format: "jwk" });
    this.credentialId = randomBytes(16);
    this.aaguid = Buffer.from(aaguid.replaceAll("-", ""), "hex");
    this.counter = 0;
    this.userHandle = null;
  }

  get id() {
    return b64u(this.credentialId);
  }

  /** @param {{options: any, origin: string}} p */
  create({ options, origin }) {
    this.userHandle = options.user.id;
    const cose = cbor(
      new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(this.jwk.x, "base64url")], [-3, Buffer.from(this.jwk.y, "base64url")]]),
    );
    const len = Buffer.alloc(2);
    len.writeUInt16BE(this.credentialId.length);
    const authData = Buffer.concat([sha256(options.rp.id), Buffer.from([0x5d]), Buffer.alloc(4), this.aaguid, len, this.credentialId, cose]);
    const clientData = JSON.stringify({ type: "webauthn.create", challenge: options.challenge, origin, crossOrigin: false });
    const attestationObject = cbor(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      clientExtensionResults: {},
      response: { clientDataJSON: b64u(clientData), attestationObject: b64u(attestationObject), transports: ["internal"] },
    };
  }

  /** @param {{options: any, origin: string}} p */
  get({ options, origin }) {
    this.counter += 1;
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    const authData = Buffer.concat([sha256(options.rpId), Buffer.from([0x1d]), counter]);
    const clientData = JSON.stringify({ type: "webauthn.get", challenge: options.challenge, origin, crossOrigin: false });
    const signature = sign("sha256", Buffer.concat([authData, sha256(clientData)]), this.privateKey);
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      clientExtensionResults: {},
      response: { clientDataJSON: b64u(clientData), authenticatorData: b64u(authData), signature: b64u(signature), userHandle: this.userHandle },
    };
  }
}

// ---- app + browser ----

export const HOST = "junk.tomhummel.com";
export const ORIGIN = `https://${HOST}`;

export function setup({ signup = "open", rpId = HOST, allowedUsers = "", mount } = {}) {
  const DB = createD1();
  const env = { DB, RP_ID: rpId, RP_NAME: "junk", SIGNUP: signup, ALLOWED_USERS: allowedUsers };
  const app = new Hono();
  app.route("/account/", account);
  app.route("/api/auth", auth);
  mount?.(app); // extra routes under test, e.g. a sample protected API
  const sql = DB.raw;

  class Browser {
    constructor() {
      this.cookies = new Map();
      this.authenticator = null;
    }

    async request(path, { method = "GET", json, form, headers = {} } = {}) {
      const h = { ...headers };
      if (this.cookies.size) h.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
      let body;
      if (json !== undefined) {
        body = JSON.stringify(json);
        h["content-type"] = "application/json";
      } else if (form) {
        body = new URLSearchParams(form).toString();
        h["content-type"] = "application/x-www-form-urlencoded";
      }
      if (method !== "GET" && !("origin" in h)) h.origin = ORIGIN;
      if (!("cf-connecting-ip" in h)) h["cf-connecting-ip"] = "203.0.113.7";
      h["user-agent"] ??= "test-browser";
      const res = await app.request(`${ORIGIN}${path}`, { method, body, headers: h, redirect: "manual" }, env);
      for (const line of res.headers.getSetCookie()) {
        const [pair, ...attrs] = line.split(";").map((s) => s.trim());
        const i = pair.indexOf("=");
        const name = pair.slice(0, i);
        if (attrs.some((a) => a.toLowerCase() === "max-age=0")) this.cookies.delete(name);
        else this.cookies.set(name, pair.slice(i + 1));
      }
      return res;
    }

    /** Runs a full ceremony: options, software authenticator, verify. Returns the verify Response. */
    async ceremony(kind, body, authenticator = this.authenticator) {
      const optRes = await this.request(`/api/auth/${kind}/options`, { method: "POST", json: body ?? {} });
      if (optRes.status !== 200) return optRes;
      const { challengeId, type, options } = await optRes.json();
      const response = type === "create" ? authenticator.create({ options, origin: ORIGIN }) : authenticator.get({ options, origin: ORIGIN });
      return this.request(`/api/auth/${kind}/verify`, { method: "POST", json: { challengeId, response } });
    }

    async signup(username, nickname = "First key", authenticator = new SoftAuthenticator()) {
      this.authenticator = authenticator;
      return this.ceremony("signup", { username, nickname, acknowledged: true }, authenticator);
    }

    /** Ends the unlock window as if 10 minutes had passed. */
    lock() {
      sql.exec("UPDATE auth_sessions SET unlocked_until = 0 WHERE revoked_at IS NULL");
    }
  }

  return { app, env, sql, Browser };
}

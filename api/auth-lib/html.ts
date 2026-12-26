// Server-rendered HTML for /account (ADR 0008). Interpolations are escaped unless wrapped in raw().
import type { Auth } from "./session.ts";

class Raw {
  s: string;
  constructor(s: string) {
    this.s = s;
  }
}

export const raw = (s: string) => new Raw(s);

export function esc(v: unknown): string {
  return String(v).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}

function part(v: unknown): string {
  if (v === null || v === undefined || v === false) return "";
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(part).join("");
  return esc(v);
}

/** Tagged template: `h\`<p>${userText}</p>\`` escapes userText; nested h\`\` results pass through. */
export function h(strings: TemplateStringsArray, ...vals: unknown[]): Raw {
  let out = strings[0];
  vals.forEach((v, i) => {
    out += part(v) + strings[i + 1];
  });
  return new Raw(out);
}

export const WARNING = h`<strong>Passkeys are the primary way into this account.</strong>
There is no email challenge, no password and no reset link. If you lose every passkey <em>and</em> your
backup codes, nobody, including the site owner, can get you back in. Keep two passkeys on different devices
and store your backup codes somewhere safe and offline.`;

/** Format epoch ms as plain text, `2026-11-30 06:39 UTC`. */
export function whenText(ms: number | null | undefined): string {
  if (!ms) return "never";
  return new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

/** Same, as HTML that never breaks inside the date. */
export const when = (ms: number | null | undefined) => raw(`<span class="nw">${esc(whenText(ms))}</span>`);

const NOTICES: Record<string, string> = {
  welcome: "Account created. Generate your backup codes now: they are the only way back in if you lose your passkeys.",
  added: "Passkey added.",
  unlocked: "Unlocked for 10 minutes.",
  deactivated: "Passkey deactivated. It stays listed as a tombstone and can no longer sign in.",
  renamed: "Passkey renamed.",
  revoked: "Session ended.",
  deleted: "Your account and all the data it held were deleted.",
  recovery: "You signed in with a backup code. This session lasts one hour: add a new passkey and deactivate any you lost.",
};
const ERRORS: Record<string, string> = {
  locked: "Confirm with a passkey first (use Unlock), then try again.",
  last: "You cannot deactivate your only active passkey.",
  missing: "That item was not found.",
  nickname: "Give the passkey a name of 1 to 40 characters.",
  confirm: "Type your username exactly to confirm deleting the account.",
};

export const notice = (key: string | undefined) => (key ? NOTICES[key] : undefined);
export const errorText = (key: string | undefined) => (key ? ERRORS[key] : undefined);

// Palette from the golden-angle API for seed #D22DD2 (ADR 0003), baked in at authoring time.
const CSS = `
html { touch-action: manipulation; }
:root {
  color-scheme: light dark;
  /* golden-angle seed: #D22DD2 cw */
  /* >= 4.5:1 on #FFFFFF (light) and #111111 (dark) */
  --primary: #C82BC8;
  --support: #A15EA1;
  --accent: #63801C;
  --bg: #FFFFFF;
  --text: #111111;
  --muted: #595959;
  --on-primary: #FFFFFF;
  --danger: #B3261E;
  --warn-bg: #FFF4D6;
  --warn-border: #8A6100;
  --card: #F6F1F6;
}
@media (prefers-color-scheme: dark) {
  :root {
    --primary: #D22DD2;
    --support: #A565A5;
    --accent: #A2D22D;
    --bg: #111111;
    --text: #EEEEEE;
    --muted: #A0A0A0;
    --on-primary: #111111;
    --danger: #FF8A80;
    --warn-bg: #2E2400;
    --warn-border: #E0B040;
    --card: #1C1A1C;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, sans-serif; }
.wrap { max-width: 46rem; margin: 0 auto; padding: 1rem; }
h1, h2 { color: var(--primary); line-height: 1.2; }
h2 { margin-top: 2rem; }
a { color: var(--primary); }
nav { display: flex; flex-wrap: wrap; gap: .5rem 1rem; align-items: center; padding-bottom: .75rem; border-bottom: 1px solid var(--support); }
nav a[aria-current="page"] { color: var(--text); font-weight: 700; text-decoration: none; }
nav form { margin-left: auto; }
.warn { background: var(--warn-bg); border: 2px solid var(--warn-border); border-radius: .5rem; padding: .75rem 1rem; margin: 1rem 0; }
.notice { border-left: 4px solid var(--accent); padding: .5rem .75rem; background: var(--card); margin: 1rem 0; }
.error { border-left: 4px solid var(--danger); padding: .5rem .75rem; background: var(--card); margin: 1rem 0; color: var(--danger); }
.muted { color: var(--muted); }
button, .button { font: inherit; background: var(--primary); color: var(--on-primary); border: 0; border-radius: .4rem; padding: .5rem .9rem; cursor: pointer; text-decoration: none; display: inline-block; }
button.secondary { background: transparent; color: var(--primary); border: 2px solid var(--primary); }
button.danger { background: transparent; color: var(--danger); border: 2px solid var(--danger); }
button:disabled { opacity: .5; cursor: not-allowed; }
input[type=text], input[type=search] { font: inherit; color: var(--text); background: var(--bg); border: 2px solid var(--support); border-radius: .4rem; padding: .45rem .6rem; max-width: 100%; }
label { display: block; margin: .75rem 0 .25rem; }
label.check { display: flex; gap: .5rem; align-items: flex-start; }
table { width: 100%; border-collapse: collapse; margin: .5rem 0; }
th, td { text-align: left; padding: .5rem .4rem; border-bottom: 1px solid var(--support); vertical-align: top; }
th { color: var(--muted); font-weight: 600; font-size: .85rem; }
tr.tomb td { color: var(--muted); }
tr.tomb .nick { text-decoration: line-through; }
.card { background: var(--card); border-radius: .5rem; padding: .75rem 1rem; margin: 1rem 0; }
.inline { display: inline; }
.row { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.codes { font: 1.1rem/1.9 ui-monospace, monospace; background: var(--card); padding: .75rem 1rem; border-radius: .5rem; list-style: none; margin: 1rem 0; }
.table-scroll { overflow-x: auto; }
.nw { white-space: nowrap; }
[data-error]:empty { display: none; }
#version { margin-top: 3rem; font-size: .75rem; color: var(--muted); }
`;

const CLIENT_JS = `
const toBuf = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(s + '='.repeat((4 - s.length % 4) % 4)); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a.buffer; };
const toB64u = (b) => { let s = ''; for (const x of new Uint8Array(b)) s += String.fromCharCode(x); return btoa(s).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, ''); };
async function post(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'request failed (' + r.status + ')');
  return j;
}
async function ceremony(kind, body) {
  if (!window.PublicKeyCredential) throw new Error('This browser does not support passkeys.');
  const { challengeId, type, options } = await post('/api/auth/' + kind + '/options', body);
  const allow = (list) => (list || []).map((c) => ({ ...c, id: toBuf(c.id) }));
  let response;
  if (type === 'create') {
    const cred = await navigator.credentials.create({ publicKey: { ...options, challenge: toBuf(options.challenge), user: { ...options.user, id: toBuf(options.user.id) }, excludeCredentials: allow(options.excludeCredentials) } });
    response = { id: cred.id, rawId: toB64u(cred.rawId), type: cred.type, authenticatorAttachment: cred.authenticatorAttachment || undefined, clientExtensionResults: cred.getClientExtensionResults(), response: { clientDataJSON: toB64u(cred.response.clientDataJSON), attestationObject: toB64u(cred.response.attestationObject), transports: cred.response.getTransports ? cred.response.getTransports() : [] } };
  } else {
    const cred = await navigator.credentials.get({ publicKey: { ...options, challenge: toBuf(options.challenge), allowCredentials: allow(options.allowCredentials) } });
    response = { id: cred.id, rawId: toB64u(cred.rawId), type: cred.type, authenticatorAttachment: cred.authenticatorAttachment || undefined, clientExtensionResults: cred.getClientExtensionResults(), response: { clientDataJSON: toB64u(cred.response.clientDataJSON), authenticatorData: toB64u(cred.response.authenticatorData), signature: toB64u(cred.response.signature), userHandle: cred.response.userHandle ? toB64u(cred.response.userHandle) : undefined } };
  }
  return post('/api/auth/' + kind + '/verify', { challengeId, response });
}
const fmt = (ms) => ms ? new Date(ms).toLocaleString() : 'never';
function showPasskey(target, p) {
  target.replaceChildren();
  const lines = [['Name', p.nickname], ['Status', p.status === 'active' ? 'Active' : 'Deactivated (tombstone) on ' + fmt(p.deactivatedAt)], ['Provider', p.provider], ['Created', fmt(p.createdAt)], ['Last used to sign in', fmt(p.lastUsedAt)], ['Credential id starts with', p.id]];
  const dl = document.createElement('dl');
  for (const [k, v] of lines) { const dt = document.createElement('dt'); dt.textContent = k; dt.className = 'muted'; const dd = document.createElement('dd'); dd.textContent = v; dd.style.marginBottom = '.5rem'; dl.append(dt, dd); }
  target.append(dl);
}
for (const form of document.querySelectorAll('form[data-passkey]')) {
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const err = form.querySelector('[data-error]');
    const btn = form.querySelector('button[type=submit]');
    const body = {};
    for (const el of form.elements) { if (!el.name) continue; body[el.name] = el.type === 'checkbox' ? el.checked : el.value; }
    if (err) err.textContent = '';
    if (btn) btn.disabled = true;
    try {
      const j = await ceremony(form.dataset.passkey, body);
      if (j.passkey) showPasskey(document.getElementById(form.dataset.result), j.passkey);
      else if (j.redirect) {
        const next = form.dataset.next;
        let to = j.redirect;
        if (next) to = form.dataset.passkey === 'login' ? next : to + (to.includes('?') ? '&' : '?') + 'next=' + encodeURIComponent(next);
        location.assign(to);
      }
    } catch (e) {
      if (err) { err.textContent = e && e.name === 'NotAllowedError' ? 'Cancelled or timed out.' : (e.message || String(e)); }
    } finally { if (btn) btn.disabled = false; }
  });
}
`;

export const VERSION = "2026-12-16T21:30:00Z";

export interface PageOpts {
  title: string;
  body: Raw;
  auth?: Auth | null;
  current?: "passkeys" | "sessions" | "backup-codes" | "events" | "data";
  flash?: { notice?: string; error?: string };
}

export function renderPage(o: PageOpts): string {
  const link = (href: string, label: string, key: string) =>
    h`<a href="${href}"${o.current === key ? raw(' aria-current="page"') : ""}>${label}</a>`;
  const nav = o.auth
    ? h`<nav aria-label="Account">
        ${link("/account/", "Passkeys", "passkeys")}
        ${link("/account/sessions", "Sessions", "sessions")}
        ${link("/account/backup-codes", "Backup codes", "backup-codes")}
        ${link("/account/events", "Events", "events")}
        ${link("/account/data", "Your data", "data")}
        <form method="post" action="/account/logout"><button class="secondary" type="submit">Sign out (${o.auth.user.username})</button></form>
      </nav>`
    : h`<nav aria-label="Account"><a href="/">junk</a> <a href="/account/login">Sign in</a> <a href="/account/signup">Create account</a></nav>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(o.title)} · junk account</title>
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
${nav.s}
<p class="warn" role="note">${WARNING.s}</p>
${o.flash?.notice ? `<p class="notice" role="status">${esc(o.flash.notice)}</p>` : ""}
${o.flash?.error ? `<p class="error" role="alert">${esc(o.flash.error)}</p>` : ""}
<main>
${o.body.s}
</main>
<p id="version">${VERSION}</p>
</div>
<script type="module">${CLIENT_JS}</script>
</body>
</html>`;
}

// Registry of apps that keep data owned by a user (ADR 0016). The account's Your data page asks every
// registered app to export or delete what it holds for the signed-in user.
import type { AuthEnv } from "./util.ts";

export interface UserDataOwner {
  /** Lowercase kebab-case, the same as the app's `api/<name>.ts`. It is the key under `apps` in the export. */
  name: string;
  /**
   * Everything the app holds for this user and nothing about anyone else, as plain JSON-serializable data,
   * with a `schema` integer (ADR 0011). No secrets.
   */
  export(env: AuthEnv & Record<string, any>, userId: string): Promise<unknown>;
  /** Removes everything the app holds for this user, including Durable Object storage. Safe to run again. */
  delete(env: AuthEnv & Record<string, any>, userId: string): Promise<void>;
}

export const USER_DATA: UserDataOwner[] = [];

/** Call once at the top level of the app's `api/<name>.ts` (replaces an earlier registration of the same name). */
export function registerUserData(owner: UserDataOwner): void {
  if (!/^[a-z][a-z0-9-]*$/.test(owner.name)) throw new Error(`user data owner name must be lowercase kebab-case: ${owner.name}`);
  const i = USER_DATA.findIndex((o) => o.name === owner.name);
  if (i >= 0) USER_DATA[i] = owner;
  else USER_DATA.push(owner);
}

export async function collectUserData(env: AuthEnv, userId: string): Promise<Record<string, unknown>> {
  const apps: Record<string, unknown> = {};
  for (const o of USER_DATA) apps[o.name] = await o.export(env, userId);
  return apps;
}

/** Runs every app's delete. If one fails the error propagates and the account is left intact, so it can be retried. */
export async function deleteUserData(env: AuthEnv, userId: string): Promise<void> {
  for (const o of USER_DATA) await o.delete(env, userId);
}

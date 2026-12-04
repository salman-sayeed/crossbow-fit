import { type Role, SESSION_TTL_MS } from "../constants.ts";
import type { PermissionSubject } from "../permissions.ts";
import { type Database, nowIso, parseJson, placeholders } from "./client.ts";

export interface Admin extends PermissionSubject {
  id: number;
  name: string;
  email: string;
  role: Role;
  permissions: string[];
  active: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  /** Someone else set the password: the admin must choose their own before using the admin. */
  mustChangePassword: boolean;
}

/** Only returned by findAdminByEmail, for checking the password at login. */
export interface AdminWithHash extends Admin {
  passwordHash: string;
}

export interface AdminRow {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  role: Role;
  permissions: string;
  active: number;
  last_login_at: string | null;
  created_at: string;
  must_change_password: number;
}

export const toAdmin = (r: AdminRow): Admin => ({
  id: r.id,
  name: r.name,
  email: r.email,
  role: r.role,
  permissions: r.role === "mod" ? parseJson<string[]>(r.permissions, []) : [],
  active: r.active === 1,
  lastLoginAt: r.last_login_at,
  createdAt: r.created_at,
  mustChangePassword: r.must_change_password === 1,
});

export const ADMIN_COLUMNS = "a.id, a.name, a.email, a.password_hash, a.role, a.permissions, a.active, a.last_login_at, a.created_at, a.must_change_password";

/** For login. Includes the password hash; never send this to a browser. */
export async function findAdminByEmail(db: Database, email: string): Promise<AdminWithHash | null> {
  const row = await db
    .prepare(`SELECT ${ADMIN_COLUMNS} FROM admins a WHERE a.email = ?`)
    .bind(email.trim().toLowerCase())
    .first<AdminRow>();
  return row ? { ...toAdmin(row), passwordHash: row.password_hash } : null;
}

// ---- sessions ----

/**
 * The cookie holds a random token. The table stores only HMAC-SHA256(SESSION_SECRET, token),
 * so someone who reads the sessions table can't turn it into a login.
 */
const keyCache = new Map<string, Promise<CryptoKey>>();

function hmacKey(secret: string): Promise<CryptoKey> {
  if (secret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  let key = keyCache.get(secret);
  if (!key) {
    key = crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    keyCache.set(secret, key);
  }
  return key;
}

async function hashToken(token: string, secret: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(token));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Start a session after a successful login. Returns the token for the cookie. */
export async function createSession(
  db: Database,
  adminId: number,
  secret: string,
  ttlMs: number = SESSION_TTL_MS,
): Promise<{ token: string; expiresAt: string }> {
  const token = randomToken();
  const now = new Date();
  const expiresAt = nowIso(new Date(now.getTime() + ttlMs));
  await db.batch([
    db
      .prepare("INSERT INTO sessions (id, admin_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
      .bind(await hashToken(token, secret), adminId, expiresAt, nowIso(now)),
    db.prepare("UPDATE admins SET last_login_at = ? WHERE id = ?").bind(nowIso(now), adminId),
  ]);
  return { token, expiresAt };
}

/** The logged-in admin for a cookie token, or null if expired, unknown or the admin is disabled. */
export async function getSession(
  db: Database,
  token: string | null | undefined,
  secret: string,
): Promise<{ admin: Admin; expiresAt: string } | null> {
  if (!token || token.length > 200) return null;
  const row = await db
    .prepare(
      `SELECT ${ADMIN_COLUMNS}, s.expires_at AS session_expires_at
       FROM sessions s JOIN admins a ON a.id = s.admin_id
       WHERE s.id = ? AND s.expires_at > ? AND a.active = 1`,
    )
    .bind(await hashToken(token, secret), nowIso())
    .first<AdminRow & { session_expires_at: string }>();
  return row ? { admin: toAdmin(row), expiresAt: row.session_expires_at } : null;
}

export async function deleteSession(db: Database, token: string, secret: string): Promise<void> {
  await db.prepare("DELETE FROM sessions WHERE id = ?").bind(await hashToken(token, secret)).run();
}

/** Log an admin out everywhere (password change, disable, role change). */
export async function deleteSessionsForAdmin(db: Database, adminId: number): Promise<void> {
  await db.prepare("DELETE FROM sessions WHERE admin_id = ?").bind(adminId).run();
}

/** id → name for showing "who" in histories and notes. One IN query. */
export async function getAdminNames(db: Database, ids: readonly (number | null | undefined)[]): Promise<Record<number, string>> {
  const unique = [...new Set(ids.filter((id): id is number => typeof id === "number"))];
  if (!unique.length) return {};
  const { results } = await db
    .prepare(`SELECT id, name FROM admins WHERE id IN (${placeholders(unique.length)})`)
    .bind(...unique)
    .all<{ id: number; name: string }>();
  return Object.fromEntries(results.map((r) => [r.id, r.name]));
}

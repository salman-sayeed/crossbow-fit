// OAuth tokens per courier (Pathao). Primary-key reads/writes only. Never log these values.
import type { CourierProviderId } from "../constants.ts";
import { type Database, nowIso } from "./client.ts";

export interface CourierToken {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string;
}

export async function getCourierToken(db: Database, provider: CourierProviderId): Promise<CourierToken | null> {
  const r = await db
    .prepare("SELECT access_token, refresh_token, expires_at FROM courier_tokens WHERE provider = ?")
    .bind(provider)
    .first<{ access_token: string; refresh_token: string | null; expires_at: string }>();
  return r ? { accessToken: r.access_token, refreshToken: r.refresh_token, expiresAt: r.expires_at } : null;
}

export async function saveCourierToken(db: Database, provider: CourierProviderId, t: CourierToken): Promise<void> {
  await db
    .prepare(
      `INSERT INTO courier_tokens (provider, access_token, refresh_token, expires_at, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (provider) DO UPDATE SET access_token = excluded.access_token, refresh_token = excluded.refresh_token,
         expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
    )
    .bind(provider, t.accessToken, t.refreshToken, t.expiresAt, nowIso())
    .run();
}

export async function clearCourierToken(db: Database, provider: CourierProviderId): Promise<void> {
  await db.prepare("DELETE FROM courier_tokens WHERE provider = ?").bind(provider).run();
}

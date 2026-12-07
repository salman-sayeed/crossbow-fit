// Secrets aren't in wrangler.jsonc, so `wrangler types` only sees them when a
// local .env exists. Declare them here so typecheck works on a fresh clone.
declare namespace Cloudflare {
  interface Env {
    SESSION_SECRET: string;
    // Courier secrets (optional: a provider without them is hidden). Never in the store app.
    STEADFAST_API_KEY: string;
    STEADFAST_SECRET_KEY: string;
    CARRYBEE_CLIENT_ID: string;
    CARRYBEE_CLIENT_SECRET: string;
    CARRYBEE_CLIENT_CONTEXT: string;
    CARRYBEE_BASE_URL: string;
    CARRYBEE_WEBHOOK_SECRET: string;
    CARRYBEE_WEBHOOK_INTEGRATION_ID: string;
    STEADFAST_WEBHOOK_TOKEN: string;
    PATHAO_CLIENT_ID: string;
    PATHAO_CLIENT_SECRET: string;
    PATHAO_USERNAME: string;
    PATHAO_PASSWORD: string;
    PATHAO_BASE_URL: string;
    // Web Push (Notifications page). Missing = push is off. Generate with `node scripts/vapid-keys.ts`.
    VAPID_PUBLIC_KEY: string;
    VAPID_PRIVATE_KEY: string;
    VAPID_SUBJECT: string;
  }
}

declare namespace App {
  interface Locals {
    /** Set by middleware for every request except public paths. */
    admin: import("@crossbow/core/db/admin").Admin | null;
  }
}

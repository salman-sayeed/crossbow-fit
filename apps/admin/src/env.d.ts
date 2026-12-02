// Secrets aren't in wrangler.jsonc, so `wrangler types` only sees them when a
// local .env exists. Declare them here so typecheck works on a fresh clone.
declare namespace Cloudflare {
  interface Env {
    SESSION_SECRET: string;
  }
}

declare namespace App {
  interface Locals {
    /** Set by middleware for every request except public paths. */
    admin: import("@crossbow/core/db/admin").Admin | null;
  }
}

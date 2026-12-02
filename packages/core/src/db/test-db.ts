// Test helper (not exported from the package): a fresh local D1 with all
// migrations applied, running in workerd through wrangler. Dev data is never touched.

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getPlatformProxy } from "wrangler";
import type { Database } from "./client.ts";

const CORE = resolve(import.meta.dirname, "../..");
const CONFIG = resolve(CORE, "../../apps/admin/wrangler.jsonc");
const WRANGLER = join(CORE, "node_modules/.bin/wrangler");

export interface TestDb {
  db: Database;
  dispose(): Promise<void>;
}

export async function createTestDb(): Promise<TestDb> {
  const dir = mkdtempSync(join(tmpdir(), "cbf-d1-test-"));
  const res = spawnSync(WRANGLER, ["d1", "migrations", "apply", "crossbow-fit", "--local", "--persist-to", dir, "--config", CONFIG], {
    encoding: "utf8",
    env: { ...process.env, CI: "1" },
  });
  if (res.status !== 0) throw new Error(`migrations failed:\n${res.stderr || res.stdout}`);
  const proxy = await getPlatformProxy<{ DB: Database }>({ configPath: CONFIG, persist: { path: join(dir, "v3") } });
  return {
    db: proxy.env.DB,
    async dispose() {
      await proxy.dispose();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** The sysadmin row most tests need as an actor (id 1). */
export async function insertTestAdmin(db: Database): Promise<{ id: number }> {
  await db
    .prepare("INSERT INTO admins (name, email, password_hash, role, created_at) VALUES ('Sys', 'sys@test', 'x', 'sysadmin', '2026-01-01T00:00:00Z')")
    .run();
  return { id: 1 };
}

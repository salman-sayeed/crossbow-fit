// Run SQL on the shared D1 database through wrangler, locally or on Cloudflare.
// Scripts don't run inside a Worker, so they use `wrangler d1 execute`.

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const ROOT = resolve(import.meta.dirname, "../..");
const ADMIN_APP = join(ROOT, "apps/admin");
const WRANGLER = join(ADMIN_APP, "node_modules/.bin/wrangler");
const DB_NAME = "crossbow-fit";

export type Target = { kind: "local"; persistTo: string } | { kind: "remote" };

/** --remote → Cloudflare. Otherwise local (shared .wrangler/state, or --persist-to <dir>). */
export function targetFromArgs(argv: string[] = process.argv.slice(2)): Target {
  if (argv.includes("--remote")) return { kind: "remote" };
  const i = argv.indexOf("--persist-to");
  const persistTo = i >= 0 && argv[i + 1] ? resolve(argv[i + 1]!) : join(ROOT, ".wrangler/state");
  return { kind: "local", persistTo };
}

export function describe(target: Target): string {
  return target.kind === "remote" ? "REMOTE Cloudflare D1 database" : `local D1 database (${target.persistTo})`;
}

function execute(target: Target, extra: string[]): Record<string, unknown>[] {
  const args = [
    "d1", "execute", DB_NAME,
    ...(target.kind === "remote" ? ["--remote"] : ["--local", "--persist-to", target.persistTo]),
    "--json",
    ...extra,
  ];
  const res = spawnSync(WRANGLER, args, {
    cwd: ADMIN_APP,
    encoding: "utf8",
    env: { ...process.env, CI: "1" }, // no interactive "continue?" prompts
  });
  if (res.status !== 0) {
    throw new Error(`wrangler d1 execute failed:\n${res.stderr || res.stdout}`);
  }
  // --json prints an array of { results, success, meta } (one per statement).
  const start = res.stdout.indexOf("[");
  const parsed = JSON.parse(res.stdout.slice(start)) as { results?: Record<string, unknown>[] }[];
  return parsed.flatMap((r) => r.results ?? []);
}

/** One read query. Values must be inlined with lit(). */
export function query<T = Record<string, unknown>>(target: Target, sql: string): T[] {
  return execute(target, ["--command", sql]) as T[];
}

/** Several statements from a temp file (deleted afterwards). */
export function exec(target: Target, statements: string[]): void {
  const dir = mkdtempSync(join(tmpdir(), "crossbow-sql-"));
  const file = join(dir, "run.sql");
  try {
    writeFileSync(file, statements.map((s) => s.trim().replace(/;?$/, ";")).join("\n") + "\n", { mode: 0o600 });
    execute(target, ["--file", file]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * SQL literal for values we inline (wrangler d1 execute has no bound params).
 * Only used by these trusted scripts on zod-validated input.
 */
export function lit(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new Error(`Only whole numbers can be inlined, got ${value}`);
    return String(value);
  }
  if (value.includes("\0")) throw new Error("NUL byte in SQL string");
  return `'${value.replace(/'/g, "''")}'`;
}

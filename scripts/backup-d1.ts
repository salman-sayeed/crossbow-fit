// Back up the D1 database to a local folder as a gzipped .sql file.
//
//   pnpm backup                      # Cloudflare (remote) database → ./backups
//   pnpm backup --keep 12            # also delete all but the newest 12 backups
//   pnpm backup --dir ~/CBF-backups  # another folder (or set BACKUP_DIR)
//   pnpm backup --local              # your local dev database (for trying it out)
//
// Backups contain customer names, phones and addresses and admin password
// hashes. Keep the folder private. ./backups is git-ignored.

import { spawnSync } from "node:child_process";
import { createReadStream, createWriteStream, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { ROOT } from "./lib/d1.ts";

const DB_NAME = "crossbow-fit";
const WRANGLER = join(ROOT, "apps/admin/node_modules/.bin/wrangler");
const ADMIN_CONFIG = join(ROOT, "apps/admin/wrangler.jsonc");

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const local = flag("--local");
const keepRaw = value("--keep");
const keep = keepRaw === undefined ? undefined : Number(keepRaw);
if (keep !== undefined && (!Number.isInteger(keep) || keep < 1)) {
  console.error("--keep needs a whole number of 1 or more");
  process.exit(1);
}
const dirArg = value("--dir") ?? process.env.BACKUP_DIR ?? join(ROOT, "backups");
const dir = resolve(dirArg.replace(/^~(?=$|\/)/, homedir()));
mkdirSync(dir, { recursive: true, mode: 0o700 });

const kind = local ? "local" : "remote";
const stamp = new Date().toISOString().replace(/:/g, "").replace(/\.\d+Z$/, "Z"); // 2026-12-03T210000Z
const gzFile = join(dir, `${DB_NAME}-${kind}-${stamp}.sql.gz`);
const schemaFile = join(dir, `.tmp-${stamp}-schema.sql`);
const dataFile = join(dir, `.tmp-${stamp}-data.sql`);

// `wrangler d1 export --local` reads the database next to the config file it is given,
// and our shared local dev database lives in <repo>/.wrangler/state. So for --local we
// point it at a throwaway config in the repo root (removed again below).
const tmpConfig = join(ROOT, ".backup-wrangler.tmp.jsonc");
let config = ADMIN_CONFIG;
if (local) {
  // Local data is stored per database_id, so use the same id as the apps.
  const databaseId = /"database_id"\s*:\s*"([^"]+)"/.exec(readFileSync(ADMIN_CONFIG, "utf8"))?.[1];
  if (!databaseId) throw new Error(`No database_id found in ${ADMIN_CONFIG}`);
  writeFileSync(
    tmpConfig,
    JSON.stringify({
      name: "crossbow-fit-backup",
      compatibility_date: "2026-11-30",
      d1_databases: [{ binding: "DB", database_name: DB_NAME, database_id: databaseId }],
    }),
  );
  config = tmpConfig;
}

function exportPart(extra: string, output: string): void {
  const res = spawnSync(WRANGLER, ["d1", "export", DB_NAME, `--${kind}`, extra, "--output", output, "--config", config, "-y"], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, CI: "1" },
  });
  if (res.status !== 0) {
    console.error(res.stderr || res.stdout);
    throw new Error(kind === "remote" ? "Export failed. Are you logged in? Run: pnpm --filter @crossbow/admin exec wrangler login" : "Export failed.");
  }
}

// Two passes, joined into one file: all tables/indexes/triggers first, then the rows.
// A single export writes tables in creation order with their rows, and `orders`
// (created early) references `admins` (created later), so restoring a single-pass
// export with any order in it fails with "no such table: admins".
console.log(`Exporting ${kind} database "${DB_NAME}" (schema, then data)…`);
let rawSize = 0;
let failed = false;
try {
  exportPart("--no-data", schemaFile);
  exportPart("--no-schema", dataFile);
  rawSize = statSync(schemaFile).size + statSync(dataFile).size;
  const gzip = createGzip({ level: 9 });
  const out = createWriteStream(gzFile, { mode: 0o600 });
  const done = pipeline(gzip, out);
  for (const f of [schemaFile, dataFile]) {
    for await (const chunk of createReadStream(f)) if (!gzip.write(chunk)) await new Promise((r) => gzip.once("drain", r));
    gzip.write("\n");
  }
  gzip.end();
  await done;
} catch (err) {
  failed = true;
  rmSync(gzFile, { force: true });
  console.error(err instanceof Error ? err.message : err);
} finally {
  rmSync(schemaFile, { force: true });
  rmSync(dataFile, { force: true });
  if (local) rmSync(tmpConfig, { force: true });
}
if (failed) process.exit(1);

const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
console.log(`Saved ${gzFile} (${kb(statSync(gzFile).size)}, ${kb(rawSize)} uncompressed)`);

if (keep !== undefined) {
  const pattern = new RegExp(`^${DB_NAME}-${kind}-\\d{4}-\\d{2}-\\d{2}T\\d{6}Z\\.sql\\.gz$`);
  const old = readdirSync(dir)
    .filter((f) => pattern.test(f))
    .sort() // names sort by time
    .reverse()
    .slice(keep);
  for (const f of old) rmSync(join(dir, f));
  if (old.length) console.log(`Deleted ${old.length} older ${kind} backup(s), kept the newest ${keep}.`);
}

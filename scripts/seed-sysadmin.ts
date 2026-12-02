// Create THE sysadmin (there is exactly one). Refuses if one already exists.
//
//   pnpm seed:sysadmin              # local dev database
//   pnpm seed:sysadmin --remote     # Cloudflare D1 (production)
//
// Values come from env vars, or you are asked for them:
//   SYSADMIN_NAME, SYSADMIN_EMAIL, SYSADMIN_PASSWORD

import { sysadminSeedInput } from "../packages/core/src/schema/admin.ts";
import { hashPassword } from "../packages/core/src/utils/password.ts";
import { describe, exec, lit, query, targetFromArgs } from "./lib/d1.ts";
import { ask, askHidden } from "./lib/prompt.ts";

async function main() {
  const target = targetFromArgs();
  console.log(`Target: ${describe(target)}`);

  const existing = query<{ n: number }>(target, "SELECT count(*) AS n FROM admins WHERE role = 'sysadmin'");
  if ((existing[0]?.n ?? 0) > 0) {
    console.error("A sysadmin already exists. Refusing to create another one.");
    process.exit(1);
  }

  const name = process.env.SYSADMIN_NAME ?? (await ask("Name: "));
  const email = process.env.SYSADMIN_EMAIL ?? (await ask("Email: "));
  let password = process.env.SYSADMIN_PASSWORD;
  if (!password) {
    password = await askHidden("Password (min 10 characters): ");
    const again = await askHidden("Repeat password: ");
    if (password !== again) {
      console.error("Passwords don't match.");
      process.exit(1);
    }
  }

  const parsed = sysadminSeedInput.safeParse({ name, email, password });
  if (!parsed.success) {
    for (const issue of parsed.error.issues) console.error(`- ${issue.path.join(".")}: ${issue.message}`);
    process.exit(1);
  }

  if (target.kind === "remote") {
    const ok = await ask(`Create sysadmin ${parsed.data.email} on the REMOTE database? Type "yes": `);
    if (ok !== "yes") {
      console.log("Cancelled.");
      process.exit(1);
    }
  }

  const hash = await hashPassword(parsed.data.password);
  const now = new Date().toISOString();
  try {
    // The unique index admins_one_sysadmin also blocks a second sysadmin at the database level.
    exec(target, [
      `INSERT INTO admins (name, email, password_hash, role, permissions, active, created_at)
       VALUES (${lit(parsed.data.name)}, ${lit(parsed.data.email)}, ${lit(hash)}, 'sysadmin', '[]', 1, ${lit(now)})`,
    ]);
  } catch (err) {
    const msg = String(err);
    if (msg.includes("admins_one_sysadmin") || msg.includes("admins.role")) console.error("A sysadmin already exists.");
    else if (msg.includes("admins.email")) console.error("That email is already used by another admin.");
    else console.error(msg);
    process.exit(1);
  }
  console.log(`Sysadmin ${parsed.data.email} created.`);
}

await main();

import { env } from "cloudflare:workers";
import { createSession, findAdminByEmail } from "@crossbow/core/db/admin";
import { clientIp, underLimit } from "@crossbow/core/http";
import { loginInput } from "@crossbow/core/schema";
import { hashPassword, verifyPassword } from "@crossbow/core/utils/password";
import { sessionSecret } from "./auth.ts";

// Checked when the email doesn't exist, so a wrong email takes as long as a wrong password.
let dummyHash: Promise<string> | undefined;

export type LoginResult =
  | { ok: true; token: string; expiresAt: string }
  | { ok: false; error: "rate_limited" | "invalid" };

export async function login(request: Request, input: unknown): Promise<LoginResult> {
  const parsed = loginInput.safeParse(input);
  const email = parsed.success ? parsed.data.email : "";

  const ipOk = await underLimit(env.LOGIN_LIMITER, `login:ip:${clientIp(request)}`);
  const emailOk = !email || (await underLimit(env.LOGIN_LIMITER, `login:email:${email}`));
  if (!ipOk || !emailOk) return { ok: false, error: "rate_limited" };
  if (!parsed.success) return { ok: false, error: "invalid" };

  const admin = await findAdminByEmail(env.DB, email);
  const hash = admin?.passwordHash ?? (await (dummyHash ??= hashPassword("not-a-real-password")));
  const passwordOk = await verifyPassword(parsed.data.password, hash);

  // One message for every failure: unknown email, wrong password, disabled account.
  if (!admin || !passwordOk || !admin.active) return { ok: false, error: "invalid" };

  const session = await createSession(env.DB, admin.id, sessionSecret());
  return { ok: true, ...session };
}

/** Only allow redirects back into this app. */
export function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}

// Small helpers for admin API routes.
import type { z } from "zod";
import { error, fieldErrors, readJson } from "@crossbow/core/http";

/** Read JSON and validate with zod. */
export async function parseBody<S extends z.ZodType>(
  request: Request,
  schema: S,
  maxBytes = 16_384,
): Promise<{ ok: true; data: z.infer<S> } | { ok: false; response: Response }> {
  const body = await readJson(request, maxBytes);
  if (!body.ok) return body;
  const parsed = schema.safeParse(body.data);
  if (!parsed.success) {
    const fields = fieldErrors(parsed.error);
    const first = Object.entries(fields)[0];
    return { ok: false, response: error(400, "invalid_input", first ? `${first[0]}: ${first[1]}` : "Check the form.", { fields }) };
  }
  return { ok: true, data: parsed.data };
}

/** Map a db error code to an HTTP error response. */
export function failWith(map: Record<string, readonly [number, string]>, code: string): Response {
  const [status, message] = map[code] ?? [500, "Something went wrong."];
  return error(status, code, message);
}

/** Positive integer route param, or null. */
export const intParam = (v: string | undefined) => (v && /^[1-9]\d{0,9}$/.test(v) ? Number(v) : null);

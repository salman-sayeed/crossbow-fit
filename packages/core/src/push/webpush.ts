// Web Push sending with Web Crypto only (runs on Cloudflare Workers and Node 22+).
// - VAPID (RFC 8292): ES256 JWT signed with our private key.
// - Payload encryption (RFC 8291, "aes128gcm" content coding, RFC 8188): one record.
// Admin only: the store build refuses anything under core/src/push/.

const enc = new TextEncoder();

export function b64uEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64uDecode(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

export interface VapidKeys {
  /** Uncompressed P-256 public key (65 bytes), base64url. Also given to the browser as applicationServerKey. */
  publicKey: string;
  /** Private scalar d (32 bytes), base64url. */
  privateKey: string;
  /** mailto: or https: contact for the push services. */
  subject: string;
}

export interface PushTarget {
  endpoint: string;
  /** Browser public key (65 bytes), base64url. */
  p256dh: string;
  /** Browser auth secret (16 bytes), base64url. */
  auth: string;
}

/** Valid VAPID keys? (Lengths only; a wrong pair fails at the push service with 401/403.) */
export function vapidKeysValid(k: Partial<VapidKeys>): k is VapidKeys {
  try {
    return !!k.subject && /^(mailto:|https:)/.test(k.subject) && b64uDecode(k.publicKey ?? "").length === 65 && b64uDecode(k.privateKey ?? "").length === 32;
  } catch {
    return false;
  }
}

/** Authorization header value: `vapid t=<jwt>, k=<public key>`. Valid 12 h. */
export async function vapidAuthorization(endpoint: string, keys: VapidKeys, now = new Date()): Promise<string> {
  const pub = b64uDecode(keys.publicKey);
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: b64uEncode(pub.slice(1, 33)), y: b64uEncode(pub.slice(33, 65)), d: keys.privateKey, ext: true },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const header = b64uEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now.getTime() / 1000) + 12 * 3600, sub: keys.subject };
  const unsigned = `${header}.${b64uEncode(enc.encode(JSON.stringify(claims)))}`;
  // Web Crypto ECDSA signatures are already raw r||s (64 bytes), as JWS wants.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(unsigned)));
  return `vapid t=${unsigned}.${b64uEncode(sig)}, k=${keys.publicKey}`;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

const RECORD_SIZE = 4096;
/** Plain payload limit: one record minus the AEAD tag and the delimiter byte. */
export const MAX_PAYLOAD_BYTES = RECORD_SIZE - 16 - 1;

/** RFC 8291 encryption of `payload` for one browser subscription. `testing` fixes salt/keys for tests. */
export async function encryptPayload(
  target: Pick<PushTarget, "p256dh" | "auth">,
  payload: Uint8Array,
  testing?: { salt?: Uint8Array; serverKeys?: CryptoKeyPair },
): Promise<Uint8Array> {
  if (payload.length > MAX_PAYLOAD_BYTES) throw new Error("push payload too large");
  const uaPublic = b64uDecode(target.p256dh);
  const authSecret = b64uDecode(target.auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error("bad subscription keys");

  const server = testing?.serverKeys ?? ((await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair);
  const asPublic = new Uint8Array((await crypto.subtle.exportKey("raw", server.publicKey)) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  // Spec/runtime name is `public` (workers-types spell it `$public`).
  const ecdh = { name: "ECDH", public: uaKey } as unknown as SubtleCryptoDeriveKeyAlgorithm;
  const shared = new Uint8Array(await crypto.subtle.deriveBits(ecdh, server.privateKey, 256));

  const ikm = await hkdf(authSecret, shared, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = testing?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, concat(payload, new Uint8Array([2]))));
  const header = new Uint8Array(16 + 4 + 1 + 65);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = 65;
  header.set(asPublic, 21);
  return concat(header, cipher);
}

export type PushSendResult = { ok: true } | { ok: false; gone: boolean; status: number | null; reason: string };

export interface SendOptions {
  /** Seconds the push service keeps it for an offline device. */
  ttl?: number;
  /** Replaces an undelivered message with the same topic (≤ 32 base64url characters). */
  topic?: string;
  urgency?: "very-low" | "low" | "normal" | "high";
  timeoutMs?: number;
  fetch?: typeof fetch;
  now?: Date;
}

/** Encrypt and POST one message. Never throws. `gone` = the subscription no longer exists (404/410): delete it. */
export async function sendPush(target: PushTarget, payload: string, keys: VapidKeys, opts: SendOptions = {}): Promise<PushSendResult> {
  try {
    const body = await encryptPayload(target, enc.encode(payload));
    const headers: Record<string, string> = {
      authorization: await vapidAuthorization(target.endpoint, keys, opts.now),
      "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream",
      ttl: String(opts.ttl ?? 86_400),
      urgency: opts.urgency ?? "high",
    };
    const topic = opts.topic?.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
    if (topic) headers.topic = topic;
    const res = await (opts.fetch ?? fetch)(target.endpoint, { method: "POST", headers, body, signal: AbortSignal.timeout(opts.timeoutMs ?? 5_000) });
    if (res.status >= 200 && res.status < 300) return { ok: true };
    const text = (await res.text().catch(() => "")).slice(0, 200);
    return { ok: false, gone: res.status === 404 || res.status === 410, status: res.status, reason: text || `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, gone: false, status: null, reason: err instanceof Error ? err.name === "TimeoutError" ? "timeout" : err.message : "error" };
  }
}

import { describe, expect, it } from "vitest";
import { fakeBrowser, testVapid } from "./test-helpers.ts";
import { pushEndpointAllowed } from "../notifications.ts";
import { b64uDecode, encryptPayload, sendPush, vapidAuthorization, vapidKeysValid } from "./webpush.ts";

const enc = new TextEncoder();

describe("web push encryption (RFC 8291)", () => {
  it("round-trips a payload a browser can decrypt", async () => {
    const browser = await fakeBrowser();
    const body = await encryptPayload(browser, enc.encode(JSON.stringify({ title: "New order CBF-7K2Q" })));
    expect(JSON.parse(await browser.decrypt(body))).toEqual({ title: "New order CBF-7K2Q" });
  });

  it("refuses bad keys and oversized payloads", async () => {
    const browser = await fakeBrowser();
    await expect(encryptPayload({ ...browser, auth: "AAAA" }, enc.encode("x"))).rejects.toThrow();
    await expect(encryptPayload(browser, new Uint8Array(5000))).rejects.toThrow("too large");
  });
});

describe("VAPID", () => {
  it("signs an ES256 JWT for the push service origin", async () => {
    const { keys, verifyKey } = await testVapid();
    expect(vapidKeysValid(keys)).toBe(true);
    expect(vapidKeysValid({ ...keys, subject: "hello@x" })).toBe(false);
    const now = new Date("2026-12-08T10:00:00Z");
    const auth = await vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", keys, now);
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(auth)!;
    expect(m[4]).toBe(keys.publicKey);
    const claims = JSON.parse(new TextDecoder().decode(b64uDecode(m[2]!)));
    expect(claims).toEqual({ aud: "https://fcm.googleapis.com", exp: now.getTime() / 1000 + 12 * 3600, sub: "mailto:test@example.com" });
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifyKey, b64uDecode(m[3]!), enc.encode(`${m[1]}.${m[2]}`));
    expect(ok).toBe(true);
  });
});

describe("sendPush", () => {
  it("posts encrypted bytes with the right headers and maps 410 to gone", async () => {
    const { keys } = await testVapid();
    const browser = await fakeBrowser();
    const target = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", ...browser };
    let seen: RequestInit | undefined;
    const ok = await sendPush(target, '{"a":1}', keys, { topic: "order-CBF-7K2Q", fetch: async (_u, init) => ((seen = init), new Response(null, { status: 201 })) });
    expect(ok).toEqual({ ok: true });
    const h = seen!.headers as Record<string, string>;
    expect(h["content-encoding"]).toBe("aes128gcm");
    expect(h.topic).toBe("order-CBF-7K2Q");
    expect(await browser.decrypt(seen!.body as Uint8Array)).toBe('{"a":1}');

    const gone = await sendPush(target, "{}", keys, { fetch: async () => new Response("expired", { status: 410 }) });
    expect(gone).toMatchObject({ ok: false, gone: true, status: 410 });
    const slow = await sendPush(target, "{}", keys, {
      timeoutMs: 20,
      fetch: (_u, init) => new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason))),
    });
    expect(slow).toMatchObject({ ok: false, gone: false, reason: "timeout" });
  });

  it("only allows real push services as endpoints", () => {
    expect(pushEndpointAllowed("https://fcm.googleapis.com/fcm/send/x")).toBe(true);
    expect(pushEndpointAllowed("https://web.push.apple.com/abc")).toBe(true);
    expect(pushEndpointAllowed("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(true);
    expect(pushEndpointAllowed("https://wns2-par02p.notify.windows.com/w/?token=x")).toBe(true);
    expect(pushEndpointAllowed("http://fcm.googleapis.com/x")).toBe(false);
    expect(pushEndpointAllowed("https://evil.example/fcm.googleapis.com")).toBe(false);
    expect(pushEndpointAllowed("https://fcm.googleapis.com.evil.example/x")).toBe(false);
  });
});

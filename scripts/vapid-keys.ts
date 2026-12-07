// One-time: make a VAPID key pair for admin push notifications.
//   node scripts/vapid-keys.ts
// Prints the three values to store as admin Worker secrets (and in apps/admin/.env for local dev).
// Keep the private key secret. Changing the keys later means every device must turn notifications on again.
const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
const pub = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");

console.log(`VAPID_PUBLIC_KEY=${b64u(pub)}`);
console.log(`VAPID_PRIVATE_KEY=${jwk.d}`);
console.log("VAPID_SUBJECT=mailto:hello@crossbowfit.studio");

export {};

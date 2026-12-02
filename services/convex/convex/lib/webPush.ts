// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Web Push with WebCrypto only: the message body is encrypted for the browser's subscription keys under RFC 8291
// (`aes128gcm` content coding, RFC 8188, one record) and the request carries a VAPID ES256 JWT (RFC 8292). Keys are
// base64url as browsers and the usual VAPID tools give them: the subscription's `p256dh` (65-byte uncompressed P-256
// point) and `auth` (16 bytes), the VAPID public key (65 bytes) and private key (the 32-byte scalar).

const enc = new TextEncoder();

type CryptoKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;
type P256Jwk = { kty: "EC"; crv: "P-256"; x: string; y: string; d?: string; ext: boolean };

export function base64UrlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlDecode(text: string): Uint8Array {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** A copy backed by a plain ArrayBuffer, the type WebCrypto takes. */
const buf = (u: Uint8Array): ArrayBuffer => u.slice().buffer as ArrayBuffer;

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", buf(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, buf(data)));
}

/** HKDF-SHA-256 for an output of at most 32 bytes: one extract and one expand block. */
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const prk = await hmac(salt, ikm);
  return (await hmac(prk, concat(info, new Uint8Array([1])))).slice(0, length);
}

/** True for a 65-byte uncompressed P-256 point. */
export function isP256Point(bytes: Uint8Array): boolean {
  return bytes.length === 65 && bytes[0] === 4;
}

/** The JWK of a P-256 key from its uncompressed public point and, for a private key, its scalar. */
function p256Jwk(publicPoint: Uint8Array, scalar?: Uint8Array): P256Jwk {
  if (!isP256Point(publicPoint)) throw new Error("a P-256 public key is a 65-byte uncompressed point");
  return {
    kty: "EC",
    crv: "P-256",
    x: base64UrlEncode(publicPoint.slice(1, 33)),
    y: base64UrlEncode(publicPoint.slice(33, 65)),
    ...(scalar ? { d: base64UrlEncode(scalar) } : {}),
    ext: true,
  };
}

export interface SenderKeys {
  /** The application server's ephemeral ECDH key pair; its public half is the 65-byte point. */
  readonly privateKey: CryptoKey;
  readonly publicKey: Uint8Array;
}

/** A fresh ephemeral ECDH key pair for one message. */
export async function ephemeralKeys(): Promise<SenderKeys> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as { privateKey: CryptoKey; publicKey: CryptoKey };
  return { privateKey: pair.privateKey, publicKey: new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)) };
}

/** Sender keys from a known private scalar and its public point (tests replay the RFC 8291 example with them). */
export async function senderKeysFrom(publicPoint: Uint8Array, scalar: Uint8Array): Promise<SenderKeys> {
  const privateKey = await crypto.subtle.importKey("jwk", p256Jwk(publicPoint, scalar), { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  return { privateKey, publicKey: publicPoint };
}

/** Record size written in the header; one record carries the whole message. */
const RECORD_SIZE = 4096;

/**
 * Encrypts `plaintext` for a subscription (RFC 8291 section 3.4): ECDH with the browser's key, the auth secret mixed in,
 * then one aes128gcm record with the last-record delimiter. Returns the request body (header and ciphertext).
 */
export async function encryptPayload(
  plaintext: Uint8Array,
  subscription: { p256dh: Uint8Array; auth: Uint8Array },
  sender?: SenderKeys,
  salt: Uint8Array = crypto.getRandomValues(new Uint8Array(16)),
): Promise<Uint8Array> {
  if (!isP256Point(subscription.p256dh)) throw new Error("p256dh is not a 65-byte P-256 point");
  if (subscription.auth.length !== 16) throw new Error("auth is not 16 bytes");
  if (salt.length !== 16) throw new Error("salt is not 16 bytes");
  if (plaintext.length > RECORD_SIZE - 17 - 86) throw new Error("payload too large for one record");
  const as = sender ?? (await ephemeralKeys());
  const uaKey = await crypto.subtle.importKey("raw", buf(subscription.p256dh), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const keyInfo = concat(enc.encode("WebPush: info\0"), subscription.p256dh, as.publicKey);
  const ikm = await hkdf(subscription.auth, ecdhSecret, keyInfo, 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", buf(cek), { name: "AES-GCM" }, false, ["encrypt"]);
  const record = concat(plaintext, new Uint8Array([2]));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: buf(nonce), tagLength: 128 }, aes, buf(record)));
  const header = new Uint8Array(21 + as.publicKey.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = as.publicKey.length;
  header.set(as.publicKey, 21);
  return concat(header, ciphertext);
}

/** The audience of a push endpoint: its origin. */
export function audienceOf(endpoint: string): string {
  return new URL(endpoint).origin;
}

/**
 * The `Authorization` header value for a push request (RFC 8292): `vapid t=<ES256 JWT>, k=<public key>`. The JWT names
 * the endpoint's origin, expires in 12 hours (at most 24 are allowed) and carries the contact `subject`.
 */
export async function vapidAuthorization(
  endpoint: string,
  vapid: { publicKey: string; privateKey: string; subject: string },
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<string> {
  const publicPoint = base64UrlDecode(vapid.publicKey);
  const scalar = base64UrlDecode(vapid.privateKey);
  if (scalar.length !== 32) throw new Error("VAPID private key is not a 32-byte scalar");
  const key = await crypto.subtle.importKey("jwk", p256Jwk(publicPoint, scalar), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const header = base64UrlEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = base64UrlEncode(enc.encode(JSON.stringify({ aud: audienceOf(endpoint), exp: nowSeconds + 12 * 3600, sub: vapid.subject })));
  const signingInput = `${header}.${claims}`;
  // WebCrypto's ECDSA signature is r || s (64 bytes), the JWS ES256 form.
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, buf(enc.encode(signingInput))));
  return `vapid t=${signingInput}.${base64UrlEncode(signature)}, k=${base64UrlEncode(publicPoint)}`;
}

/** The request one push sends: the endpoint, its headers and the encrypted body. */
export async function pushRequest(
  subscription: { endpoint: string; p256dh: string; auth: string },
  payload: string,
  vapid: { publicKey: string; privateKey: string; subject: string },
  ttlSeconds = 24 * 3600,
): Promise<{ url: string; init: { method: "POST"; headers: Record<string, string>; body: ArrayBuffer } }> {
  const body = await encryptPayload(enc.encode(payload), { p256dh: base64UrlDecode(subscription.p256dh), auth: base64UrlDecode(subscription.auth) });
  return {
    url: subscription.endpoint,
    init: {
      method: "POST",
      headers: {
        authorization: await vapidAuthorization(subscription.endpoint, vapid),
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: String(ttlSeconds),
        urgency: "normal",
      },
      body: buf(body),
    },
  };
}

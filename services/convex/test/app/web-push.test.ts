// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Web Push with WebCrypto: the RFC 8291 example message is reproduced byte for byte, the VAPID JWT verifies with the
// public key and names the endpoint's origin, and the keeper's health report signature binds the timestamp.

import { describe, expect, test } from "vitest"
import { base64UrlDecode, base64UrlEncode, encryptPayload, senderKeysFrom, vapidAuthorization } from "../../convex/lib/webPush"
import { isPushServiceEndpoint } from "../../convex/wallet/push"
import { hmacHex, parseHealthReport, verifyHealthRequest } from "../../convex/lib/keeperHealth"

describe("RFC 8291 encryption", () => {
  test("reproduces the example message of section 5", async () => {
    const sender = await senderKeysFrom(
      base64UrlDecode("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"),
      base64UrlDecode("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
    )
    const body = await encryptPayload(
      new TextEncoder().encode("When I grow up, I want to be a watermelon"),
      {
        p256dh: base64UrlDecode("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
        auth: base64UrlDecode("BTBZMqHH6r4Tts7J_aSIgg"),
      },
      sender,
      base64UrlDecode("DGv6ra1nlYgDCS1FRnbzlw"),
    )
    expect(base64UrlEncode(body)).toBe(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    )
  })

  test("refuses malformed subscription keys", async () => {
    const plaintext = new TextEncoder().encode("x")
    await expect(encryptPayload(plaintext, { p256dh: new Uint8Array(64), auth: new Uint8Array(16) })).rejects.toThrow(/p256dh/)
    await expect(encryptPayload(plaintext, { p256dh: new Uint8Array(65).fill(4, 0, 1), auth: new Uint8Array(15) })).rejects.toThrow(/auth/)
  })
})

describe("push services", () => {
  test("only a browser push service's https address is accepted", () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc:def",
      "https://jmt17.google.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/abc",
      "https://wns2-par02p.notify.windows.com/w/?token=abc",
    ])
      expect(isPushServiceEndpoint(endpoint), endpoint).toBe(true)
    for (const endpoint of [
      "https://example.com/collect",
      "https://fcm.googleapis.com.evil.example/x",
      "https://evilpush.apple.com.example/x",
      "https://notpush-apple.com/x",
      "https://xfcm.googleapis.com/x",
      "https://fcm.googleapis.com@evil.example/x",
      "https://user:pw@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "http://fcm.googleapis.com/x",
      "https://169.254.169.254/latest",
      "not a url",
    ])
      expect(isPushServiceEndpoint(endpoint), endpoint).toBe(false)
  })
})

type Key = Awaited<ReturnType<typeof crypto.subtle.importKey>>

describe("VAPID", () => {
  test("signs an ES256 JWT for the endpoint's origin that the public key verifies", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as { privateKey: Key; publicKey: Key }
    const publicPoint = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))
    const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey)
    const vapid = { publicKey: base64UrlEncode(publicPoint), privateKey: jwk.d!, subject: "mailto:ops@example.com" }
    const header = await vapidAuthorization("https://push.example.net/send/abc?x=1", vapid, 1_000)
    const match = /^vapid t=([^,]+), k=(.+)$/.exec(header)
    expect(match).not.toBeNull()
    const [h, c, s] = match![1]!.split(".")
    expect(match![2]).toBe(vapid.publicKey)
    expect(JSON.parse(new TextDecoder().decode(base64UrlDecode(h!)))).toEqual({ typ: "JWT", alg: "ES256" })
    expect(JSON.parse(new TextDecoder().decode(base64UrlDecode(c!)))).toEqual({ aud: "https://push.example.net", exp: 1_000 + 12 * 3600, sub: "mailto:ops@example.com" })
    const signature = base64UrlDecode(s!)
    expect(signature.length).toBe(64)
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pair.publicKey, signature, new TextEncoder().encode(`${h}.${c}`))
    expect(ok).toBe(true)
  })
})

describe("keeper health report", () => {
  const body = JSON.stringify({ chainId: 1, block: "100", accounts: [{ spoke: `0x${"a".repeat(40)}`, proxy: `0x${"B".repeat(40)}`, healthFactorWad: "1200000000000000000" }] })
  const now = 1_700_000_000_000
  const ts = String(now / 1000)

  test("accepts a signature over the timestamp and the raw body", async () => {
    const signature = await hmacHex("s3cret", `${ts}.${body}`)
    expect(await verifyHealthRequest("s3cret", { signature, timestamp: ts }, body, now)).toEqual({ ok: true })
  })

  test("refuses another secret, another body, a stale time or a missing header", async () => {
    const signature = await hmacHex("s3cret", `${ts}.${body}`)
    expect((await verifyHealthRequest("other", { signature, timestamp: ts }, body, now)).ok).toBe(false)
    expect((await verifyHealthRequest("s3cret", { signature, timestamp: ts }, `${body} `, now)).ok).toBe(false)
    expect(await verifyHealthRequest("s3cret", { signature, timestamp: ts }, body, now + 6 * 60_000)).toEqual({ ok: false, reason: "stale timestamp" })
    expect((await verifyHealthRequest("s3cret", { signature: null, timestamp: ts }, body, now)).ok).toBe(false)
  })

  test("parses the report and lower-cases addresses", () => {
    expect(parseHealthReport(body)).toEqual({ chainId: 1, block: "100", accounts: [{ spoke: `0x${"a".repeat(40)}`, proxy: `0x${"b".repeat(40)}`, healthFactorWad: "1200000000000000000" }] })
    expect(parseHealthReport("{}")).toBeNull()
    expect(parseHealthReport(JSON.stringify({ chainId: 1, block: "1", accounts: [{ spoke: "0x1", proxy: "0x2", healthFactorWad: "1" }] }))).toBeNull()
  })
})

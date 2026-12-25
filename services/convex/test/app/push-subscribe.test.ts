// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A browser's push subscription and the wallet it belongs to: another wallet moves it only with that browser's own keys.

import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { api } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { base64UrlEncode } from "../../convex/lib/webPush"

const modules = import.meta.glob("../../convex/**/*.*s")
const A = "0x00000000000000000000000000000000000000a1"
const B = "0x00000000000000000000000000000000000000b2"
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/browser-one"

/** A browser's keys: a P-256 point and a 16-byte secret, both filled with `n`. */
const keys = (n: number) => {
  const point = new Uint8Array(65).fill(n)
  point[0] = 4
  return { p256dh: base64UrlEncode(point), auth: base64UrlEncode(new Uint8Array(16).fill(n)) }
}

function setup() {
  const t = convexTest(schema, modules)
  registerRateLimiter(t)
  const as = (wallet: string) => t.withIdentity({ subject: wallet })
  const subscribe = (wallet: string, k = keys(1), endpoint = ENDPOINT) => as(wallet).mutation(api.wallet.push.subscribe, { wallet, endpoint, ...k })
  const unsubscribe = (wallet: string, endpoint = ENDPOINT) => as(wallet).mutation(api.wallet.push.unsubscribe, { wallet, endpoint })
  const rows = () => t.run((ctx) => ctx.db.query("pushSubscriptions").collect())
  return { subscribe, unsubscribe, rows }
}

describe("push subscribe", () => {
  test("another wallet cannot take a browser's address without that browser's keys", async () => {
    const q = setup()
    await q.subscribe(A)
    await expect(q.subscribe(B, keys(2))).rejects.toThrow(/INVALID_SUBSCRIPTION/)
    expect((await q.rows()).map((row) => row.wallet)).toEqual([A])
    expect(await q.unsubscribe(B)).toEqual({ removed: false })
    expect(await q.rows()).toHaveLength(1)
  })

  test("another wallet signed in on the same browser takes its subscription over; the one before loses it", async () => {
    const q = setup()
    await q.subscribe(A)
    expect(await q.subscribe(B)).toEqual({ subscribed: true })
    const rows = await q.rows()
    expect(rows.map((row) => [row.wallet, row.endpoint])).toEqual([[B, ENDPOINT]])
    expect(await q.unsubscribe(A)).toEqual({ removed: false })
    expect(await q.unsubscribe(B)).toEqual({ removed: true })
    expect(await q.rows()).toEqual([])
  })

  test("the same wallet subscribing again with new keys updates its row", async () => {
    const q = setup()
    await q.subscribe(A)
    await q.subscribe(A, keys(3))
    const rows = await q.rows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ wallet: A, ...keys(3) })
  })
})

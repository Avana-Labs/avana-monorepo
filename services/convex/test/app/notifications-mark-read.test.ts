// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Single notification reads (P11): a For you card dismissed, or a notification opened from the panel, marks only those
// notifications read, and only the caller's own.

import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { api } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { MARK_READ_MAX_IDS } from "../../convex/wallet/notifications"

const modules = import.meta.glob("../../convex/**/*.*s")
const A = "0x00000000000000000000000000000000000000a1"
const B = "0x00000000000000000000000000000000000000b2"

function harness() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

/** `count` unread notifications of `wallet`, oldest first; returns their ids. */
function seed(t: ReturnType<typeof harness>, wallet: string, count: number): Promise<string[]> {
  return t.run(async (ctx) => {
    const ids: string[] = []
    for (let i = 0; i < count; i++) {
      ids.push(await ctx.db.insert("notifications", { wallet, category: "borrow", kind: "tx", title: `t${i}`, body: "b", dedupeKey: `${wallet}:${i}`, createdAt: 100 + i }))
    }
    return ids
  })
}

/** The id at `index` of what `seed` returned: a clear failure, not an undefined id, if the seed came back short. */
function idAt(ids: readonly string[], index: number): string {
  const id = ids[index]
  if (id === undefined) throw new Error(`seed returned ${ids.length} id(s); expected one at index ${index}`)
  return id
}

describe("wallet.notifications.markRead", () => {
  test("marks the listed notifications read and leaves the rest unread", async () => {
    const t = harness()
    const ids = await seed(t, A, 3)
    const [first, second, third] = [idAt(ids, 0), idAt(ids, 1), idAt(ids, 2)]
    const asA = t.withIdentity({ subject: A })

    expect(await asA.mutation(api.wallet.notifications.markRead, { wallet: A, ids: [first, third, first] })).toEqual({ updated: 2 })
    const rows = await asA.query(api.wallet.notifications.list, { wallet: A })
    expect(rows.map((row) => [row.id, row.read])).toEqual([
      [third, true],
      [second, false],
      [first, true],
    ])
    expect(await asA.query(api.wallet.notifications.unreadCount, { wallet: A })).toBe(1)
    // Reading them again changes nothing.
    expect(await asA.mutation(api.wallet.notifications.markRead, { wallet: A, ids: [first] })).toEqual({ updated: 0 })
  })

  test("never reads another wallet's notifications, and skips ids that are not notifications", async () => {
    const t = harness()
    const mine = idAt(await seed(t, A, 1), 0)
    const theirs = idAt(await seed(t, B, 1), 0)

    expect(await t.withIdentity({ subject: A }).mutation(api.wallet.notifications.markRead, { wallet: A, ids: [theirs, "not-an-id", mine] })).toEqual({
      updated: 1,
    })
    expect(await t.withIdentity({ subject: B }).query(api.wallet.notifications.unreadCount, { wallet: B })).toBe(1)
  })

  test("requires the wallet's own session and caps the ids per call", async () => {
    const t = harness()
    const mine = idAt(await seed(t, A, 1), 0)

    await expect(t.mutation(api.wallet.notifications.markRead, { wallet: A, ids: [mine] })).rejects.toThrow(/UNAUTHENTICATED/)
    await expect(t.withIdentity({ subject: B }).mutation(api.wallet.notifications.markRead, { wallet: A, ids: [mine] })).rejects.toThrow(/WALLET_MISMATCH/)
    const tooMany = Array.from({ length: MARK_READ_MAX_IDS + 1 }, () => mine)
    await expect(t.withIdentity({ subject: A }).mutation(api.wallet.notifications.markRead, { wallet: A, ids: tooMany })).rejects.toThrow(/TOO_MANY_IDS/)
    expect(await t.withIdentity({ subject: A }).query(api.wallet.notifications.unreadCount, { wallet: A })).toBe(1)
  })
})

// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The server's logs name a wallet by its short form, never the whole address, and a push stored for a host that is no
// browser push service is dropped without being called.

import { ExportHttpError, PageRejected } from "@avana/export"
import { convexTest } from "convex-test"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { api, internal } from "../../convex/_generated/api"
import { base64UrlEncode } from "../../convex/lib/webPush"
import schema from "../../convex/schema"

const history = vi.hoisted(() => vi.fn())
vi.mock("../../convex/lib/exportClient.ts", () => ({ exportClient: () => ({ history }) }))
const modules = import.meta.glob("../../convex/**/*.*s")
const WALLET = "0x12ab00000000000000000000000000000000f3c1"

type Key = Awaited<ReturnType<typeof crypto.subtle.importKey>>
type KeyPair = { privateKey: Key; publicKey: Key }

let printed: string[] = []
beforeEach(() => {
  printed = []
  for (const level of ["warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...args) => void printed.push(args.join(" ")))
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function expectShort() {
  const text = printed.join("\n")
  expect(text).toContain("0x12ab…f3c1")
  expect(text).not.toContain(WALLET)
}

async function withChain() {
  const t = convexTest(schema, modules)
  await t.run((ctx) => ctx.db.insert("deployments", { chainId: 1, chainSlug: "ethereum", hubs: [], lendSpokes: [], cdpSpokes: [], explorerUrl: "", nativeUsdFeed: WALLET, release: "local" }))
  return { t, me: t.withIdentity({ subject: WALLET }) }
}

test("a failed history backfill", async () => {
  history.mockRejectedValue(new ExportHttpError(500, `/v1/history?wallet=${WALLET}`))
  const { me } = await withChain()
  expect(await me.action(api.wallet.backfill.run, { wallet: WALLET })).toEqual({ status: "error" })
  expectShort()
})

test("a rejected history page", async () => {
  history.mockRejectedValue(new PageRejected(`the page is not ${WALLET}'s`))
  const { me } = await withChain()
  await me.action(api.wallet.history.older, { wallet: WALLET, chainId: 1 }).catch(() => null)
  expectShort()
})

test("a refused push, while a subscription on another host is dropped uncalled", async () => {
  const signer = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as KeyPair
  const browser = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as KeyPair
  const raw = async (key: Key) => base64UrlEncode(new Uint8Array(await crypto.subtle.exportKey("raw", key)))
  vi.stubEnv("VAPID_PUBLIC_KEY", await raw(signer.publicKey))
  vi.stubEnv("VAPID_PRIVATE_KEY", (await crypto.subtle.exportKey("jwk", signer.privateKey)).d!)
  vi.stubEnv("VAPID_SUBJECT", "mailto:ops@example.com")
  const called: string[] = []
  vi.stubGlobal("fetch", async (url: string | URL | Request) => {
    called.push(String(url))
    return new Response(null, { status: 500 })
  })
  const p256dh = await raw(browser.publicKey)
  const auth = base64UrlEncode(new Uint8Array(16))
  const { t } = await withChain()
  const notificationId = await t.run(async (ctx) => {
    for (const endpoint of ["https://fcm.googleapis.com/fcm/send/abc", "https://collector.example/x"])
      await ctx.db.insert("pushSubscriptions", { wallet: WALLET, endpoint, p256dh, auth, createdAt: 1 })
    return await ctx.db.insert("notifications", { wallet: WALLET, category: "earn", kind: "k", title: "T", body: "B", dedupeKey: "d", createdAt: 1 } as never)
  })
  expect(await t.action(internal.wallet.push.send, { notificationId })).toEqual({ sent: 0, removed: 1 })
  expect(called).toEqual(["https://fcm.googleapis.com/fcm/send/abc"])
  expect((await t.run((ctx) => ctx.db.query("pushSubscriptions").collect())).map((s) => s.endpoint)).toEqual(["https://fcm.googleapis.com/fcm/send/abc"])
  expectShort()
})

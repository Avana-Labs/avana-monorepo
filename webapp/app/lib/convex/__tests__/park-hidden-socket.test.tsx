import { ConvexReactClient } from "convex/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { api } from "@/convex/_generated/api"
import { PARK_AFTER_MS, parkWhileHidden } from "../park-hidden-socket"

/**
 * Convex sessions: a hidden tab gives its socket back after five minutes. Run against the installed Convex client, so
 * an upgrade that drops the socket manager's stop() and tryRestart() fails here, not silently in production.
 */
class FakeSocket {
  static all: FakeSocket[] = []
  readyState = 0
  sent: string[] = []
  onopen: (() => void) | null = null
  onmessage: ((message: unknown) => void) | null = null
  onclose: ((event: unknown) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  constructor(readonly url: string) {
    FakeSocket.all.push(this)
    queueMicrotask(() => {
      if (this.readyState !== 0) return
      this.readyState = 1
      this.onopen?.()
    })
    // The server's pings, without which the client takes it for gone and reconnects.
    const ping = setInterval(() => (this.readyState === 1 ? this.onmessage?.({ data: JSON.stringify({ type: "Ping" }) }) : clearInterval(ping)), 15_000)
  }
  send(message: string) {
    this.sent.push(message)
  }
  close() {
    this.readyState = 3
    queueMicrotask(() => this.onclose?.({ code: 1000, reason: "" }))
  }
}
const open = () => FakeSocket.all.filter((socket) => socket.readyState === 1)

let visibility: DocumentVisibilityState
const show = async (state: DocumentVisibilityState) => {
  visibility = state
  document.dispatchEvent(new Event("visibilitychange"))
  await vi.advanceTimersByTimeAsync(0)
}
const client = () => new ConvexReactClient("https://example.convex.cloud", { webSocketConstructor: FakeSocket as never, unsavedChangesWarning: false })

beforeEach(() => {
  vi.useFakeTimers()
  FakeSocket.all = []
  visibility = "visible"
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility)
  vi.spyOn(console, "log").mockImplementation(() => undefined)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// COST BUDGET: a tab hidden for an hour holds a session for 5 minutes of it, and a tab that shows again has one socket.
it("closes a hidden tab's socket after five minutes and opens one again when the tab shows", async () => {
  const convex = client()
  parkWhileHidden(convex)
  const unsubscribe = convex.watchQuery(api.hubAssets.list, {}).onUpdate(() => undefined)
  await vi.advanceTimersByTimeAsync(0)
  expect(open()).toHaveLength(1)

  await show("hidden")
  await vi.advanceTimersByTimeAsync(PARK_AFTER_MS - 1_000)
  expect(open()).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(1_000)
  expect(open()).toHaveLength(0)
  // An hour hidden: no socket comes back.
  await vi.advanceTimersByTimeAsync(3_600_000)
  expect(open()).toHaveLength(0)
  expect(FakeSocket.all).toHaveLength(1)

  await show("visible")
  expect(open()).toHaveLength(1)
  // The new socket carries the page's subscription again.
  expect(open()[0]!.sent.join("")).toContain("hubAssets:list")
  unsubscribe()
  await convex.close()
})

it("keeps the socket of a tab that shows again within five minutes", async () => {
  const convex = client()
  parkWhileHidden(convex)
  convex.watchQuery(api.hubAssets.list, {}).onUpdate(() => undefined)
  await vi.advanceTimersByTimeAsync(0)
  await show("hidden")
  await vi.advanceTimersByTimeAsync(PARK_AFTER_MS - 1_000)
  await show("visible")
  await vi.advanceTimersByTimeAsync(3_600_000)
  expect(FakeSocket.all).toHaveLength(1)
  expect(open()).toHaveLength(1)
  await convex.close()
})

it("leaves a request in flight its socket, and never opens one for a client that has none", async () => {
  const unused = client()
  parkWhileHidden(unused)
  await show("hidden")
  await vi.advanceTimersByTimeAsync(PARK_AFTER_MS * 2)
  expect(FakeSocket.all).toHaveLength(0)
  await show("visible")
  expect(FakeSocket.all).toHaveLength(0)

  const busy = client()
  parkWhileHidden(busy)
  void busy.mutation(api.wallet.referrals.myCode, { wallet: "0x00000000000000000000000000000000000000a1" }).catch(() => undefined)
  await vi.advanceTimersByTimeAsync(0)
  await show("hidden")
  await vi.advanceTimersByTimeAsync(PARK_AFTER_MS * 2)
  expect(open()).toHaveLength(1)
  await busy.close()
})

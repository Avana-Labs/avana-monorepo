// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { signOutSiwe, setSiweSession } from "@/app/lib/siwe/auth-store"
import { pushWallet, rememberPushWallet } from "../browser-subscription"

const A = "0x00000000000000000000000000000000000000Aa"
const B = "0x00000000000000000000000000000000000000Bb"
const unsubscribe = vi.fn(async () => true)

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })))
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { getRegistration: async () => ({ pushManager: { getSubscription: async () => ({ unsubscribe }) } }) },
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  unsubscribe.mockClear()
  window.localStorage.clear()
})

// A browser is shared: the next person must never see the notifications of the wallet before.
describe("this browser's push subscription", () => {
  it("ends when the wallet signs out", async () => {
    rememberPushWallet(A)
    await expect(signOutSiwe()).resolves.toBe(true)
    expect(unsubscribe).toHaveBeenCalledTimes(1)
    expect(pushWallet()).toBeNull()
  })

  it("ends when another wallet signs in", async () => {
    rememberPushWallet(A)
    setSiweSession(B)
    await vi.waitFor(() => expect(unsubscribe).toHaveBeenCalledTimes(1))
    expect(pushWallet()).toBeNull()
  })

  it("stays when the same wallet signs in again, however its address is written", async () => {
    rememberPushWallet(A)
    setSiweSession(A.toLowerCase())
    await Promise.resolve()
    expect(unsubscribe).not.toHaveBeenCalled()
    expect(pushWallet()).toBe(A.toLowerCase())
  })
})

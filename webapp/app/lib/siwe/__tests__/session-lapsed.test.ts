// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  clearSiweToken,
  fetchSiweAccessToken,
  getSiweSession,
  parkSiweSession,
  setSiweSession,
  siweSessionLapsed,
  subscribeSiwe,
} from "@/app/lib/siwe/auth-store"

const WALLET = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8"
const expired = { ok: false, status: 401, json: async () => ({}) } as Response

afterEach(() => {
  clearSiweToken()
  vi.restoreAllMocks()
})

// Ask AI reads this mark: a sign-in the server ended asks for a new one instead of going on as the browser's guest.
describe("a sign-in that ends on the server", () => {
  it("is marked, and the mark tells its listeners", async () => {
    setSiweSession(WALLET)
    vi.spyOn(globalThis, "fetch").mockResolvedValue(expired)
    const heard = vi.fn()
    const stop = subscribeSiwe(heard)
    await expect(fetchSiweAccessToken(true)).resolves.toBeNull()
    stop()
    expect(getSiweSession()).toBeNull()
    expect(siweSessionLapsed()).toBe(true)
    expect(heard).toHaveBeenCalled()
  })

  it("is no longer marked once the person signs in again", async () => {
    setSiweSession(WALLET)
    vi.spyOn(globalThis, "fetch").mockResolvedValue(expired)
    await fetchSiweAccessToken(true)
    setSiweSession(WALLET)
    expect(siweSessionLapsed()).toBe(false)
  })

  it("is no longer marked after a sign-out or a disconnect: the browser's guest comes back", async () => {
    setSiweSession(WALLET)
    vi.spyOn(globalThis, "fetch").mockResolvedValue(expired)
    await fetchSiweAccessToken(true)
    const heard = vi.fn()
    const stop = subscribeSiwe(heard)
    clearSiweToken()
    expect(siweSessionLapsed()).toBe(false)
    expect(heard).toHaveBeenCalled()

    setSiweSession(WALLET)
    await fetchSiweAccessToken(true)
    expect(siweSessionLapsed()).toBe(true)
    parkSiweSession()
    expect(siweSessionLapsed()).toBe(false)
    stop()
  })

  it("is never marked without a sign-in, or for a passing network error", async () => {
    expect(siweSessionLapsed()).toBe(false)
    setSiweSession(WALLET)
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"))
    await fetchSiweAccessToken(true)
    expect(getSiweSession()).toEqual({ wallet: WALLET })
    expect(siweSessionLapsed()).toBe(false)
  })

  it("is marked on a reload after it expired between visits, and not after a sign-out", async () => {
    // A fresh page load is a fresh store; the browser's storage carries over.
    const reload = async () => {
      vi.resetModules()
      return import("@/app/lib/siwe/auth-store")
    }
    setSiweSession(WALLET)
    let store = await reload()
    store.hydrateSiweSession(null)
    expect(store.siweSessionLapsed()).toBe(true)
    store.setSiweSession(WALLET)
    expect(store.siweSessionLapsed()).toBe(false)
    store.clearSiweToken()
    store = await reload()
    store.hydrateSiweSession(null)
    expect(store.siweSessionLapsed()).toBe(false)
    store.setSiweSession(WALLET)
    store.parkSiweSession()
    store = await reload()
    store.hydrateSiweSession(null)
    expect(store.siweSessionLapsed()).toBe(false)
  })
})

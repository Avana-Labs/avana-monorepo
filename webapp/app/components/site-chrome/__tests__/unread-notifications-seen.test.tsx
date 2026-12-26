import { act, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const WALLET = "0x00000000000000000000000000000000000000aa"

async function freshStore() {
  vi.resetModules()
  return import("../unread-notifications")
}

afterEach(() => {
  window.localStorage.clear()
})

describe("notification dot", () => {
  it("counts the items until the panel is opened, then goes at once", async () => {
    const store = await freshStore()
    const { result } = renderHook(() => store.useUnreadNotifications())
    act(() => store.setUnreadNotifications(WALLET, ["rewards-ready", "health-low:a"]))
    expect(result.current).toBe(2)
    act(() => store.markNotificationsSeen())
    expect(result.current).toBe(0)
  })

  it("stays gone after a refresh and comes back only for a new item", async () => {
    const first = await freshStore()
    first.setUnreadNotifications(WALLET, ["rewards-ready"])
    first.markNotificationsSeen()

    const reloaded = await freshStore()
    const { result } = renderHook(() => reloaded.useUnreadNotifications())
    act(() => reloaded.setUnreadNotifications(WALLET, ["rewards-ready"]))
    expect(result.current).toBe(0)
    act(() => reloaded.setUnreadNotifications(WALLET, ["rewards-ready", "tx-failed:0x1"]))
    expect(result.current).toBe(1)
  })

  it("lights the dot again for an alert that left the list and came back", async () => {
    const store = await freshStore()
    const { result } = renderHook(() => store.useUnreadNotifications())
    act(() => store.setUnreadNotifications(WALLET, ["health-low:a"], true))
    act(() => store.markNotificationsSeen())
    expect(result.current).toBe(0)
    // A loading frame lists nothing and forgets nothing.
    act(() => store.setUnreadNotifications(WALLET, [], false))
    act(() => store.setUnreadNotifications(WALLET, ["health-low:a"], true))
    expect(result.current).toBe(0)
    // The position recovered, then fell again.
    act(() => store.setUnreadNotifications(WALLET, [], true))
    act(() => store.setUnreadNotifications(WALLET, ["health-low:a"], true))
    expect(result.current).toBe(1)
    // Forgotten on this device too, not only in this tab.
    const reloaded = await freshStore()
    const again = renderHook(() => reloaded.useUnreadNotifications())
    act(() => reloaded.setUnreadNotifications(WALLET, ["health-low:a"], true))
    expect(again.result.current).toBe(1)
  })

  it("keeps each wallet's read items apart", async () => {
    const store = await freshStore()
    store.setUnreadNotifications(WALLET, ["rewards-ready"])
    store.markNotificationsSeen()
    const { result } = renderHook(() => store.useUnreadNotifications())
    act(() => store.setUnreadNotifications("0x00000000000000000000000000000000000000bb", ["rewards-ready"]))
    expect(result.current).toBe(1)
    act(() => store.setUnreadNotifications(null, []))
    expect(result.current).toBe(0)
  })
})

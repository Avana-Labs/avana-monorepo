import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useStatusPageHealth } from "../status-page"

const MINUTE = 60_000
const feed = vi.fn(async () => new Response(JSON.stringify({ data: { attributes: { aggregate_state: "operational" } } })))

beforeEach(() => {
  vi.useFakeTimers()
  feed.mockClear()
  vi.stubGlobal("fetch", feed)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("the footer's status light", () => {
  it("asks once on load, then every five minutes, and not again on each return to the tab", async () => {
    const { result } = renderHook(() => useStatusPageHealth(true))
    await act(async () => vi.advanceTimersByTimeAsync(0))
    expect(result.current).toBe("operational")
    expect(feed).toHaveBeenCalledTimes(1)
    await act(async () => vi.advanceTimersByTimeAsync(4 * MINUTE))
    document.dispatchEvent(new Event("visibilitychange"))
    await act(async () => vi.advanceTimersByTimeAsync(0))
    expect(feed).toHaveBeenCalledTimes(1)
    await act(async () => vi.advanceTimersByTimeAsync(MINUTE))
    expect(feed).toHaveBeenCalledTimes(2)
  })
})

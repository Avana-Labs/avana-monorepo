
import { cleanup } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { currentAskAIQuota } from "../components/ask-ai-quota-card"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))

afterEach(cleanup)

// SQ24: the Ask AI sidebar's footer card (messages left, reset time, Need Help?) was cut off at the sidebar's edge.
describe("Ask AI sidebar footer card", () => {

  it("reads a count from before the last reset as a full day, reset next ahead ('1 left · 7:00 PM' at 8:33 PM)", () => {
    const now = Date.UTC(2026, 11, 23, 1, 33)
    const passed = Date.UTC(2026, 11, 23, 0, 0)
    expect(currentAskAIQuota({ used: 49, limit: 50, resetsAt: passed }, now)).toEqual({
      used: 0,
      limit: 50,
      resetsAt: Date.UTC(2026, 11, 24, 0, 0),
    })
    // Days old: still the next reset ahead, never one behind.
    expect(currentAskAIQuota({ used: 3, limit: 50, resetsAt: passed - 3 * 86_400_000 }, now).resetsAt).toBe(Date.UTC(2026, 11, 24, 0, 0))
    const ahead = { used: 3, limit: 50, resetsAt: now + 1_000 }
    expect(currentAskAIQuota(ahead, now)).toBe(ahead)
  })
})

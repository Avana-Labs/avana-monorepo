import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { QuotaBanner } from "@/components/elements/quota-banner"
import { AskAIQuotaCard, currentAskAIQuota } from "../components/ask-ai-quota-card"

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))

afterEach(cleanup)

// SQ24: the Ask AI sidebar's footer card (messages left, reset time, Need Help?) was cut off at the sidebar's edge.
describe("Ask AI sidebar footer card", () => {
  it("keeps its full height below the thread list and clears the phone's bottom inset", () => {
    // The card itself lives in ask-ai-quota-card.tsx (the loading view draws it too); the list keeps the inset.
    const card = readFileSync(resolve(__dirname, "../components/ask-ai-quota-card.tsx"), "utf8")
    expect(card).toMatch(/className="mt-3 max-w-none shrink-0"/)
    const source = readFileSync(resolve(__dirname, "../components/ask-ai-thread-list.tsx"), "utf8")
    expect(source).toContain("<AskAIQuotaCard")
    expect(source).toContain("max-lg:pb-[max(0.75rem,env(safe-area-inset-bottom))]")
  })

  it("wraps its reset time and button inside the card", () => {
    const { container } = render(
      <QuotaBanner used={3} limit={20} unit="messages" resetsIn="10:30 AM GMT+1" upgradeLabel="Need Help?" />,
    )
    const button = container.querySelector("button")!
    expect(button.parentElement?.className).toContain("flex-wrap")
  })

  it("says 1 message left, never 1 messages left (22 Dec QA)", () => {
    const { container } = render(<AskAIQuotaCard quota={{ used: 49, limit: 50, resetsAt: Date.now() + 3_600_000 }} />)
    expect(container.textContent).toContain("1 message left")
    cleanup()
    const many = render(<AskAIQuotaCard quota={{ used: 47, limit: 50, resetsAt: Date.now() + 3_600_000 }} />)
    expect(many.container.textContent).toContain("3 messages left")
  })

  it("reads a count from before the last reset as a full day, reset next ahead (23 Dec: '1 left · 7:00 PM' at 8:33 PM)", () => {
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

import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { QuotaBanner } from "@/components/elements/quota-banner"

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
})

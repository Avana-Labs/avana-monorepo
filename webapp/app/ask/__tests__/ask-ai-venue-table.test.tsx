import { cleanup, render, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { AskAIMarkdown } from "../components/ask-ai-markdown"

afterEach(cleanup)

const VENUES = [
  "| USDC / USDT venue | Max LTV | Liquidation at | Available | Total Pledged |",
  "|---|---|---|---:|---:|",
  "| Uniswap v3 Stable | 82% | 90.5% | $15.50M | $63.77M |",
  "| Curve Stable | 82% | 90.5% | $8.00M | $30.32M |",
].join("\n")

describe("a written table's heading", () => {
  it("draws the pair it names with both tokens' icons in front", () => {
    const { container } = render(<AskAIMarkdown text={VENUES} />)
    const heading = container.querySelector("thead th") as HTMLElement
    expect(heading.textContent).toBe("USDC / USDT venue")
    const token = within(heading).getByTestId("ask-ai-token")
    expect(token.textContent).toBe("USDC / USDT")
    // Two icons, the second tucked under the first.
    expect(token.querySelectorAll("[aria-hidden] > *")).toHaveLength(2)
    // Every figure column stays, one figure a cell.
    expect(Array.from(container.querySelectorAll("thead th")).map((cell) => cell.textContent)).toEqual([
      "USDC / USDT venue",
      "Max LTV",
      "Liquidation at",
      "Available",
      "Total Pledged",
    ])
  })

  it("draws a words-only heading as before", () => {
    const { container } = render(<AskAIMarkdown text={"| Venue | Max LTV |\n|---|---|\n| Curve Stable | 82% |"} />)
    const heading = container.querySelector("thead th") as HTMLElement
    expect(heading.textContent).toBe("Venue")
    expect(within(heading).queryByTestId("ask-ai-token")).toBeNull()
  })
})

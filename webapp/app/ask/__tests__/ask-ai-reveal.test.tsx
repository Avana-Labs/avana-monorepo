import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { AskAIMarkdown, withoutEmptyCents } from "../components/ask-ai-markdown"

describe("the reply's words", () => {
  afterEach(cleanup)

  it("drop a large dollar amount's empty .00, and keep real cents, small amounts, token amounts and code", () => {
    expect(withoutEmptyCents("GHO holds $20,275,371.00, of which $1,204.50 is yours.")).toBe(
      "GHO holds $20,275,371, of which $1,204.50 is yours.",
    )
    for (const kept of ["$500.00", "10,000.00 USDC", "$1,000.005", "```\n$2,000.00\n```"]) expect(withoutEmptyCents(kept)).toBe(kept)
    const table = "| Asset | Deposits |\n| --- | --- |\n| GHO | $20,275,371.00 |"
    const { container } = render(<AskAIMarkdown text={table} />)
    expect(container).toHaveTextContent("$20,275,371")
    expect(container).not.toHaveTextContent(".00")
  })
})

import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AskAIMarkdown } from "../components/ask-ai-markdown"
import { AskAIAnswerContext, blockLines, citationNumber, withCitationLinks } from "../components/ask-ai-answer-blocks"

afterEach(cleanup)

const SOURCES = [
  { domain: "docs.avana.cc", title: "Health factor", locator: "Liquidation", url: "https://docs.avana.cc/health", n: 1 },
  { domain: "docs.avana.cc", title: "Fees", locator: "", n: 2 },
]

describe("inline citations", () => {
  it("turn [1] and [1, 2] into citation links, and leave links, code and other brackets alone", () => {
    expect(withCitationLinks("Fees are low [1]. Both agree [1, 2].")).toBe("Fees are low [1](#cite-1). Both agree [1](#cite-1)[2](#cite-2).")
    expect(withCitationLinks("[the docs](https://docs.avana.cc) and [x]")).toBe("[the docs](https://docs.avana.cc) and [x]")
    expect(withCitationLinks("```\narr[1]\n```")).toBe("```\narr[1]\n```")
    expect(citationNumber("#cite-12")).toBe(12)
    expect(citationNumber("https://docs.avana.cc")).toBeNull()
  })

  it("draw a numbered chip that opens its exact source", () => {
    render(
      <AskAIAnswerContext.Provider value={{ sources: SOURCES }}>
        <AskAIMarkdown text="Below 1.0 a position can be liquidated [1]." />
      </AskAIAnswerContext.Provider>,
    )
    const chip = screen.getByRole("button", { name: "Source 1" })
    expect(chip).toHaveTextContent("1")
    expect(screen.queryByTestId("ask-ai-citation-source")).toBeNull()
    fireEvent.click(chip)
    const source = screen.getByTestId("ask-ai-citation-source")
    expect(source).toHaveTextContent("Health factor")
    expect(source).toHaveTextContent("Liquidation")
    expect(screen.getByRole("link", { name: /Open source/ })).toHaveAttribute("href", "https://docs.avana.cc/health")
    expect(document.body).not.toHaveTextContent("[1]")
  })

  it("show the bare number while the answer's sources are not saved yet", () => {
    render(<AskAIMarkdown text="Fees are low [2]." />)
    expect(screen.getByTestId("ask-ai-citation")).toHaveTextContent("2")
    expect(screen.queryByRole("button", { name: "Source 2" })).toBeNull()
  })
})

describe("answer blocks", () => {
  it("read one item a line, without list marks", () => {
    expect(blockLines("- GHO Borrow\n\n2. **USDC** Earn\n  ")).toEqual(["GHO Borrow", "**USDC** Earn"])
  })

  it("draw a picker whose option sends what it says, on the latest answer only", () => {
    const onPick = vi.fn()
    const text = "Which one did you mean?\n\n```options\nBorrow GHO\n**Earn** USDC\n```"
    const { unmount } = render(
      <AskAIAnswerContext.Provider value={{ sources: [], onPick }}>
        <AskAIMarkdown text={text} />
      </AskAIAnswerContext.Provider>,
    )
    const picker = screen.getByTestId("ask-ai-options")
    expect(picker).not.toHaveTextContent("```")
    fireEvent.click(screen.getByRole("button", { name: /Earn USDC/ }))
    expect(onPick).toHaveBeenCalledWith("Earn USDC")
    unmount()
    render(<AskAIMarkdown text={text} />)
    expect(screen.getByRole("button", { name: /Borrow GHO/ })).toBeDisabled()
  })

  it("draw numbered steps and a warning callout", () => {
    render(<AskAIMarkdown text={"```steps\nOpen Borrow\nPick **GHO**\nPress Borrow\n```\n\n```warning\nBelow 1.0 you can be liquidated.\n```"} />)
    const steps = screen.getByTestId("ask-ai-steps")
    expect(steps.querySelectorAll("li")).toHaveLength(3)
    expect(steps).toHaveTextContent("1Open Borrow2Pick GHO3Press Borrow")
    expect(steps.querySelector("strong")).toHaveTextContent("GHO")
    expect(screen.getByRole("note", { name: "Warning" })).toHaveTextContent("Below 1.0 you can be liquidated.")
  })

  it("keep any other fenced block as code", () => {
    const { container } = render(<AskAIMarkdown text={"```ts\nconst a = 1\n```"} />)
    expect(container.querySelector("pre code")).toHaveTextContent("const a = 1")
  })
})

import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AskAIMarkdown } from "../components/ask-ai-markdown"
import { AskAIAnswerContext, blockLines, citationNumbers, citationSiteName, withCitationLinks } from "../components/ask-ai-answer-blocks"

afterEach(cleanup)

const SOURCES = [
  { domain: "docs.avana.cc", title: "Health factor", locator: "Liquidation", url: "https://docs.avana.cc/health", n: 1 },
  { domain: "docs.avana.cc", title: "Fees", locator: "", n: 2 },
]

describe("table cells", () => {
  it("keep a first mark that reads like a list or a heading", () => {
    render(<AskAIMarkdown text={"| Step | What it does, in words long enough to read as text rather than a figure |\n|---|---|\n| 1. Deposit | - 5% goes to the pool, # 2 of the steps |\n| 2) Borrow | > 1% goes to the pool when you borrow against it |"} />)
    expect(screen.getByText("1. Deposit")).toBeInTheDocument()
    expect(screen.getByText("2) Borrow")).toBeInTheDocument()
    expect(screen.getByText("- 5% goes to the pool, # 2 of the steps")).toBeInTheDocument()
    expect(screen.getByText("> 1% goes to the pool when you borrow against it")).toBeInTheDocument()
  })
})

describe("inline citations", () => {
  it("name a site by its address, and Avana's own reads by the app's name", () => {
    expect(citationSiteName("www.coinbureau.com")).toBe("coinbureau.com")
    expect(["avana", "avana.cc", "app.avana.cc", "www.avana.cc"].map(citationSiteName)).toEqual(["Avana", "Avana", "Avana", "Avana"])
  })

  it("turn [1], [1, 2] and [1][2] into one citation link each, and leave links, code and other brackets alone", () => {
    expect(withCitationLinks("Fees are low [1]. Both agree [1, 2].")).toBe("Fees are low [1](#cite-1). Both agree [1, 2](#cite-1-2).")
    expect(withCitationLinks("Side by side [1][2].")).toBe("Side by side [1, 2](#cite-1-2).")
    expect(withCitationLinks("[the docs](https://docs.avana.cc) and [x]")).toBe("[the docs](https://docs.avana.cc) and [x]")
    expect(withCitationLinks("```\narr[1]\n```")).toBe("```\narr[1]\n```")
    expect(citationNumbers("#cite-12")).toEqual([12])
    expect(citationNumbers("#cite-1-2")).toEqual([1, 2])
    expect(citationNumbers("https://docs.avana.cc")).toBeNull()
  })

  it("draw a pill naming the source's site that opens its exact source", () => {
    render(
      <AskAIAnswerContext.Provider value={{ sources: SOURCES }}>
        <AskAIMarkdown text="Below 1.0 a position can be liquidated [1]." />
      </AskAIAnswerContext.Provider>,
    )
    const chip = screen.getByRole("button", { name: "Source 1" })
    expect(chip).toHaveTextContent("docs.avana.cc")
    expect(chip).not.toHaveTextContent("+")
    expect(screen.queryByTestId("ask-ai-citation-source")).toBeNull()
    fireEvent.click(chip)
    const source = screen.getByTestId("ask-ai-citation-source")
    expect(source).toHaveTextContent("Health factor")
    expect(source).toHaveTextContent("Liquidation")
    expect(screen.getByRole("link", { name: /Open source/ })).toHaveAttribute("href", "https://docs.avana.cc/health")
    expect(document.body).not.toHaveTextContent("[1]")
  })

  it("name the first site and count the others when a sentence rests on several", () => {
    render(
      <AskAIAnswerContext.Provider value={{ sources: SOURCES }}>
        <AskAIMarkdown text="Both agree [1, 2]." />
      </AskAIAnswerContext.Provider>,
    )
    const chip = screen.getByRole("button", { name: "Source 1, 2" })
    expect(chip).toHaveTextContent("docs.avana.cc+1")
    fireEvent.click(chip)
    expect(screen.getByTestId("ask-ai-citation-source")).toHaveTextContent("Health factor")
    expect(screen.getByTestId("ask-ai-citation-source")).toHaveTextContent("Fees")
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

  it("draw steps as the answer's own numbered list, one line each, and a warning callout", () => {
    render(<AskAIMarkdown text={"```steps\n**Open Borrow** and pick a pool.\nPick **GHO**\nPress Borrow\n```\n\n```warning\nBelow 1.0 you can be liquidated.\n```"} />)
    const steps = screen.getByTestId("ask-ai-steps")
    // The list numbers the steps itself: no drawn dots, no card around them, no other type.
    expect(steps.tagName).toBe("OL")
    expect(steps.className).not.toMatch(/border|rounded|list-none/)
    expect(steps.querySelector(".bg-brand-soft, .font-medium, .text-muted-foreground")).toBeNull()
    expect(screen.getAllByTestId("ask-ai-step").map((item) => item.textContent)).toEqual(["Open Borrow and pick a pool.", "Pick GHO", "Press Borrow"])
    expect(screen.getAllByTestId("ask-ai-step")[0]!.querySelector("strong")).toHaveTextContent("Open Borrow")
    expect(screen.getByRole("note", { name: "Warning" })).toHaveTextContent("Below 1.0 you can be liquidated.")
  })

  it("put each token's icon just before its name in a step, and never on a plain word, a link or code", () => {
    render(<AskAIMarkdown text={"```steps\nOpen Earn and pick **USDC**.\nSwap wstETH for GHO in `USDT` mode\nRead [DAI](https://example.com) notes\n```"} />)
    const tokens = screen.getAllByTestId("ask-ai-token")
    expect(tokens.map((token) => token.textContent)).toEqual(["USDC", "wstETH", "GHO"])
    expect(screen.getAllByTestId("ask-ai-step")[0]).toHaveTextContent("Open Earn and pick USDC.")
  })

  it("put a token's icon in front of it anywhere in an answer, and both icons in front of a pool's pair", () => {
    const { container } = render(<AskAIMarkdown text={"## How GHO is doing\n\nGHO earns 4% and the USDC / USDT pool pays more; WETH/USDC too.\n\n- Borrow GHO"} />)
    const tokens = screen.getAllByTestId("ask-ai-token")
    expect(tokens.map((token) => token.textContent)).toEqual(["GHO", "GHO", "USDC / USDT", "WETH/USDC", "GHO"])
    const icons = (token: HTMLElement) => token.querySelector("[aria-hidden]")!.children.length
    expect(tokens.map(icons)).toEqual([1, 1, 2, 2, 1])
    expect(container.querySelector("h2 [data-testid=ask-ai-token]")).toHaveTextContent("GHO")
    expect(container.querySelector("p")).toHaveTextContent("GHO earns 4% and the USDC / USDT pool pays more; WETH/USDC too.")
  })

  it("put token icons in a table's cells", () => {
    render(<AskAIMarkdown text={"| Pool | Note |\n| --- | --- |\n| USDC / USDT | Pays in GHO |"} />)
    expect(screen.getAllByTestId("ask-ai-token").map((token) => token.textContent)).toEqual(["USDC / USDT", "GHO"])
  })

  it("keep any other fenced block as code", () => {
    const { container } = render(<AskAIMarkdown text={"```ts\nconst a = 1\n```"} />)
    expect(container.querySelector("pre code")).toHaveTextContent("const a = 1")
  })
})

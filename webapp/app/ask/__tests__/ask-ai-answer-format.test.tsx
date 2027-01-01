import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AskAIMarkdown, withoutHeadingNumber } from "../components/ask-ai-markdown"
import { codeLanguageName, codeTokens } from "../components/ask-ai-code-block"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

// Answers wrote their headings numbered ("4. Main risks").
describe("an answer's headings", () => {
  it("read without the number in front", () => {
    expect(withoutHeadingNumber("4. Main risks")).toBe("Main risks")
    expect(withoutHeadingNumber("12) Fees")).toBe("Fees")
    expect(withoutHeadingNumber("2024 in review")).toBe("2024 in review")
    expect(withoutHeadingNumber("3.")).toBe("3.")
  })

  it("are drawn without it, while written and once saved, bold ones too", () => {
    for (const fade of [false, true]) {
      render(<AskAIMarkdown text={"## 4. Main risks\n\nText.\n\n### **2) Fees**\n\nMore."} fade={fade} />)
      expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(/^Main risks$/)
      expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(/^Fees$/)
      cleanup()
    }
  })

  it("keep a numbered list a numbered list", () => {
    render(<AskAIMarkdown text={"1. Deposit\n2. Borrow"} />)
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Deposit", "Borrow"])
  })
})

describe("code an answer writes", () => {
  it("sits under a header naming its language, with a Copy button that copies it", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } })
    render(<AskAIMarkdown text={"```js\nfunction health(c, d) {\n  return c / d // ratio\n}\n```"} />)
    const block = screen.getByTestId("ask-ai-code")
    expect(block).toHaveTextContent("JavaScript")
    const copy = screen.getByRole("button", { name: "Copy" })
    await act(async () => {
      fireEvent.click(copy)
    })
    expect(writeText).toHaveBeenCalledWith("function health(c, d) {\n  return c / d // ratio\n}")
    expect(screen.getByRole("status")).toHaveTextContent("Copied")
  })

  it("wraps its lines and is coloured by kind", () => {
    const { container } = render(<AskAIMarkdown text={'```ts\nconst rate = max("a", 2) // top\n```'} />)
    expect(container.querySelector("pre")).toHaveClass("whitespace-pre-wrap")
    expect(container.querySelector("pre code")).toHaveTextContent('const rate = max("a", 2) // top')
  })

  it("is split into comments, strings, numbers, keywords and called names", () => {
    const kinds = (code: string, language?: string) => codeTokens(code, language).filter((token) => token.kind !== "plain").map((token) => `${token.kind}:${token.text}`)
    expect(kinds('const a = f("x", 2) // note', "js")).toEqual(["keyword:const", "function:f", 'string:"x"', "number:2", "comment:// note"])
    expect(kinds("def hf(c): return None # done", "python")).toEqual(["keyword:def", "function:hf", "keyword:return", "literal:None", "comment:# done"])
    // A word that is a keyword elsewhere stays plain in a language that lacks it.
    expect(kinds("let view = limit", "js")).toEqual(["keyword:let"])
    expect(codeTokens("plain words", "text")).toEqual([{ kind: "plain", text: "plain words" }])
    // A block with no language is read as plain text.
    expect(codeTokens("a // b", undefined)).toEqual([{ kind: "plain", text: "a // b" }])
    expect(codeTokens("a // b", "go").map((token) => token.kind)).toEqual(["plain", "comment"])
  })

  it("names its language as people write it", () => {
    expect(codeLanguageName("ts")).toBe("TypeScript")
    expect(codeLanguageName("solidity")).toBe("Solidity")
    expect(codeLanguageName("text")).toBe("")
    expect(codeLanguageName("elixir")).toBe("elixir")
  })
})

describe("a table an answer writes", () => {
  it("sets its figures at the end of their cells, its words at the start", () => {
    render(
      <AskAIMarkdown
        text={"| Protocol | Rates | Collateral |\n| --- | --- | --- |\n| Aave | Variable, by utilization | Assets its governance lists |\n| Morpho | Set per market | One asset per market |"}
      />,
    )
    const table = screen.getByTestId("ask-ai-text-table")
    expect(table).toHaveClass("overflow-x-auto")
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Protocol", "Rates", "Collateral"])
    expect(screen.getAllByRole("cell")[1]).not.toHaveClass("text-end")
  })

  it("draws a cell's citation as a pill, and a cited figure is still a figure", () => {
    render(<AskAIMarkdown text={"| Product | Main risk |\n| --- | --- |\n| Earn | Rates can change over time [1] |\n| Borrow | Liquidation below 1.0 [1, 2] |"} />)
    expect(screen.getAllByTestId("ask-ai-citation").map((pill) => pill.textContent)).toEqual(["1", "1, 2"])
    expect(screen.getByTestId("ask-ai-text-table")).not.toHaveTextContent("[1]")
    cleanup()
    render(<AskAIMarkdown text={"| Market | APY |\n| --- | --- |\n| GHO | 4.06% [1] |\n| USDC | 3.63% |"} />)
    expect(screen.getByTestId("ask-ai-fit-table")).toBeInTheDocument()
    expect(screen.getByTestId("ask-ai-citation")).toHaveTextContent("1")
  })

  it("end-aligns a column of figures beside words", () => {
    render(<AskAIMarkdown text={"| Protocol | Model | APY |\n| --- | --- | --- |\n| Aave | Pooled, with governance listing | 4.06% |\n| Morpho | Isolated markets | 3.63% |"} />)
    const cells = screen.getAllByRole("cell")
    expect(cells[2]).toHaveClass("text-end")
    expect(cells[2]).toHaveTextContent("4.06%")
    expect(screen.getAllByRole("columnheader")[2]).toHaveClass("!text-end")
  })
})

import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { AskAIMarkdown } from "../components/ask-ai-markdown"
import { askAITextLang } from "../components/ask-ai-text-lang"

afterEach(cleanup)

describe("Japanese words in Ask AI", () => {
  it("are told by their kana, never Chinese or Latin text", () => {
    expect(askAITextLang("USDCの利回りはいくらですか？")).toBe("ja")
    expect(askAITextLang("カタカナだけ")).toBe("ja")
    expect(askAITextLang("USDC 的收益率是多少？")).toBeUndefined()
    expect(askAITextLang("What is the USDC APY?")).toBeUndefined()
    expect(askAITextLang("")).toBeUndefined()
  })

  it("mark an answer lang=ja, so kanji and kana take one font", () => {
    const { container, rerender } = render(<AskAIMarkdown text="借入金利は年4.2%です。" />)
    expect(container.querySelector(".aui-md")).toHaveAttribute("lang", "ja")
    rerender(<AskAIMarkdown text="The borrow rate is 4.2%." />)
    expect(container.querySelector(".aui-md")).not.toHaveAttribute("lang")
  })

  it("get one Japanese family after Diatype, which stays first for Latin letters", () => {
    const css = readFileSync(resolve(__dirname, "../../globals.css"), "utf8")
    const rule = css.match(/\[lang\|="ja"\] \{([^}]*)\}/)?.[1] ?? ""
    expect(rule).toMatch(/--font-body: var\(--font-diatype-variable\), "Hiragino Sans"/)
    expect(rule).toMatch(/"Yu Gothic UI"/)
    expect(rule).toMatch(/font-family: var\(--font-body\), sans-serif;/)
  })
})

import { act, cleanup, render, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AskAIMarkdown, bulletsAsList, withoutEmptyCents } from "../components/ask-ai-markdown"
import { settleMarkdown, useRevealedText } from "../components/ask-ai-reveal"

const ANSWER = "Your net value is $223,852.57. You supply 688.11 GHO and hold one pledged LP, DAI/USDT, worth $1,500."

describe("a reply being played out", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] }))
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })
  const frames = (n: number) => act(() => void vi.advanceTimersByTime(n * 16))

  it("shows a reply that was already written whole, at once", () => {
    const { result } = renderHook(() => useRevealedText(ANSWER, false))
    expect(result.current).toEqual([ANSWER, false])
  })

  it("grows on every frame by a few characters, always ending on a whole word, and ends with the full reply", () => {
    const { result } = renderHook(() => useRevealedText(ANSWER, true))
    expect(result.current).toEqual(["", true])
    const steps: string[] = []
    for (let frame = 0; frame < 120 && result.current[1]; frame += 1) {
      frames(1)
      steps.push(result.current[0])
    }
    expect(result.current).toEqual([ANSWER, false])
    const growth = steps.map((step, index) => step.length - (steps[index - 1]?.length ?? 0))
    // Never a block: no frame adds more than two words' worth, and none takes text back.
    expect(Math.max(...growth)).toBeLessThanOrEqual(24)
    expect(Math.min(...growth)).toBeGreaterThanOrEqual(0)
    for (const step of steps.slice(0, -1)) expect(step === "" || /\s$/.test(step)).toBe(true)
    // Under a second and a half for a two-sentence reply that arrived whole.
    expect(steps.length).toBeLessThan(90)
  })

  it("keeps playing through text that arrives later, and to the end once the reply is finished", () => {
    const { result, rerender } = renderHook(({ text, streaming }) => useRevealedText(text, streaming), {
      initialProps: { text: ANSWER.slice(0, 30), streaming: true },
    })
    frames(40)
    expect(result.current).toEqual([ANSWER.slice(0, 30), false])
    rerender({ text: ANSWER, streaming: false })
    expect(result.current[1]).toBe(true)
    expect(result.current[0].length).toBeLessThan(ANSWER.length)
    frames(120)
    expect(result.current).toEqual([ANSWER, false])
  })

  it("plays the rest of a finished reply out in about 0.3 s, however long, still word by word", () => {
    const long = ANSWER.repeat(20)
    const { result, rerender } = renderHook(({ streaming }) => useRevealedText(long, streaming), { initialProps: { streaming: true } })
    frames(10)
    const before = result.current[0].length
    expect(before).toBeLessThan(long.length / 2)
    rerender({ streaming: false })
    frames(9)
    // Half the time, about half of what was left.
    expect(result.current[0].length).toBeGreaterThan(before + (long.length - before) * 0.3)
    expect(result.current[0].length).toBeLessThan(before + (long.length - before) * 0.75)
    expect(result.current[0]).toMatch(/\s$/)
    frames(12)
    expect(result.current).toEqual([long, false])
  })

  it("shows what there is at once when motion is reduced", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }))
    const { result } = renderHook(() => useRevealedText(ANSWER, true))
    frames(1)
    expect(result.current).toEqual([ANSWER, false])
    vi.unstubAllGlobals()
  })
})

describe("a reply cut mid-sentence", () => {
  it.each([
    ["Your **net value", "Your **net value**"],
    ["Your **net value ", "Your **net value**"],
    ["Your **", "Your "],
    ["Call `read_portfolio", "Call `read_portfolio`"],
    ["See [the Aave docs](https://aave.com/do", "See the Aave docs"],
    ["See [the Aave", "See the Aave"],
    ["Steps:\n\n```ts\nconst a = 1", "Steps:\n\n```ts\nconst a = 1\n```"],
    ["Your loop is open.\n- ", "Your loop is open.\n"],
    ["Two things:\n\n1. Pledge\n2. ", "Two things:\n\n1. Pledge\n"],
    ["Summary\n\n## ", "Summary\n\n"],
    ["Rates:\n\n| Asset | APY |", "Rates:\n\n"],
    ["Rates:\n\n| Asset | APY |\n| --- | --- |\n| GHO | 4.", "Rates:\n\n| Asset | APY |\n| --- | --- |\n"],
  ])("%j shows as %j", (written, shown) => {
    expect(settleMarkdown(written)).toBe(shown)
  })

  it("leaves finished text as it is", () => {
    for (const text of [ANSWER, "A **bold** word and `code`.", "- one\n- two", "| a | b |\n| - | - |\n| 1 | 2 |\n"])
      expect(settleMarkdown(text)).toBe(text)
  })
})

describe("the reply's words", () => {
  afterEach(cleanup)

  it("fade in one by one while it is written, keep the words already shown, and stay plain in a finished reply", () => {
    const { container, rerender } = render(<AskAIMarkdown text="Your **net value** is" fade />)
    const words = () => [...container.querySelectorAll("span.ask-word-in")]
    expect(words().map((word) => word.textContent)).toEqual(["Your", "net", "value", "is"])
    expect(container.querySelector("strong")?.textContent).toBe("net value")
    const first = words()[0]
    rerender(<AskAIMarkdown text="Your **net value** is $223,852.57 in `code here`" fade />)
    expect(words()[0]).toBe(first)
    expect(words().map((word) => word.textContent)).toEqual(["Your", "net", "value", "is", "$223,852.57", "in"])
    expect(container.querySelector("code")?.textContent).toBe("code here")
    cleanup()
    expect(render(<AskAIMarkdown text={ANSWER} />).container.querySelector("span.ask-word-in")).toBeNull()
  })

  it("shows lines written with • as a list, not one run-on paragraph", () => {
    const text = "Borrow:\n• Meteora DAMM V2: 2.32% APY.\n• Uniswap v2: 3.55% APY.\n\n```\n• kept\n```"
    expect(bulletsAsList(text)).toBe("Borrow:\n- Meteora DAMM V2: 2.32% APY.\n- Uniswap v2: 3.55% APY.\n\n```\n• kept\n```")
    const { container } = render(<AskAIMarkdown text={text} />)
    expect([...container.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "Meteora DAMM V2: 2.32% APY.",
      "Uniswap v2: 3.55% APY.",
    ])
  })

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

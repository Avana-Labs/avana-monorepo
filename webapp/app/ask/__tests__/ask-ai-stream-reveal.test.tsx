import { act, cleanup, render, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useRevealedText } from "../components/ask-ai-reveal"
import { AskAIMarkdown, markdownBlocks } from "../components/ask-ai-markdown"
import { AskAIEnter } from "../components/ask-ai-enter"

let frames: FrameRequestCallback[] = []
let clock = 0
let lessMotion = false

/** Runs the screen's frames by hand, `count` of them at 60 a second. */
function runFrames(count: number) {
  for (let index = 0; index < count; index++) {
    clock += 1_000 / 60
    const due = frames
    frames = []
    act(() => due.forEach((frame) => frame(clock)))
  }
}

beforeEach(() => {
  frames = []
  clock = 0
  lessMotion = false
  vi.spyOn(performance, "now").mockImplementation(() => clock)
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame))
  vi.stubGlobal("cancelAnimationFrame", () => {})
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: lessMotion && query.includes("reduce"), addEventListener() {}, removeEventListener() {} }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const REPLY = "Your Avana portfolio holds three positions, worth $4,210 in all, and your health factor is 2.41."

describe("a reply's words on screen", () => {
  it("show whole at once in a reply already written: history and a reload never animate", () => {
    const { result } = renderHook(() => useRevealedText(REPLY, false))
    expect(result.current).toEqual([REPLY, false])
  })

  it("show at once, as they arrive, for a reader who asked for less motion", () => {
    lessMotion = true
    const { result } = renderHook(() => useRevealedText(REPLY, true))
    expect(result.current).toEqual([REPLY, false])
  })

  it("play out word by word while the reply is written, and reach the last word after it ends", () => {
    const { result, rerender } = renderHook(({ text, streaming }) => useRevealedText(text, streaming), {
      initialProps: { text: REPLY.slice(0, 40), streaming: true },
    })
    expect(result.current[0]).toBe("")
    runFrames(12)
    const early = result.current[0]
    expect(early.length).toBeGreaterThan(0)
    expect(REPLY.startsWith(early)).toBe(true)
    expect(early.endsWith(" ") || early === REPLY.slice(0, 40)).toBe(true)
    rerender({ text: REPLY, streaming: false })
    runFrames(60 * 4)
    expect(result.current).toEqual([REPLY, false])
  })

  it("show whole, as they arrive, on a page that draws no frames: never cut mid-sentence until a reload", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] })
    try {
      const { result, rerender } = renderHook(({ text, streaming }) => useRevealedText(text, streaming), {
        initialProps: { text: REPLY.slice(0, 40), streaming: true },
      })
      runFrames(3)
      const cut = result.current[0]
      expect(cut.length).toBeLessThan(40)
      // The frames stop (a covered window, a panel out of view) while the rest of the reply arrives.
      rerender({ text: REPLY, streaming: false })
      clock += 600
      act(() => void vi.advanceTimersByTime(600))
      expect(result.current).toEqual([REPLY, false])
    } finally {
      vi.useRealTimers()
    }
  })

  it("show words a finished reply gains later at once, never writing it again", () => {
    const table = "| Venue | Rate |\n|---|---:|\n| Curve | 5% |"
    const grown = "| Venue | Rate | Available |\n|---|---:|---:|\n| Curve | 5% | $344.14K |"
    const { result, rerender } = renderHook(({ text }) => useRevealedText(text, false), { initialProps: { text: table } })
    expect(result.current).toEqual([table, false])
    rerender({ text: grown })
    expect(result.current).toEqual([grown, false])
  })
})

describe("a reply's markdown while it is written", () => {
  it("cuts at blank lines, keeping a list's items, indented lines and code together", () => {
    const text = "Intro line\nstill intro\n\n- one\n\n- two\n  more of two\n\nAfter the list\n\n```\ncode\n\nmore code\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |"
    expect(markdownBlocks(text)).toEqual([
      "Intro line\nstill intro",
      "- one\n\n- two\n  more of two",
      "After the list",
      "```\ncode\n\nmore code\n```",
      "| A | B |\n| --- | --- |\n| 1 | 2 |",
    ])
    expect(markdownBlocks("\n\n")).toEqual([])
  })

  it("keeps the words and links already drawn as the next words arrive: nothing flickers", () => {
    const first = "Rates on [Aave](https://aave.com/docs) are steady.\n\nThe next"
    const { container, rerender } = render(<AskAIMarkdown text={first} fade />)
    const link = container.querySelector("a")
    const firstWord = container.querySelector(".ask-word-in")
    expect(link).not.toBeNull()
    rerender(<AskAIMarkdown text={`${first} paragraph grows word by word.`} fade />)
    expect(container.querySelector("a")).toBe(link)
    expect(container.querySelector(".ask-word-in")).toBe(firstWord)
    expect(container).toHaveTextContent("The next paragraph grows word by word.")
  })

  it("draws a written reply the same, with no fading words", () => {
    const { container } = render(<AskAIMarkdown text={"One\n\n- a\n- b"} />)
    expect(container.querySelector(".ask-word-in")).toBeNull()
    expect(container.querySelectorAll("li")).toHaveLength(2)
  })
})

describe("a card arriving in a reply", () => {
  it("arrives gently only in a reply being written", () => {
    const live = render(
      <AskAIEnter live order={2}>
        <p>card</p>
      </AskAIEnter>,
    )
    const box = live.getByTestId("ask-ai-enter")
    expect(box.style.getPropertyValue("--ask-enter-delay")).toBe("180ms")
    live.unmount()
    const written = render(
      <AskAIEnter live={false}>
        <p>card</p>
      </AskAIEnter>,
    )
    expect(written.queryByTestId("ask-ai-enter")).toBeNull()
    expect(written.container.innerHTML).toBe("<p>card</p>")
  })
})

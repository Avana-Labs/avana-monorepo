import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const speak = vi.fn()
vi.mock("../ask-ai-convex-boundary", () => ({ askAIDetachedAction: (...args: unknown[]) => speak(...args) }))

import { getAppSettings, setAppSettings } from "@/app/lib/settings/app-settings"
import {
  addAskAIMention,
  AskAIMentionChips,
  matchMentions,
  mentionCandidates,
  mentionIcons,
  mentionPieces,
  mentionQueryAt,
  shownMentions,
  takeAskAIMentions,
} from "../components/ask-ai-mentions"
import { AskAIReadAloudButton, stopAskAIReading } from "../components/ask-ai-read-aloud"
import { AskAISpeedSwitch } from "../components/ask-ai-thread"

afterEach(() => {
  cleanup()
  stopAskAIReading()
  takeAskAIMentions()
  speak.mockReset()
  setAppSettings({ askAiModel: "auto" })
})

describe("@ mentions", () => {
  const positions = {
    lend: [{ symbol: "USDC" }],
    borrow: [{ pair: "WETH / GHO", marketId: "m-1" }],
    loops: [],
    wallet: [{ symbol: "ETH" }],
  }
  const markets = [{ kind: "earn", name: "GHO", slug: "gho", path: "/earn/sepolia/gho" }]

  it("offer the person's positions, the network's markets and the tokens in both", () => {
    const found = mentionCandidates(positions, markets)
    expect(found).toEqual(
      expect.arrayContaining([
        { kind: "position", label: "Earn USDC", id: "earn:USDC" },
        { kind: "position", label: "Borrow WETH / GHO", id: "borrow:m-1" },
        { kind: "market", label: "Earn GHO", id: "/earn/sepolia/gho" },
        { kind: "position", label: "ETH", id: "wallet:ETH" },
        { kind: "token", label: "WETH", id: "WETH" },
      ]),
    )
    expect(matchMentions(found, "gho").map((mention) => mention.label)).toEqual(["Borrow WETH / GHO", "Earn GHO", "GHO"])
  })

  it("offer everything the person holds, each with its icons: wallet tokens and LPs, Earn, Borrow and Leverage", () => {
    const held = {
      wallet: [{ symbol: "ETH" }],
      walletLps: [{ pair: "TRUMP / USDC", marketId: "lp-1" }],
      lend: [{ symbol: "USDC" }],
      borrow: [{ pair: "WETH / GHO", marketId: "m-1" }],
      loops: [{ pair: "Stable Loop · USDC / USDT", marketId: "l-1" }],
    }
    const found = mentionCandidates(held, [])
    expect(found.filter((mention) => mention.kind === "position").map((mention) => mention.label)).toEqual([
      "ETH",
      "TRUMP / USDC",
      "Earn USDC",
      "Borrow WETH / GHO",
      "Leverage Stable Loop · USDC / USDT",
    ])
    expect(matchMentions(found, "TRU").map((mention) => mention.label)).toEqual(["TRUMP / USDC", "TRUMP"])
    // A token the wallet holds is listed once, as the holding.
    expect(found.filter((mention) => mention.label === "ETH")).toEqual([{ kind: "position", label: "ETH", id: "wallet:ETH" }])
    // Every holding is listed, however many: only the markets and tokens after them stop.
    expect(shownMentions(matchMentions(found, "")).filter((mention) => mention.kind === "position")).toHaveLength(5)
    expect(mentionIcons({ kind: "position", label: "Leverage Stable Loop · USDC / USDT" })).toEqual(["USDC", "USDT"])
    expect(mentionIcons({ kind: "position", label: "ETH" })).toEqual(["ETH"])
    expect(mentionIcons({ kind: "position", label: "TRUMP / USDC" })).toEqual(["TRUMP", "USDC"])
  })

  it("show a sent reference in the question as its chip showed it", () => {
    act(() => addAskAIMention({ kind: "position", label: "Earn GHO", id: "earn:GHO" }))
    act(() => void takeAskAIMentions())
    expect(mentionPieces("What is @Earn GHO paying?")).toEqual([
      { text: "What is ", mention: false },
      { text: "@Earn GHO", mention: true },
      { text: " paying?", mention: false },
    ])
    expect(mentionPieces("mail me@Earn GHOST")).toEqual([{ text: "mail me@Earn GHOST", mention: false }])
  })

  it("open on an @ the caret stands after, and not inside a word", () => {
    expect(mentionQueryAt("What about @gh", 14)).toEqual({ start: 11, query: "gh" })
    expect(mentionQueryAt("@", 1)).toEqual({ start: 0, query: "" })
    expect(mentionQueryAt("mail me@home", 12)).toBeNull()
    expect(mentionQueryAt("What about @gho now", 19)).toBeNull()
  })

  it("show picked references as chips under the input, removed with their ×, and sent once", () => {
    render(<AskAIMentionChips />)
    act(() => addAskAIMention({ kind: "market", label: "Earn GHO", id: "/earn/sepolia/gho" }))
    act(() => addAskAIMention({ kind: "market", label: "Earn GHO", id: "/earn/sepolia/gho" }))
    act(() => addAskAIMention({ kind: "token", label: "ETH", id: "ETH" }))
    expect(screen.getByTestId("ask-ai-mention-chips")).toHaveTextContent("@Earn GHO@ETH")
    fireEvent.click(screen.getByRole("button", { name: "Remove ETH" }))
    expect(screen.getByTestId("ask-ai-mention-chips")).toHaveTextContent("@Earn GHO")
    let sent: unknown[] = []
    act(() => void (sent = takeAskAIMentions()))
    expect(sent).toEqual([{ kind: "market", label: "Earn GHO", id: "/earn/sepolia/gho" }])
    expect(screen.queryByTestId("ask-ai-mention-chips")).toBeNull()
    expect(takeAskAIMentions()).toEqual([])
  })
})

describe("Fast and Thorough", () => {
  it("always show one as chosen: Fast, the app's own pick, until Thorough is pressed", () => {
    render(<AskAISpeedSwitch />)
    const fast = screen.getByRole("button", { name: "Fast" })
    const thorough = screen.getByRole("button", { name: "Thorough" })
    expect(fast).toHaveAttribute("aria-pressed", "true")
    expect(thorough).toHaveAttribute("aria-pressed", "false")
    fireEvent.click(thorough)
    expect(getAppSettings().askAiModel).toBe("thorough")
    expect(thorough).toHaveAttribute("aria-pressed", "true")
    expect(fast).toHaveAttribute("aria-pressed", "false")
    fireEvent.click(fast)
    expect(getAppSettings().askAiModel).toBe("auto")
    expect(fast).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(fast)
    expect(getAppSettings().askAiModel).toBe("auto")
    fireEvent.click(thorough)
    fireEvent.click(thorough)
    expect(getAppSettings().askAiModel).toBe("auto")
    expect(fast).toHaveAttribute("aria-pressed", "true")
  })
})

describe("read aloud", () => {
  let played: string[]
  beforeEach(() => {
    played = []
    class FakeAudio {
      onended: (() => void) | null = null
      constructor(public src: string) {}
      play() {
        played.push(this.src)
        return Promise.resolve()
      }
      pause() {}
    }
    vi.stubGlobal("Audio", FakeAudio)
    // The speech plays from a blob URL, which the page's media policy allows (a data: URL is blocked).
    vi.stubGlobal("URL", Object.assign(Object.create(URL), { createObjectURL: () => "blob:speech", revokeObjectURL: () => {} }))
  })
  afterEach(() => vi.unstubAllGlobals())

  it("plays the server's speech for this answer, and stops when pressed again", async () => {
    speak.mockResolvedValue({ audioBase64: "QUJD", parts: 1 })
    render(<AskAIReadAloudButton threadId="thread-1" messageId="m-1" text="Fees are **low** [1]." />)
    fireEvent.click(screen.getByRole("button", { name: "Read aloud" }))
    await waitFor(() => expect(screen.getByRole("button", { name: "Stop reading" })).toBeInTheDocument())
    expect(speak).toHaveBeenCalledWith(expect.anything(), { threadId: "thread-1", messageId: "m-1", part: 0 })
    await waitFor(() => expect(played).toEqual(["blob:speech"]))
    fireEvent.click(screen.getByRole("button", { name: "Stop reading" }))
    expect(screen.getByRole("button", { name: "Read aloud" })).toHaveAttribute("aria-pressed", "false")
  })

  it("falls back to the browser's voice, reading the words without their marks", async () => {
    speak.mockResolvedValue({ error: "Voice is not set up on this server." })
    const spoken: string[] = []
    vi.stubGlobal("SpeechSynthesisUtterance", class {
      lang = ""
      onend: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor(public text: string) {}
    })
    vi.stubGlobal("speechSynthesis", { cancel: vi.fn(), speak: (utterance: { text: string }) => spoken.push(utterance.text) })
    render(<AskAIReadAloudButton threadId="thread-1" messageId="m-2" text="Fees are **low** [1]." />)
    fireEvent.click(screen.getByRole("button", { name: "Read aloud" }))
    await waitFor(() => expect(spoken).toEqual(["Fees are low."]))
    expect(played).toEqual([])
    expect(screen.getByRole("button", { name: "Stop reading" })).toBeInTheDocument()
  })
})

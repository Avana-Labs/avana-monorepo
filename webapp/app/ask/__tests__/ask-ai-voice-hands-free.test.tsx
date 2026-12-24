import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useState } from "react"

/**
 * Voice end to end without a microphone (17 Dec run): the browser's speech recognition is replaced by a fake that
 * "hears" whatever the test feeds it, and the action card by one with the real card's stages (form → review →
 * wallet) and test ids. What is proven here: a spoken request waits for Send, the mic reopens for the answer, and a
 * spoken go-ahead takes the pending card all the way to its one wallet prompt. A real microphone and Chrome's own
 * speech engine are the only parts not covered.
 */
// The cards read the wallet's sessions: these render inside one, as the Ask AI page does.
vi.mock("@/app/lib/avana-session/avana-sessions-context", async (original) => {
  const { createContext } = await import("react")
  return { ...(await original<object>()), AvanaIdentityContext: createContext<unknown>({ walletId: "0x00000000000000000000000000000000000000c1" }) }
})
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("@/app/lib/settings/app-settings", () => ({ useAppSettings: () => ({ askAiVoice: true }) }))
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({ getSiweConvexClient: () => null }))
vi.mock("@/convex/_generated/api", () => ({ api: { askAIVoice: { transcribe: "transcribe" }, askAI: {} } }))
vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }))
vi.mock("@/app/swap/swap-page-client", () => ({ SwapPageClient: () => null }))
vi.mock("@/app/umbrella/umbrella-stake-card", () => ({ UmbrellaStakeCard: () => null }))
vi.mock("@/app/umbrella/umbrella-card-available", () => ({ umbrellaCardAvailable: () => true }))
vi.mock("../components/ask-ai-side-panel", () => ({
  ASK_AI_COMPOSE_EVENT: "ask-ai:compose",
  AskAIPositionChip: () => null,
  AskAISettingsMenu: () => null,
}))

const walletPrompt = vi.fn()
const receiptLink = vi.fn()

/** The action card's stages, as the real card walks them: the same test ids and `data-look` the confirm reads. */
function FakeCard() {
  const [stage, setStage] = useState<"form" | "review" | "wallet">("form")
  if (stage === "wallet") return <div data-testid="action-processing-stage">Confirm in wallet</div>
  return (
    <div data-testid={stage === "review" ? "action-review-stage" : "action-configure-stage"}>
      <button
        type="button"
        data-testid="action-footer-primary"
        data-look="ready"
        onClick={() => {
          if (stage === "form") return setStage("review")
          walletPrompt()
          setStage("wallet")
        }}
      >
        {stage === "form" ? "Review" : "Deposit"}
      </button>
    </div>
  )
}
vi.mock("@/app/components/action-page/action-page-client", () => ({ ActionPageClient: () => <FakeCard /> }))

import { AskAIActionProposal, confirmThroughCard } from "../components/ask-ai-action-proposal"
import { preloadAskAIActionForms } from "../components/ask-ai-lazy"
import { Composer } from "../components/ask-ai-thread"
import { ANSWER_SETTLE_MS, ASK_AI_PENDING_PROPOSAL, answerPendingProposal, waveBarHeight, yesNoAnswer } from "../components/ask-ai-voice"

// Fetched ahead in the app; the tests draw the loaded parts.
await preloadAskAIActionForms()

class FakeRecognition {
  static all: FakeRecognition[] = []
  static get last() {
    return FakeRecognition.all[FakeRecognition.all.length - 1]!
  }
  lang = ""
  interimResults = false
  continuous = false
  started = false
  stopped = false
  onresult: ((e: unknown) => void) | null = null
  onend: (() => void) | null = null
  onerror: ((e?: { error?: string }) => void) | null = null
  constructor() {
    FakeRecognition.all.push(this)
  }
  start() {
    this.started = true
  }
  stop() {
    this.stopped = true
    this.onend?.()
  }
  abort() {
    this.stop()
  }
  /** The recognizer "hears" these words. */
  hear(text: string, isFinal = true) {
    this.onresult?.({ results: [Object.assign([{ transcript: text }], { isFinal })] })
  }
}

const deposit = { proposed: true, type: "action", product: "lend", kind: "deposit", assetId: "gho", amount: "1" } as const
const pending = () => Boolean((window as unknown as Record<string, unknown>)[ASK_AI_PENDING_PROPOSAL])

function Chat({ onSend, card = false }: { onSend: (prompt: string) => void; card?: boolean }) {
  const [value, setValue] = useState("")
  return (
    <div>
      {card ? <AskAIActionProposal proposal={deposit} /> : null}
      <Composer running={false} value={value} onChange={setValue} onSend={onSend} onCancel={() => {}} />
    </div>
  )
}

beforeEach(() => {
  FakeRecognition.all = []
  Object.assign(window, { webkitSpeechRecognition: FakeRecognition })
  // Desktop: the card shows inline under the answer.
  window.matchMedia = ((query: string) => ({ matches: query.includes("768"), addEventListener() {}, removeEventListener() {} })) as never
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) },
  })
  class FakeCtx {
    createAnalyser = () => ({ fftSize: 0, getByteTimeDomainData: (d: Uint8Array) => d.fill(200) })
    createMediaStreamSource = () => ({ connect: () => {} })
    close = () => Promise.resolve()
  }
  Object.assign(window, { AudioContext: FakeCtx })
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  walletPrompt.mockReset()
  receiptLink.mockReset()
  vi.useRealTimers()
  delete (window as unknown as Record<string, unknown>)[ASK_AI_PENDING_PROPOSAL]
})

describe("a go-ahead is understood however it is said", () => {
  it.each([
    "yes",
    "Yes please",
    "go ahead",
    "go ahead and confirm this, we want to make sure that this works",
    "can you confirm",
    "ok do it",
    "send it",
    "sure, go for it",
    "confirm it now",
  ])("%s → confirm", (said) => expect(yesNoAnswer(said, "en")).toBe("confirm"))

  it.each(["no", "no thanks", "cancel", "cancel that", "stop", "don't do it", "do not send it", "never mind"])("%s → cancel", (said) =>
    expect(yesNoAnswer(said, "en")).toBe("cancel"),
  )

  it.each([
    "can you",
    "confirm my balance",
    "yes but make it 5 GHO",
    "what is my health factor",
    "should I confirm?",
    "how do I repay",
    "deposit 2 GHO",
    "stop the loop on my WETH position",
  ])("%s → a new message for the model", (said) => expect(yesNoAnswer(said, "en")).toBeNull())

  it("understands the app language and English together", () => {
    expect(yesNoAnswer("oui vas-y", "fr")).toBe("confirm")
    expect(yesNoAnswer("确认", "zh")).toBe("confirm")
    expect(yesNoAnswer("nein danke", "de")).toBe("cancel")
    expect(yesNoAnswer("go ahead", "ja")).toBe("confirm")
  })
})

describe("the confirm walks the card to the wallet", () => {
  it("presses the form, then the review, once each, and stops at the wallet prompt", async () => {
    render(<div data-card=""><FakeCard /></div>)
    await act(async () => void confirmThroughCard(() => document.querySelector("[data-card]")))
    // The card re-renders between looks, as in the browser.
    for (let i = 0; i < 4; i++) await act(async () => void vi.advanceTimersByTime(250))
    expect(walletPrompt).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId("action-processing-stage")).toBeTruthy()
    await act(async () => void vi.advanceTimersByTime(30_000))
    expect(walletPrompt).toHaveBeenCalledTimes(1)
  })

  it("never presses a link, a step or a blocked button", async () => {
    render(
      <div data-card="">
        <a data-testid="action-footer-primary" data-look="ready" href="/portfolio?tab=lend" onClick={(e) => (e.preventDefault(), receiptLink())}>
          View in portfolio
        </a>
        <button data-testid="action-footer-primary" data-look="step" onClick={receiptLink}>Get gas</button>
        <button data-testid="action-footer-primary" data-look="blocked" disabled onClick={receiptLink}>Insufficient GHO</button>
      </div>,
    )
    confirmThroughCard(() => document.querySelector("[data-card]"))
    await act(async () => void vi.advanceTimersByTime(25_000))
    expect(receiptLink).not.toHaveBeenCalled()
  })

  it("a typed yes sends the pending card to its wallet prompt, and leaves an older card's receipt alone", async () => {
    render(
      <div>
        {/* An earlier answer's finished card: its receipt's main button is a link to the Portfolio. */}
        <div data-ask-ai-proposal-dialog="">
          <div data-testid="action-success-stage">
            <a data-testid="action-footer-primary" data-look="ready" href="/portfolio?tab=lend" onClick={(e) => (e.preventDefault(), receiptLink())}>
              View in portfolio
            </a>
          </div>
        </div>
        <AskAIActionProposal proposal={deposit} />
      </div>,
    )
    expect(pending()).toBe(true)
    act(() => void expect(answerPendingProposal("yes")).toBe("confirm"))
    await act(async () => void vi.advanceTimersByTime(2_000))
    expect(walletPrompt).toHaveBeenCalledTimes(1)
    expect(receiptLink).not.toHaveBeenCalled()
    expect(pending()).toBe(false)
  })

  it("a card from an older answer never answers a yes", () => {
    render(<AskAIActionProposal proposal={deposit} live={false} />)
    expect(pending()).toBe(false)
    expect(answerPendingProposal("yes")).toBeNull()
  })
})

describe("voice, hands-free: say the request, say yes, one wallet prompt", () => {
  const input = () => screen.getByLabelText("Ask Avana a question") as HTMLTextAreaElement
  const send = async () => act(async () => fireEvent.click(screen.getByLabelText("Send message")))

  it("a spoken request never sends itself, however long the pause; Send sends it once", async () => {
    const onSend = vi.fn()
    render(<Chat onSend={onSend} />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    const rec = FakeRecognition.last
    act(() => rec.hear("deposit 1 GHO"))
    await act(async () => void vi.advanceTimersByTime(60_000))
    expect(onSend).not.toHaveBeenCalled()
    expect(input().value).toBe("deposit 1 GHO")
    await send()
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(onSend).toHaveBeenCalledWith("deposit 1 GHO")
    expect(input().value).toBe("")
  })

  it("keeps listening and keeps the words when the browser ends its session in a pause", async () => {
    render(<Chat onSend={vi.fn()} />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    const rec = FakeRecognition.last
    act(() => rec.hear("can you check if"))
    act(() => rec.onend?.())
    expect(screen.getByTestId("ask-ai-voice-wave")).toBeTruthy()
    act(() => rec.hear("Aave has the best rate"))
    expect(input().value).toBe("can you check if Aave has the best rate")
    // Pause after pause it stays open (three minutes of silence close it: ask-ai-voice.test.tsx); Stop keeps the words.
    for (let i = 0; i < 4; i++) act(() => rec.onend?.())
    expect(screen.getByTestId("ask-ai-voice-wave")).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-voice-stop")))
    expect(screen.queryByTestId("ask-ai-voice-wave")).toBeNull()
    expect(input().value).toBe("can you check if Aave has the best rate")
  })

  // Josue, 24 Dec: the box opened with the mic and went back to one line when it stopped, its words between the buttons.
  it("opens a new chat's box with the mic and keeps that one shape until the message is gone", async () => {
    function NewChat() {
      const [value, setValue] = useState("")
      return <Composer pill running={false} value={value} onChange={setValue} onSend={() => {}} onCancel={() => {}} />
    }
    render(<NewChat />)
    const line = input().className
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    const open = input().className
    expect(open).not.toBe(line)
    act(() => FakeRecognition.last.hear("hello"))
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-voice-stop")))
    await act(async () => void vi.advanceTimersByTime(10_000))
    expect(screen.queryByTestId("ask-ai-voice-wave")).toBeNull()
    expect(input().value).toBe("hello")
    expect(input().className).toBe(open)
    fireEvent.change(input(), { target: { value: "" } })
    expect(input().className).toBe(line)
  })

  it("opens for words past one line, and never for a short one", () => {
    function NewChat() {
      const [value, setValue] = useState("")
      return <Composer pill running={false} value={value} onChange={setValue} onSend={() => {}} onCancel={() => {}} />
    }
    render(<NewChat />)
    const line = input().className
    fireEvent.change(input(), { target: { value: "short" } })
    expect(input().className).toBe(line)
    Object.defineProperty(input(), "scrollHeight", { configurable: true, get: () => 60 })
    fireEvent.change(input(), { target: { value: "long enough to wrap" } })
    const open = input().className
    expect(open).not.toBe(line)
    // Back under one line while editing, it does not jump shut.
    Object.defineProperty(input(), "scrollHeight", { configurable: true, get: () => 36 })
    fireEvent.change(input(), { target: { value: "long" } })
    expect(input().className).toBe(open)
  })

  it("the mic reopens by itself for the card, and a spoken go-ahead opens the one wallet prompt", async () => {
    const onSend = vi.fn()
    const { rerender } = render(<Chat onSend={onSend} />)
    // 1. Speak the request.
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    act(() => FakeRecognition.last.hear("deposit 1 GHO"))
    await send()
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(FakeRecognition.all).toHaveLength(1)
    // 2. The answer arrives with its action card: the mic opens again without a click.
    await act(async () => rerender(<Chat onSend={onSend} card />))
    await act(async () => void vi.advanceTimersByTime(50))
    expect(pending()).toBe(true)
    expect(FakeRecognition.all).toHaveLength(2)
    expect(FakeRecognition.last.started).toBe(true)
    // 3. Josue's own words on 17 Dec, which the model answered with "I can't confirm transactions for you".
    await act(async () => FakeRecognition.last.hear("go ahead and confirm this we want to make sure that this works"))
    // The settle first, then the card's own steps (each act lets the card draw its next step).
    await act(async () => void (await vi.advanceTimersByTimeAsync(ANSWER_SETTLE_MS)))
    await act(async () => void (await vi.advanceTimersByTimeAsync(2_000)))
    expect(walletPrompt).toHaveBeenCalledTimes(1)
    // Not a new question: nothing else was sent, and the input is empty.
    expect(onSend).toHaveBeenCalledTimes(1)
    expect((screen.getByLabelText("Ask Avana a question") as HTMLTextAreaElement).value).toBe("")
  })

  it("words that do not answer the card wait in the input: they are not sent as a second request", async () => {
    const onSend = vi.fn()
    const { rerender } = render(<Chat onSend={onSend} />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    act(() => FakeRecognition.last.hear("can you borrow 10 USDC now"))
    await send()
    await act(async () => rerender(<Chat onSend={onSend} card />))
    await act(async () => void vi.advanceTimersByTime(50))
    act(() => FakeRecognition.last.hear("can you borrow 10 USDC now"))
    await act(async () => void vi.advanceTimersByTime(60_000))
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(walletPrompt).not.toHaveBeenCalled()
  })

  it("a yes that goes on (\"yes… but wait\") runs nothing: the words wait in the input", async () => {
    render(<Chat onSend={vi.fn()} card />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    await act(async () => FakeRecognition.last.hear("yes"))
    await act(async () => void (await vi.advanceTimersByTimeAsync(300)))
    await act(async () => FakeRecognition.last.hear("yes but wait"))
    await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)))
    expect(walletPrompt).not.toHaveBeenCalled()
    expect(pending()).toBe(true)
  })

  it("a spoken no drops the card and opens no wallet prompt", async () => {
    render(<Chat onSend={vi.fn()} card />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    await act(async () => FakeRecognition.last.hear("no cancel that"))
    await act(async () => void vi.advanceTimersByTime(2_000))
    expect(walletPrompt).not.toHaveBeenCalled()
    expect(pending()).toBe(false)
  })

  it("typing takes over from dictation: the mic stops and the typed text stays", async () => {
    const onSend = vi.fn()
    render(<Chat onSend={onSend} />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    const rec = FakeRecognition.last
    act(() => rec.hear("can you", false))
    const input = screen.getByLabelText("Ask Avana a question") as HTMLTextAreaElement
    await act(async () => fireEvent.change(input, { target: { value: "yes" } }))
    expect(rec.stopped).toBe(true)
    expect(input.value).toBe("yes")
    // Words still arriving from the stopped recognizer never overwrite the typed text.
    act(() => rec.hear("can you hear me"))
    await act(async () => void vi.advanceTimersByTime(5_000))
    expect(input.value).toBe("yes")
    expect(onSend).not.toHaveBeenCalled()
  })

  it("dictation added to typed text waits for Send", async () => {
    const onSend = vi.fn()
    function Typed() {
      const [value, setValue] = useState("please")
      return <Composer running={false} value={value} onChange={setValue} onSend={onSend} onCancel={() => {}} />
    }
    render(<Typed />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    act(() => FakeRecognition.last.hear("deposit 1 GHO"))
    await act(async () => void vi.advanceTimersByTime(5_0000))
    expect(onSend).not.toHaveBeenCalled()
    expect((screen.getByLabelText("Ask Avana a question") as HTMLTextAreaElement).value).toBe("please deposit 1 GHO")
  })

  it("draws thin bars on a row of dots: a 2 px dot in silence, up to 20 px at full volume", () => {
    expect(waveBarHeight(0)).toBe(2)
    expect(waveBarHeight(0.07)).toBe(8)
    expect(waveBarHeight(0.5)).toBe(15)
    expect(waveBarHeight(1)).toBe(20)
  })
})

describe("one message per Send", () => {
  it("a second press in the instant after Send does not send the same words again", async () => {
    const press = () => fireEvent.keyDown(screen.getByLabelText("Ask Avana a question"), { key: "Enter" })
    let pressedAgain = false
    const onSend = vi.fn(() => {
      if (pressedAgain) return
      pressedAgain = true
      press()
    })
    render(<Chat onSend={onSend} />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    act(() => FakeRecognition.last.hear("borrow 5 GHO"))
    expect(onSend).not.toHaveBeenCalled()
    await act(async () => fireEvent.click(screen.getByLabelText("Send message")))
    expect(pressedAgain).toBe(true)
    expect(onSend).toHaveBeenCalledTimes(1)
  })
})

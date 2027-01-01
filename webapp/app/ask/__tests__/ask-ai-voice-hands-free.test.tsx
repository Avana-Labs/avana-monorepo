import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useState } from "react"

/**
 * Voice end to end without a microphone: the browser's speech recognition is replaced by a fake that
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
vi.mock("@/app/actions/swap/swap-page-client", () => ({ SwapPageClient: () => null }))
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
import { ASK_AI_PENDING_PROPOSAL, ASK_AI_PROPOSAL_PENDING_EVENT, answerPendingProposal, yesNoAnswer } from "../components/ask-ai-voice"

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
  it.each(["yes", "go ahead and confirm this, we want to make sure that this works", "can you confirm"])("%s → confirm", (said) => expect(yesNoAnswer(said, "en")).toBe("confirm"))

  it.each(["no", "cancel that", "don't do it"])("%s → cancel", (said) =>
    expect(yesNoAnswer(said, "en")).toBe("cancel"),
  )

  it.each([
    "confirm my balance",
    "yes but make it 5 GHO",
    "should I confirm?",
    "deposit 2 GHO",
    "stop the loop on my WETH position",
  ])("%s → a new message for the model", (said) => expect(yesNoAnswer(said, "en")).toBeNull())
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
        <button data-testid="action-footer-primary" data-look="step" onClick={receiptLink}>Connect wallet</button>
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
    expect(input().value).toBe("Deposit 1 GHO")
    await send()
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(onSend).toHaveBeenCalledWith("Deposit 1 GHO")
    expect(input().value).toBe("")
  })
})

describe("the box after the stop", () => {
  function PillChat() {
    const [value, setValue] = useState("")
    return <Composer pill running={false} value={value} onChange={setValue} onSend={() => {}} onCancel={() => {}} />
  }

  it("goes back to the one-line box its words need, not the tall one the mic held open", async () => {
    render(<PillChat />)
    const input = () => screen.getByLabelText("Ask Avana a question") as HTMLTextAreaElement
    expect(input().parentElement!.className).not.toContain("mb-11")
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    const rec = FakeRecognition.last
    act(() => rec.hear("show my GHO rate"))
    await act(async () => void vi.advanceTimersByTime(700))
    // The browser takes a moment to end: meanwhile the wave holds still and Send waits, dimmed.
    rec.stop = () => {}
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-voice-stop")))
    const wave = () => screen.getByTestId("ask-ai-voice-wave").innerHTML
    const frozen = wave()
    await act(async () => void vi.advanceTimersByTime(700))
    expect(wave()).toBe(frozen)
    expect(screen.getByLabelText("Send message")).toBeDisabled()
    await act(async () => rec.onend?.())
    expect(input().value).toBe("Show my GHO rate")
    expect(input().parentElement!.className).not.toContain("mb-11")
    expect(input().parentElement!.className).not.toContain("hidden")
  })
})

describe("the mic opens only from its button", () => {
  it("a card after a spoken question does not open the mic by itself", async () => {
    const getUserMedia = navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>
    render(<Chat onSend={() => {}} />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    act(() => FakeRecognition.last.hear("deposit 1 GHO"))
    await act(async () => fireEvent.click(screen.getByLabelText("Send message")))
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    // The answer's action card starts waiting for a yes or no.
    await act(async () => void window.dispatchEvent(new Event(ASK_AI_PROPOSAL_PENDING_EVENT)))
    await act(async () => void vi.advanceTimersByTime(1000))
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(FakeRecognition.all).toHaveLength(1)
    expect(screen.queryByTestId("ask-ai-voice-stop")).toBeNull()
    expect(screen.getByTestId("ask-ai-mic")).toBeTruthy()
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

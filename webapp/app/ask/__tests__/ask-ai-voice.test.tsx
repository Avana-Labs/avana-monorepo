import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("@/app/lib/settings/app-settings", () => ({ useAppSettings: () => ({ askAiVoice: true }) }))
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({ getSiweConvexClient: () => null }))
const backend = vi.hoisted(() => ({ action: vi.fn(), on: false }))
vi.mock("../ask-ai-convex-boundary", () => ({ 
  askAIBackendClient: () => (backend.on ? backend : null),
  askAIDetachedAction: async (...call: unknown[]) => (backend.on ? backend.action(...call) : null),
}))
vi.mock("@/convex/_generated/api", () => ({ api: { askAIVoice: { transcribe: "transcribe" } } }))

import { useState } from "react"
import { isSearchShortcut } from "@/app/components/search-shortcut"
import { answerPendingProposal, ASK_AI_PENDING_PROPOSAL, AskAIVoiceBar, AskAIVoiceButton, avanaWords, joinText, mergeSpoken, transcriptOf, useVoiceInput, voiceErrorOf } from "../components/ask-ai-voice"

function Harness({ initial = "", onSend = vi.fn() }: { initial?: string; onSend?: (t: string) => void }) {
  const [value, setValue] = useState(initial)
  const voice = useVoiceInput({ value, onChange: setValue })
  return (
    <div>
      <textarea data-testid="input" value={value} readOnly />
      {voice.recording ? (
        <>
          <AskAIVoiceBar voice={voice} />
          <button data-testid="send" onClick={async () => onSend(await voice.stop({ now: true }))} />
        </>
      ) : (
        <AskAIVoiceButton voice={voice} />
      )}
    </div>
  )
}

class FakeRecognition {
  static last: FakeRecognition
  lang = ""
  interimResults = false
  continuous = false
  onresult: ((e: unknown) => void) | null = null
  onend: (() => void) | null = null
  onerror: ((e?: { error?: string }) => void) | null = null
  constructor() {
    FakeRecognition.last = this
  }
  start() {}
  stop() {
    this.onend?.()
  }
}

const track = { stop: vi.fn() }
const fakeStream = { getTracks: () => [track] } as unknown as MediaStream

function result(text: string, isFinal: boolean) {
  return Object.assign([{ transcript: text }], { isFinal })
}

beforeEach(() => {
  Object.assign(window, { webkitSpeechRecognition: FakeRecognition })
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue(fakeStream) } })
  class FakeCtx {
    createAnalyser = () => ({ fftSize: 0, getByteTimeDomainData: (d: Uint8Array) => d.fill(200) })
    createMediaStreamSource = () => ({ connect: () => {} })
    close = () => Promise.resolve()
  }
  Object.assign(window, { AudioContext: FakeCtx })
})
afterEach(() => {
  cleanup()
  backend.on = false
  backend.action.mockReset()
  delete (window as unknown as Record<string, unknown>).MediaRecorder
})

describe("Ask AI voice", () => {
  it.each([
    ["can I borrow 10 u s d c on ave", "can I borrow 10 USDC on Aave"],
    ["pledge my lp on uni swap and stake gho in umbrella", "pledge my LP on Uniswap and stake GHO in Umbrella"],
    ["what is the apy of U.S.D.T. on havana", "what is the APY of USDT on Avana"],
    ["which lps can I pledge for dai or eth.", "which LPs can I pledge for DAI or ETH."],
    ["a a v e and w e t h on sepolia", "Aave and WETH on Sepolia"],
    // Everyday words that only look like them are left alone.
    ["help me save on the avenue, I used to go", "help me save on the avenue, I used to go"],
  ])("writes %j as %j", (heard, written) => {
    expect(avanaWords(heard)).toBe(written)
    expect(avanaWords(written)).toBe(written)
  })

  it("helpers join, read and map errors", () => {
    expect(joinText("hi", "there")).toBe("hi there")
    expect(joinText("", "there")).toBe("there")
    expect(transcriptOf([result("borrow", true), result(" 100 GHO", false)] as never)).toBe("borrow 100 GHO")
    expect(transcriptOf([result("supply u s d c on", true), result(" ave", false)] as never)).toBe("supply USDC on Aave")
    expect(voiceErrorOf("not-allowed")).toBe("blocked")
    expect(voiceErrorOf("no-speech")).toBe("silent")
    expect(voiceErrorOf("aborted")).toBeNull()
  })

  it("shows the waveform row and writes interim words into the input live, keeping them on stop", async () => {
    render(<Harness initial="hey" />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    const rec = FakeRecognition.last
    expect(rec.interimResults).toBe(true)
    expect(rec.continuous).toBe(true)
    expect(screen.getByTestId("ask-ai-voice-wave")).toBeTruthy()
    const input = screen.getByTestId("input") as HTMLTextAreaElement
    act(() => rec.onresult?.({ results: [result("what is", false)] }))
    expect(input.value).toBe("hey what is")
    act(() => rec.onresult?.({ results: [result("what is my health", false)] }))
    expect(input.value).toBe("hey what is my health")
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-voice-stop")))
    expect(input.value).toBe("hey what is my health")
    expect(track.stop).toHaveBeenCalled()
    expect(screen.queryByTestId("ask-ai-voice-wave")).toBeNull()
  })

  it("opens one mic on a double tap, and none once the page is left", async () => {
    let allow: (stream: MediaStream) => void = () => {}
    const getUserMedia = vi.fn(() => new Promise<MediaStream>((resolve) => (allow = resolve)))
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } })
    track.stop.mockClear()
    const { unmount } = render(<Harness />)
    fireEvent.click(screen.getByTestId("ask-ai-mic"))
    fireEvent.click(screen.getByTestId("ask-ai-mic"))
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    unmount()
    await act(async () => allow(fakeStream))
    expect(track.stop).toHaveBeenCalledTimes(1)
  })

  it("Esc stops the mic, keeps the words and stays on the page", async () => {
    render(<Harness />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    act(() => FakeRecognition.last.onresult?.({ results: [result("supply 5 ETH", true)] }))
    let left = true
    await act(async () => {
      left = fireEvent.keyDown(document.body, { key: "Escape" })
    })
    expect(left).toBe(false)
    expect(screen.queryByTestId("ask-ai-voice-wave")).toBeNull()
    expect((screen.getByTestId("input") as HTMLTextAreaElement).value).toBe("supply 5 ETH")
  })

  it("writes words handed back after a pause once", () => {
    expect(mergeSpoken("borrow", "borrow 5 GHO")).toBe("borrow 5 GHO")
    expect(mergeSpoken("what is my", "what is my health")).toBe("what is my health")
    expect(mergeSpoken("what is my health", "my health factor")).toBe("what is my health factor")
    expect(mergeSpoken("that is very", "very good")).toBe("that is very very good")
  })

  it("send stops and hands over the final text", async () => {
    const onSend = vi.fn()
    render(<Harness onSend={onSend} />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    act(() => FakeRecognition.last.onresult?.({ results: [result("supply 5 ETH", true)] }))
    await act(async () => fireEvent.click(screen.getByTestId("send")))
    expect(onSend).toHaveBeenCalledWith("supply 5 ETH")
  })

  describe("the server's transcript", () => {
    beforeEach(() => {
      backend.on = true
      class FakeRecorder {
        state = "inactive"
        mimeType = "audio/webm"
        ondataavailable: ((e: { data: Blob }) => void) | null = null
        onstop: (() => void) | null = null
        start() {
          this.state = "recording"
        }
        stop() {
          this.state = "inactive"
          this.ondataavailable?.({ data: new Blob(["x"]) })
          this.onstop?.()
        }
      }
      Object.assign(window, { MediaRecorder: FakeRecorder })
      Blob.prototype.arrayBuffer ??= async () => new ArrayBuffer(1)
    })
    const say = async (text: string, onSend: (t: string) => void) => {
      render(<Harness onSend={onSend} />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      act(() => FakeRecognition.last.onresult?.({ results: [result(text, true)] }))
      await act(async () => fireEvent.click(screen.getByTestId("send")))
    }

    it("Send goes at once with the words on screen, never waiting for the server's version", async () => {
      backend.action.mockReturnValue(new Promise(() => {}))
      const onSend = vi.fn()
      await say("does a a v e have the best rate", onSend)
      // Within a second; the server's version never comes here, and the old wait held Send for 6 s.
      // The browser's words, with Avana's own names put right ("a a v e" is Aave).
      await vi.waitFor(() => expect(onSend).toHaveBeenCalledWith("does Aave have the best rate"), { timeout: 1_000 })
      expect(backend.action).not.toHaveBeenCalled()
    })

    it("Stop keeps the words on screen at once, with no spinner", async () => {
      backend.action.mockReturnValue(new Promise(() => {}))
      render(<Harness onSend={vi.fn()} />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      act(() => FakeRecognition.last.onresult?.({ results: [result("supply 5 ETH", false)] }))
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-voice-stop")))
      expect(screen.queryByTestId("ask-ai-voice-wave")).toBeNull()
      expect((screen.getByTestId("input") as HTMLTextAreaElement).value).toBe("supply 5 ETH")
    })

    it("keeps recording when the browser's speech service fails, and writes the recording", async () => {
      backend.action.mockResolvedValue({ text: "Stake 100 GHO in Umbrella" })
      const onSend = vi.fn()
      render(<Harness onSend={onSend} />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      act(() => {
        FakeRecognition.last.onerror?.({ error: "audio-hiccup" })
        FakeRecognition.last.onend?.()
      })
      expect(screen.getByTestId("ask-ai-voice-wave")).toBeTruthy()
      await act(async () => fireEvent.click(screen.getByTestId("send")))
      await vi.waitFor(() => expect(onSend).toHaveBeenCalledWith("Stake 100 GHO in Umbrella"))
    })

    it.each([[{ error: "Could not hear that. Try again." }], [{ text: "" }]])("keeps the browser's words on %j", async (answer) => {
      backend.action.mockResolvedValue(answer)
      const onSend = vi.fn()
      await say("supply 5 ETH", onSend)
      await vi.waitFor(() => expect(onSend).toHaveBeenCalledWith("supply 5 ETH"))
    })

  })

  it("labels the button when the mic is denied", async () => {
    ;(navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("denied"))
    render(<Harness />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    expect(screen.getByTestId("ask-ai-mic").textContent).toBe("Mic blocked")
  })

  it("says the voice failed, not blocked, when there is no microphone", async () => {
    const missing = Object.assign(new Error("none"), { name: "NotFoundError" })
    ;(navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValueOnce(missing)
    render(<Harness />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    expect(screen.getByTestId("ask-ai-mic").textContent).toBe("Voice failed")
    expect(screen.getByRole("status")).toHaveTextContent("Voice failed")
  })

  it("stops and keeps the words when the mic is unplugged", async () => {
    let unplug: () => void = () => {}
    const mic = { stop: vi.fn(), addEventListener: (_event: string, heard: () => void) => (unplug = heard) }
    ;(navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ getTracks: () => [mic] })
    render(<Harness />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    act(() => FakeRecognition.last.onresult?.({ results: [result("supply 5 ETH", true)] }))
    await act(async () => unplug())
    expect(screen.queryByTestId("ask-ai-voice-wave")).toBeNull()
    expect((screen.getByTestId("input") as HTMLTextAreaElement).value).toBe("supply 5 ETH")
  })

  it("stays open through a long silence, and closes itself after three minutes with nobody talking", async () => {
    vi.useFakeTimers()
    try {
      render(<Harness />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      // The browser ends its session every few seconds of silence; each time it is opened again.
      for (let second = 0; second < 170; second += 10) {
        await act(async () => vi.advanceTimersByTimeAsync(10_000))
        act(() => {
          FakeRecognition.last.onerror?.({ error: "no-speech" })
          FakeRecognition.last.onend?.()
        })
      }
      expect(screen.getByTestId("ask-ai-voice-wave")).toBeTruthy()
      await act(async () => vi.advanceTimersByTimeAsync(12_000))
      expect(screen.getByTestId("ask-ai-mic").textContent).toBe("No speech")
      expect(track.stop).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it("three minutes count from the last word, and the words stay", async () => {
    vi.useFakeTimers()
    try {
      render(<Harness />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      await act(async () => vi.advanceTimersByTimeAsync(170_000))
      act(() => FakeRecognition.last.onresult?.({ results: [result("supply 5 ETH", true)] }))
      await act(async () => vi.advanceTimersByTimeAsync(170_000))
      expect(screen.getByTestId("ask-ai-voice-wave")).toBeTruthy()
      await act(async () => vi.advanceTimersByTimeAsync(12_000))
      expect(screen.queryByTestId("ask-ai-voice-wave")).toBeNull()
      expect((screen.getByTestId("input") as HTMLTextAreaElement).value).toBe("supply 5 ETH")
    } finally {
      vi.useRealTimers()
    }
  })

  it("goes on when its page is left; the page that comes next gets the words and closes the mic", async () => {
    track.stop.mockClear()
    const first = render(<Harness />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    first.unmount()
    expect(track.stop).not.toHaveBeenCalled()
    act(() => FakeRecognition.last.onresult?.({ results: [result("supply 5 ETH", true)] }))
    await act(async () => {
      render(<Harness />)
    })
    expect((screen.getByTestId("input") as HTMLTextAreaElement).value).toBe("supply 5 ETH")
    expect(track.stop).toHaveBeenCalled()
  })

  it("a yes said while another tab is in front answers no card", async () => {
    const w = window as unknown as Record<string, unknown>
    w[ASK_AI_PENDING_PROPOSAL] = true
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    try {
      render(<Harness />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      act(() => FakeRecognition.last.onresult?.({ results: [result("yes", true)] }))
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-voice-stop")))
      expect((screen.getByTestId("input") as HTMLTextAreaElement).value).toBe("yes")
      expect(w[ASK_AI_PENDING_PROPOSAL]).toBe(true)
    } finally {
      hidden.mockRestore()
      delete w[ASK_AI_PENDING_PROPOSAL]
    }
  })
})

describe("a recording longer than the server takes at once", () => {
  it("goes on in parts and keeps the words of each", async () => {
    vi.useFakeTimers()
    delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition
    backend.on = true
    backend.action.mockResolvedValueOnce({ text: "borrow 5" }).mockResolvedValueOnce({ text: "GHO on Main" })
    class Recorder {
      state = "inactive"
      mimeType = "audio/webm"
      ondataavailable: ((e: { data: Blob }) => void) | null = null
      onstop: (() => void) | null = null
      start() {
        this.state = "recording"
      }
      stop() {
        this.state = "inactive"
        this.ondataavailable?.({ data: new Blob(["x"]) })
        this.onstop?.()
      }
    }
    Object.assign(window, { MediaRecorder: Recorder })
    Blob.prototype.arrayBuffer ??= async () => new ArrayBuffer(1)
    try {
      render(<Harness />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      await act(async () => vi.advanceTimersByTimeAsync(61_000))
      const input = screen.getByTestId("input") as HTMLTextAreaElement
      expect(screen.getByTestId("ask-ai-voice-wave")).toBeTruthy()
      expect(input.value).toBe("borrow 5")
      await act(async () => {
        fireEvent.click(screen.getByTestId("ask-ai-voice-stop"))
        await vi.advanceTimersByTimeAsync(10)
      })
      expect(input.value).toBe("borrow 5 GHO on Main")
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("a change said to a waiting card", () => {
  it.each(["No, I meant 5", "Yes, but make it 5"])("%j is a message, and the card still waits", (text) => {
    const w = window as unknown as Record<string, unknown>
    w[ASK_AI_PENDING_PROPOSAL] = true
    expect(answerPendingProposal(text)).toBeNull()
    expect(w[ASK_AI_PENDING_PROPOSAL]).toBe(true)
    expect(answerPendingProposal("yes")).toBe("confirm")
    delete w[ASK_AI_PENDING_PROPOSAL]
  })
})

it("leaves / to the message box on the Ask AI page", () => {
  const slash = () => new KeyboardEvent("keydown", { key: "/" })
  expect(isSearchShortcut(slash())).toBe(true)
  window.history.replaceState(null, "", "/ask")
  expect(isSearchShortcut(slash())).toBe(false)
  window.history.replaceState(null, "", "/")
})

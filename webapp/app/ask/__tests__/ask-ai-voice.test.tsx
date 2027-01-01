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

import { useRef, useState } from "react"
import { ASK_AI_PENDING_PROPOSAL, ASK_AI_VOICE_CONFIRM_EVENT, AskAIVoiceBar, AskAIVoiceButton, insertAtCaret, useVoiceInput } from "../components/ask-ai-voice"
import { WHOLE_MAX_BYTES } from "../components/ask-ai-voice-tape"

function Harness({ initial = "", onSend = vi.fn() }: { initial?: string; onSend?: (t: string) => void }) {
  const [value, setValue] = useState(initial)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const voice = useVoiceInput({ value, onChange: setValue, inputRef })
  return (
    <div>
      <textarea data-testid="input" ref={inputRef} value={value} onChange={(event) => setValue(event.currentTarget.value)} />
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

/** A composer that clears the box when it sends, as Ask AI's does. */
function SendingHarness({ onSend }: { onSend: (t: string) => void }) {
  const [value, setValue] = useState("")
  const voice = useVoiceInput({ value, onChange: setValue })
  const send = async () => {
    const text = await voice.stop({ now: true })
    voice.sent()
    setValue("")
    onSend(text)
  }
  return (
    <div>
      <textarea data-testid="input" value={value} onChange={(event) => setValue(event.currentTarget.value)} />
      {voice.recording ? <button data-testid="send" onClick={() => void send()} /> : <AskAIVoiceButton voice={voice} />}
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

/** A recorder whose parts end at once, each with a little audio. */
class FakeMediaRecorder {
  static made = 0
  state = "inactive"
  mimeType = "audio/webm"
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  constructor() {
    FakeMediaRecorder.made++
  }
  start() {
    this.state = "recording"
  }
  stop() {
    this.state = "inactive"
    this.ondataavailable?.({ data: new Blob(["sound"], { type: "audio/webm" }) })
    this.onstop?.()
  }
}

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
  const input = () => screen.getByTestId("input") as HTMLTextAreaElement
  const flush = async () => {
    for (let i = 0; i < 5; i++) await act(async () => void (await Promise.resolve()))
  }

  it("puts words at the caret, with a space where the text needs one", () => {
    expect(insertAtCaret("borrow  GHO", 7, "20")).toEqual({ text: "borrow 20 GHO", caret: 9 })
    expect(insertAtCaret("borrow GHO", 6, "20")).toEqual({ text: "borrow 20 GHO", caret: 9 })
    expect(insertAtCaret("deposit", 7, "5 USDC")).toEqual({ text: "deposit 5 USDC", caret: 14 })
    expect(insertAtCaret("", 0, "yes")).toEqual({ text: "yes", caret: 3 })
    expect(insertAtCaret("ok.", 2, "then")).toEqual({ text: "ok then.", caret: 7 })
  })

  it("keeps listening while the person types and moves the caret, and the next words go at the caret", async () => {
    render(<Harness />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    act(() => FakeRecognition.last.onresult?.({ results: [result("borrow", true)] }))
    expect(input().value).toBe("Borrow")
    act(() => fireEvent.change(input(), { target: { value: "borrow GHO" } }))
    input().setSelectionRange(6, 6)
    act(() => FakeRecognition.last.onresult?.({ results: [result("borrow", true), result("20", true)] }))
    expect(input().value).toBe("borrow 20 GHO")
    expect(screen.getByTestId("ask-ai-voice-stop")).toBeTruthy()
    // The caret back at the end: dictation goes on there.
    input().setSelectionRange(input().value.length, input().value.length)
    act(() => FakeRecognition.last.onresult?.({ results: [result("borrow", true), result("20", true), result("please", true)] }))
    expect(input().value).toBe("borrow 20 GHO please")
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-voice-stop")))
    expect(input().value).toBe("borrow 20 GHO please")
  })

  it("the ✕ stops listening and puts the box back as it was before the mic opened", async () => {
    render(<Harness initial="deposit" />)
    input().setSelectionRange(7, 7)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    act(() => FakeRecognition.last.onresult?.({ results: [result("twenty USDC", true)] }))
    expect(input().value).toBe("deposit twenty USDC")
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-voice-cancel")))
    await flush()
    expect(input().value).toBe("deposit")
    expect(screen.queryByTestId("ask-ai-voice-stop")).toBeNull()
    expect(screen.getByTestId("ask-ai-mic")).toBeTruthy()
  })

  it("puts the words heard in the box at once, then the server's words for each phrase in their place", async () => {
    vi.useFakeTimers()
    try {
      Object.assign(window, { MediaRecorder: FakeMediaRecorder })
      backend.on = true
      backend.action.mockResolvedValue({ text: "Deposit 1 GHO in Aave." })
      render(<Harness />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      await act(async () => void vi.advanceTimersByTime(2000))
      act(() => FakeRecognition.last.onresult?.({ results: [result("deposit one go in have", false)] }))
      expect(input().value).toBe("deposit one go in have")
      // Beside the mic: only the bars and Stop, no words.
      expect(screen.getByTestId("ask-ai-voice-wave").textContent).toBe("")
      expect(document.querySelector("[data-testid='ask-ai-voice-preview']")).toBeNull()
      act(() => FakeRecognition.last.onresult?.({ results: [result("deposit one go in have", true)] }))
      await flush()
      expect(backend.action).toHaveBeenCalledTimes(1)
      expect(input().value).toBe("Deposit 1 GHO in Aave.")
      // Still listening after the phrase is written.
      expect(screen.getByTestId("ask-ai-voice-stop")).toBeTruthy()
      // The next phrase goes in after it as it is heard.
      act(() => FakeRecognition.last.onresult?.({ results: [result("deposit one go in have", true), result("right now", false)] }))
      expect(input().value).toBe("Deposit 1 GHO in Aave. right now")
      backend.action.mockResolvedValue({ text: "right now." })
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-voice-stop")))
      await act(async () => void vi.advanceTimersByTime(2000))
      await flush()
      // The server wrote the phrase after the pause in lower case: it goes on the same sentence.
      expect(input().value).toBe("Deposit 1 GHO in Aave right now.")
      // The first phrase went alone; the second with the text written before it.
      expect((backend.action.mock.calls[0]![1] as { before?: string }).before).toBeUndefined()
      expect((backend.action.mock.calls[1]![1] as { before?: string }).before).toBe("Deposit 1 GHO in Aave.")
      expect(screen.queryByTestId("ask-ai-voice-stop")).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("words heard go in before the person's own text when the caret is there, and the person's edits stay", async () => {
    render(<Harness initial="GHO" />)
    input().setSelectionRange(0, 0)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    act(() => FakeRecognition.last.onresult?.({ results: [result("borrow 20", false)] }))
    expect(input().value).toBe("borrow 20 GHO")
    // The person changes the heard words: theirs now, and the phrase's end does not write them again.
    act(() => fireEvent.change(input(), { target: { value: "borrow 25 GHO" } }))
    act(() => FakeRecognition.last.onresult?.({ results: [result("borrow 20", true)] }))
    expect(input().value).toBe("borrow 25 GHO")
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-voice-stop")))
    expect(input().value).toBe("borrow 25 GHO")
  })

  it("a phrase the server cannot write keeps the browser's words", async () => {
    vi.useFakeTimers()
    try {
      Object.assign(window, { MediaRecorder: FakeMediaRecorder })
      backend.on = true
      backend.action.mockResolvedValue({ error: "Could not hear that. Try again." })
      render(<Harness />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      await act(async () => void vi.advanceTimersByTime(2000))
      act(() => FakeRecognition.last.onresult?.({ results: [result("repay my GHO", true)] }))
      await flush()
      expect(input().value).toBe("Repay my GHO")
    } finally {
      vi.useRealTimers()
    }
  })

  it("without the browser's speech service, a spoken yes the server writes answers the card", async () => {
    vi.useFakeTimers()
    const w = window as unknown as Record<string, unknown>
    delete w.webkitSpeechRecognition
    let level = 200
    class LevelCtx {
      createAnalyser = () => ({ fftSize: 0, getByteTimeDomainData: (d: Uint8Array) => d.fill(level) })
      createMediaStreamSource = () => ({ connect: () => {} })
      close = () => Promise.resolve()
    }
    Object.assign(window, { AudioContext: LevelCtx, MediaRecorder: FakeMediaRecorder })
    w[ASK_AI_PENDING_PROPOSAL] = "borrow:borrow"
    const confirmed = vi.fn()
    window.addEventListener(ASK_AI_VOICE_CONFIRM_EVENT, confirmed)
    try {
      backend.on = true
      backend.action.mockResolvedValue({ text: "Yes." })
      render(<Harness />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      await act(async () => void vi.advanceTimersByTime(1200))
      level = 128
      await act(async () => void vi.advanceTimersByTime(1500))
      await flush()
      expect(backend.action).toHaveBeenCalledTimes(1)
      expect(confirmed).toHaveBeenCalledTimes(1)
      expect(input().value).toBe("")
      expect(screen.queryByTestId("ask-ai-voice-stop")).toBeNull()
    } finally {
      window.removeEventListener(ASK_AI_VOICE_CONFIRM_EVENT, confirmed)
      delete w[ASK_AI_PENDING_PROPOSAL]
      w.webkitSpeechRecognition = FakeRecognition
      vi.useRealTimers()
    }
  })

  it("each phrase of one dictation carries the same session, so the guard counts one recording", async () => {
    vi.useFakeTimers()
    try {
      Object.assign(window, { MediaRecorder: FakeMediaRecorder })
      backend.on = true
      backend.action.mockResolvedValue({ text: "Deposit 1 GHO." })
      render(<Harness />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      await act(async () => void vi.advanceTimersByTime(2000))
      act(() => FakeRecognition.last.onresult?.({ results: [result("deposit one go", true)] }))
      await flush()
      await act(async () => void vi.advanceTimersByTime(2000))
      act(() => FakeRecognition.last.onresult?.({ results: [result("deposit one go", true), result("in earn", true)] }))
      await flush()
      const sessions = backend.action.mock.calls.map((call) => (call[1] as { session?: string }).session)
      expect(sessions).toHaveLength(2)
      expect(sessions[0]).toMatch(/^[A-Za-z0-9_-]{8,64}$/)
      expect(sessions[1]).toBe(sessions[0])
    } finally {
      vi.useRealTimers()
    }
  })

  /** Two phrases with a pause between, then Stop: the server's words for each part in order (the last, cut at the stop, heard nothing), then for the whole. */
  async function twoPhrases(replies: unknown[], initial = "") {
    Object.assign(window, { MediaRecorder: FakeMediaRecorder })
    backend.on = true
    for (const reply of replies) backend.action.mockResolvedValueOnce(reply)
    render(<Harness initial={initial} />)
    input().setSelectionRange(initial.length, initial.length)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    await act(async () => void vi.advanceTimersByTime(2000))
    const heard = [result("what is the borrow rate for usdc", true)]
    act(() => FakeRecognition.last.onresult?.({ results: heard }))
    await flush()
    await act(async () => void vi.advanceTimersByTime(2000))
    heard.push(result("right now", true))
    act(() => FakeRecognition.last.onresult?.({ results: heard }))
    await flush()
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-voice-stop")))
    await act(async () => void vi.advanceTimersByTime(2000))
    await flush()
    await flush()
  }

  it("a dictation cut into two parts finishes as one sentence, written from the whole recording", async () => {
    vi.useFakeTimers()
    try {
      await twoPhrases([{ text: "What is the borrow rate for USDC?" }, { text: "Right now." }, { text: "" }, { text: "What is the borrow rate for USDC right now?" }], "Aave question:")
      expect(input().value).toBe("Aave question: What is the borrow rate for USDC right now?")
      expect(backend.action).toHaveBeenCalledTimes(4)
      // The whole recording goes alone, with the same dictation id.
      const [first, , , whole] = backend.action.mock.calls.map((call) => call[1] as { session?: string; before?: string })
      expect(whole!.before).toBeUndefined()
      expect(whole!.session).toBe(first!.session)
      expect(screen.queryByTestId("ask-ai-voice-stop")).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("a whole recording that cannot be written leaves the parts' words, with no error", async () => {
    vi.useFakeTimers()
    try {
      await twoPhrases([{ text: "What is the borrow rate for USDC?" }, { text: "Right now." }, { text: "" }, { error: "Could not hear that. Try again." }])
      expect(backend.action).toHaveBeenCalledTimes(4)
      expect(input().value).toBe("What is the borrow rate for USDC? Right now.")
      expect(screen.getByTestId("ask-ai-mic").getAttribute("data-voice-error")).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("a recording too long to send at once leaves the parts' words", async () => {
    vi.useFakeTimers()
    // The whole recording (the one recorded in slices) grows past the server's size at once.
    class LongRecorder extends FakeMediaRecorder {
      start(slice?: number) {
        super.start()
        if (slice) this.ondataavailable?.({ data: new Blob([new Uint8Array(WHOLE_MAX_BYTES + 1)]) })
      }
    }
    try {
      Object.assign(window, { MediaRecorder: LongRecorder })
      backend.on = true
      backend.action.mockResolvedValueOnce({ text: "What is the borrow rate for USDC?" })
      backend.action.mockResolvedValueOnce({ text: "right now?" })
      backend.action.mockResolvedValueOnce({ text: "" })
      backend.action.mockResolvedValue({ text: "never asked for" })
      render(<Harness />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      await act(async () => void vi.advanceTimersByTime(2000))
      const heard = [result("what is the borrow rate for usdc", true)]
      act(() => FakeRecognition.last.onresult?.({ results: heard }))
      await flush()
      await act(async () => void vi.advanceTimersByTime(2000))
      heard.push(result("right now", true))
      act(() => FakeRecognition.last.onresult?.({ results: heard }))
      await flush()
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-voice-stop")))
      await act(async () => void vi.advanceTimersByTime(2000))
      await flush()
      await flush()
      // The three parts only (the last, cut at the stop, heard nothing): no whole recording.
      expect(backend.action).toHaveBeenCalledTimes(3)
      // The parts joined: the lower-case phrase goes on the sentence.
      expect(input().value).toBe("What is the borrow rate for USDC right now?")
    } finally {
      vi.useRealTimers()
    }
  })

  it("a pause inside a sentence keeps it one sentence; a new sentence after it keeps its capital", async () => {
    vi.useFakeTimers()
    try {
      Object.assign(window, { MediaRecorder: FakeMediaRecorder })
      backend.on = true
      backend.action.mockResolvedValueOnce({ text: "What is the borrow rate for USDC?" })
      backend.action.mockResolvedValueOnce({ text: "right now?" })
      backend.action.mockResolvedValueOnce({ text: "And for GHO?" })
      render(<Harness />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      await act(async () => void vi.advanceTimersByTime(2000))
      const heard = [result("what is the borrow rate for usdc", true)]
      act(() => FakeRecognition.last.onresult?.({ results: heard }))
      await flush()
      expect(input().value).toBe("What is the borrow rate for USDC?")
      await act(async () => void vi.advanceTimersByTime(2000))
      heard.push(result("right now", true))
      act(() => FakeRecognition.last.onresult?.({ results: heard }))
      await flush()
      expect(input().value).toBe("What is the borrow rate for USDC right now?")
      expect((backend.action.mock.calls[1]![1] as { before?: string }).before).toBe("What is the borrow rate for USDC?")
      await act(async () => void vi.advanceTimersByTime(2000))
      heard.push(result("and for gho", true))
      act(() => FakeRecognition.last.onresult?.({ results: heard }))
      await flush()
      expect(input().value).toBe("What is the borrow rate for USDC right now? And for GHO?")
      expect((backend.action.mock.calls[2]![1] as { before?: string }).before).toBe("What is the borrow rate for USDC right now?")
    } finally {
      vi.useRealTimers()
    }
  })

  it("Send while the server is still writing waits up to 5 s, then sends the browser's words as a sentence", async () => {
    vi.useFakeTimers()
    try {
      Object.assign(window, { MediaRecorder: FakeMediaRecorder })
      backend.on = true
      backend.action.mockReturnValue(new Promise(() => {}))
      const onSend = vi.fn()
      render(<Harness onSend={onSend} />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      await act(async () => void vi.advanceTimersByTime(2000))
      act(() => FakeRecognition.last.onresult?.({ results: [result("repay my GHO", false)] }))
      await act(async () => fireEvent.click(screen.getByTestId("send")))
      await act(async () => void vi.advanceTimersByTime(4500))
      expect(onSend).not.toHaveBeenCalled()
      await act(async () => void vi.advanceTimersByTime(600))
      await flush()
      expect(onSend).toHaveBeenCalledWith("Repay my GHO")
    } finally {
      vi.useRealTimers()
    }
  })

  it("without the browser's speech service, words the server writes after a Send gave up waiting stay out of the box", async () => {
    vi.useFakeTimers()
    const w = window as unknown as Record<string, unknown>
    delete w.webkitSpeechRecognition
    Object.assign(window, { MediaRecorder: FakeMediaRecorder })
    let write: (value: { text: string }) => void = () => {}
    try {
      backend.on = true
      backend.action.mockReturnValue(new Promise((resolve) => (write = resolve)))
      const onSend = vi.fn()
      render(<SendingHarness onSend={onSend} />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      await act(async () => void vi.advanceTimersByTime(1200))
      await act(async () => fireEvent.click(screen.getByTestId("send")))
      await act(async () => void vi.advanceTimersByTime(7000))
      await flush()
      expect(onSend).toHaveBeenCalledTimes(1)
      expect(backend.action).toHaveBeenCalled()
      await act(async () => write({ text: "repay my GHO" }))
      await flush()
      expect(input().value).toBe("")
    } finally {
      w.webkitSpeechRecognition = FakeRecognition
      vi.useRealTimers()
    }
  })

  it("the browser's speech failing as it opens: the recording goes on and Stop waits for the server's words", async () => {
    vi.useFakeTimers()
    try {
      Object.assign(window, { MediaRecorder: FakeMediaRecorder })
      backend.on = true
      backend.action.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({ text: "Show my Umbrella stake." }), 2500)))
      render(<Harness />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      act(() => {
        FakeRecognition.last.onerror?.({ error: "not-allowed" })
        FakeRecognition.last.onend?.()
      })
      await act(async () => void vi.advanceTimersByTime(3000))
      expect(screen.getByTestId("ask-ai-voice-stop")).toBeTruthy()
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-voice-stop")))
      await act(async () => void vi.advanceTimersByTime(3000))
      await flush()
      expect(input().value).toBe("Show my Umbrella stake.")
      expect(screen.getByTestId("ask-ai-mic").getAttribute("data-voice-error")).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("words the server writes after the stop stopped waiting never leave a 'No speech'", async () => {
    vi.useFakeTimers()
    try {
      Object.assign(window, { MediaRecorder: FakeMediaRecorder })
      backend.on = true
      // The browser hears nothing; the server takes longer than the stop waits.
      backend.action.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({ text: "Show my GHO borrow rate." }), 8000)))
      render(<Harness />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      await act(async () => void vi.advanceTimersByTime(2000))
      act(() => {
        FakeRecognition.last.onerror?.({ error: "no-speech" })
        FakeRecognition.last.onend?.()
      })
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-voice-stop")))
      await act(async () => void vi.advanceTimersByTime(6500))
      await flush()
      expect(screen.getByTestId("ask-ai-mic").getAttribute("data-voice-error")).toBeNull()
      await act(async () => void vi.advanceTimersByTime(2000))
      await flush()
      expect(input().value).toBe("Show my GHO borrow rate.")
      expect(screen.getByTestId("ask-ai-mic").getAttribute("data-voice-error")).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("a dictation the server writes nothing for says 'No speech' once it is done, and the next question clears it", async () => {
    vi.useFakeTimers()
    try {
      Object.assign(window, { MediaRecorder: FakeMediaRecorder })
      backend.on = true
      backend.action.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({ text: "" }), 8000)))
      function SentHarness() {
        const [value, setValue] = useState("")
        const voice = useVoiceInput({ value, onChange: setValue })
        return (
          <div>
            {voice.recording ? <AskAIVoiceBar voice={voice} /> : <AskAIVoiceButton voice={voice} />}
            <button data-testid="sent" onClick={() => voice.sent()} />
          </div>
        )
      }
      render(<SentHarness />)
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
      await act(async () => void vi.advanceTimersByTime(2000))
      await act(async () => fireEvent.click(screen.getByTestId("ask-ai-voice-stop")))
      await act(async () => void vi.advanceTimersByTime(6500))
      await flush()
      expect(screen.getByTestId("ask-ai-mic").getAttribute("data-voice-error")).toBeNull()
      await act(async () => void vi.advanceTimersByTime(2000))
      await flush()
      expect(screen.getByTestId("ask-ai-mic").getAttribute("data-voice-error")).toBe("silent")
      act(() => fireEvent.click(screen.getByTestId("sent")))
      expect(screen.getByTestId("ask-ai-mic").getAttribute("data-voice-error")).toBeNull()
    } finally {
      vi.useRealTimers()
    }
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
      expect((screen.getByTestId("input") as HTMLTextAreaElement).value).toBe("Yes")
      expect(w[ASK_AI_PENDING_PROPOSAL]).toBe(true)
    } finally {
      hidden.mockRestore()
      delete w[ASK_AI_PENDING_PROPOSAL]
    }
  })
})

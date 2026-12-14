import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("@/app/lib/settings/app-settings", () => ({ useAppSettings: () => ({ askAiVoice: true }) }))
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({ getSiweConvexClient: () => null }))
vi.mock("@/convex/_generated/api", () => ({ api: { askAIVoice: { transcribe: "transcribe" } } }))

import { AskAIVoiceButton, joinText, transcriptOf, voiceErrorOf } from "../components/ask-ai-voice"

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
    createAnalyser = () => ({ fftSize: 0, frequencyBinCount: 8, getByteFrequencyData: (d: Uint8Array) => d.fill(200) })
    createMediaStreamSource = () => ({ connect: () => {} })
    close = () => Promise.resolve()
  }
  Object.assign(window, { AudioContext: FakeCtx })
})
afterEach(cleanup)

describe("Ask AI voice", () => {
  it("helpers join, read and map errors", () => {
    expect(joinText("hi", "there")).toBe("hi there")
    expect(joinText("", "there")).toBe("there")
    expect(transcriptOf([result("borrow", true), result(" 100 GHO", false)] as never)).toBe("borrow 100 GHO")
    expect(voiceErrorOf("not-allowed")).toBe("blocked")
    expect(voiceErrorOf("no-speech")).toBe("silent")
    expect(voiceErrorOf("aborted")).toBeNull()
  })

  it("shows level bars, writes interim text live and keeps the final text on stop", async () => {
    const onChange = vi.fn()
    render(<AskAIVoiceButton value="hey" onChange={onChange} />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    const rec = FakeRecognition.last
    expect(rec.interimResults).toBe(true)
    expect(rec.continuous).toBe(true)
    expect(screen.getByTestId("ask-ai-mic-bars").children).toHaveLength(5)
    act(() => rec.onresult?.({ results: [result("what is", false)] }))
    expect(onChange).toHaveBeenLastCalledWith("hey what is")
    act(() => rec.onresult?.({ results: [result("what is my health", true)] }))
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    expect(onChange).toHaveBeenLastCalledWith("hey what is my health")
    expect(track.stop).toHaveBeenCalled()
    expect(screen.queryByTestId("ask-ai-mic-bars")).toBeNull()
  })

  it("labels the button when the mic is denied", async () => {
    ;(navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("denied"))
    render(<AskAIVoiceButton value="" onChange={vi.fn()} />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    expect(screen.getByTestId("ask-ai-mic").textContent).toBe("Mic blocked")
  })

  it("labels the button when nothing was said", async () => {
    render(<AskAIVoiceButton value="" onChange={vi.fn()} />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    act(() => {
      FakeRecognition.last.onerror?.({ error: "no-speech" })
      FakeRecognition.last.onend?.()
    })
    expect(screen.getByTestId("ask-ai-mic").textContent).toBe("No speech")
  })
})

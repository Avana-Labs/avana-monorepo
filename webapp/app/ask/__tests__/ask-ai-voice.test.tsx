import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("@/app/lib/settings/app-settings", () => ({ useAppSettings: () => ({ askAiVoice: true }) }))
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({ getSiweConvexClient: () => null }))
vi.mock("@/convex/_generated/api", () => ({ api: { askAIVoice: { transcribe: "transcribe" } } }))

import { useState } from "react"
import { AskAIVoiceBar, AskAIVoiceButton, joinText, transcriptOf, useVoiceInput, voiceErrorOf } from "../components/ask-ai-voice"

function Harness({ initial = "", onSend = vi.fn() }: { initial?: string; onSend?: (t: string) => void }) {
  const [value, setValue] = useState(initial)
  const voice = useVoiceInput({ value, onChange: setValue })
  return (
    <div>
      <textarea data-testid="input" value={value} readOnly />
      {voice.recording ? (
        <>
          <AskAIVoiceBar voice={voice} />
          <button data-testid="send" onClick={async () => onSend(await voice.stop())} />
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

  it("shows the waveform row and writes interim words into the input live, keeping them on stop", async () => {
    render(<Harness initial="hey" />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    const rec = FakeRecognition.last
    expect(rec.interimResults).toBe(true)
    expect(rec.continuous).toBe(true)
    expect(screen.getByTestId("ask-ai-voice-wave").children.length).toBeGreaterThan(20)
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

  it("X discards the spoken words and restores the input", async () => {
    render(<Harness initial="draft" />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    act(() => FakeRecognition.last.onresult?.({ results: [result("never mind", false)] }))
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-voice-cancel")))
    expect((screen.getByTestId("input") as HTMLTextAreaElement).value).toBe("draft")
  })

  it("send stops and hands over the final text", async () => {
    const onSend = vi.fn()
    render(<Harness onSend={onSend} />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    act(() => FakeRecognition.last.onresult?.({ results: [result("supply 5 ETH", true)] }))
    await act(async () => fireEvent.click(screen.getByTestId("send")))
    expect(onSend).toHaveBeenCalledWith("supply 5 ETH")
  })

  it("labels the button when the mic is denied", async () => {
    ;(navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("denied"))
    render(<Harness />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    expect(screen.getByTestId("ask-ai-mic").textContent).toBe("Mic blocked")
  })

  it("labels the button when nothing was said", async () => {
    render(<Harness />)
    await act(async () => fireEvent.click(screen.getByTestId("ask-ai-mic")))
    act(() => {
      FakeRecognition.last.onerror?.({ error: "no-speech" })
      FakeRecognition.last.onend?.()
    })
    expect(screen.getByTestId("ask-ai-mic").textContent).toBe("No speech")
  })
})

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
import { ASK_AI_PENDING_PROPOSAL, AskAIVoiceBar, AskAIVoiceButton, useVoiceInput } from "../components/ask-ai-voice"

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

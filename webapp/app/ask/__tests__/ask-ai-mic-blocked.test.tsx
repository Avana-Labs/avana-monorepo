import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("../ask-ai-convex-boundary", () => ({ askAIBackendClient: () => null, askAIDetachedAction: async () => null }))
vi.mock("@/convex/_generated/api", () => ({ api: { askAIVoice: { transcribe: "transcribe" } } }))

import { AskAIVoiceButton, voiceErrorLabel, type VoiceInput } from "../components/ask-ai-voice"

afterEach(cleanup)

const blocked = { supported: true, recording: false, finishing: false, error: "blocked", wave: [], start: vi.fn() } as unknown as VoiceInput
const t = (text: string) => text

// A blocked mic said "Mic blocked" in a red too faint to read, and kept the box two rows tall.
describe("a blocked mic", () => {
  it("says so in the readable red", () => {
    expect(voiceErrorLabel(t, "blocked")).toBe("Mic blocked")
    expect(voiceErrorLabel(t, "silent")).toBe("No speech")
    expect(voiceErrorLabel(t, null)).toBeNull()
    render(<AskAIVoiceButton voice={blocked} />)
    const mic = screen.getByRole("button", { name: "Mic blocked" })
    expect(screen.getByRole("status")).toHaveTextContent("Mic blocked")
    // The readable red (text-danger), not the faint one.
    expect(mic.className).toContain("text-danger")
    expect(mic.className).not.toContain("text-destructive")
    expect(mic).toHaveTextContent("Mic blocked")
  })

  it("is the crossed mic alone on the one-line input, so the box keeps its one row", () => {
    render(<AskAIVoiceButton voice={blocked} iconOnly />)
    const mic = screen.getByRole("button", { name: "Mic blocked" })
    expect(mic).toHaveTextContent("")
    expect(mic.className).not.toContain("px-3")
  })
})

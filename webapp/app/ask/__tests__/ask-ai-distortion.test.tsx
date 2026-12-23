import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useState } from "react"

/**
 * The cyan wave plays when an action is sent, never for a message (Josue, 23 Dec: "deposit 50 USD into earn" waved
 * before anything ran). A typed "yes" presses the card's send button, which plays it once.
 */
const wave = vi.fn(async () => undefined)
vi.mock("@/app/lib/motion/distortion-wave", () => ({
  playDistortionWave: (...args: unknown[]) => wave(...(args as [])),
  actionWaveSurface: () => null,
  WAVE_REST_CLASS: "wave-rest",
}))
vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }))
vi.mock("next/dynamic", () => ({ default: () => () => null }))
vi.mock("../components/ask-ai-side-panel", () => ({
  ASK_AI_COMPOSE_EVENT: "ask-ai:compose",
  AskAIPositionChip: () => null,
  AskAISettingsMenu: () => null,
}))

import { Composer } from "../components/ask-ai-thread"
import { confirmThroughCard } from "../components/ask-ai-action-proposal"
import { ActionMainButton } from "@/app/components/action-page/action-main-button"

afterEach(() => {
  cleanup()
  wave.mockClear()
})

function Chat({ onSend }: { onSend: (prompt: string) => void }) {
  const [value, setValue] = useState("")
  return <Composer running={false} value={value} onChange={setValue} onSend={onSend} onCancel={() => {}} />
}

describe("Ask AI distortion wave", () => {
  it("plays for no message, an action request included", () => {
    const onSend = vi.fn()
    render(<Chat onSend={onSend} />)
    const box = screen.getByRole("textbox", { name: "Ask Avana a question" })
    for (const text of ["What is my health factor?", "deposit 50 USD into earn", "yes"]) {
      fireEvent.change(box, { target: { value: text } })
      fireEvent.keyDown(box, { key: "Enter" })
    }
    expect(onSend).toHaveBeenCalledTimes(3)
    expect(wave).not.toHaveBeenCalled()
  })

  it("plays once when a typed yes sends the card's action", () => {
    const send = vi.fn()
    render(
      <div data-testid="card">
        <div data-testid="action-review-stage" />
        <ActionMainButton state={{ kind: "ready", label: "Deposit", onClick: send }} hold />
      </div>,
    )
    const stop = confirmThroughCard(() => screen.getByTestId("card"), { tries: 1 })
    stop()
    expect(send).toHaveBeenCalledTimes(1)
    expect(wave).toHaveBeenCalledTimes(1)
  })

  it("plays once when the card's send button is clicked", () => {
    const send = vi.fn()
    render(<ActionMainButton state={{ kind: "ready", label: "Deposit", onClick: send }} hold />)
    fireEvent.click(screen.getByTestId("action-footer-primary"))
    expect(send).toHaveBeenCalledTimes(1)
    expect(wave).toHaveBeenCalledTimes(1)
  })
})

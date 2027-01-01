import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }))
vi.mock("../components/ask-ai-side-panel", () => ({
  ASK_AI_COMPOSE_EVENT: "ask-ai:compose",
  AskAIPositionChip: () => null,
  AskAISettingsMenu: () => null,
}))

import { Composer } from "../components/ask-ai-thread"

afterEach(cleanup)

describe("the question box", () => {
  // Long text ran behind the +, mic and send: their room was padding inside the scrolling box.
  it("keeps the button row's room below the words, not under them", () => {
    render(<Composer running={false} value={"A long question. ".repeat(40)} onChange={() => {}} onSend={() => {}} onCancel={() => {}} />)
    const box = screen.getByRole("textbox", { name: "Ask Avana a question" })
    expect(box.parentElement!.className).toContain("mb-11")
    expect(box.className).not.toContain("pb-11")
  })

  // One line: 7 px above and below the 36 px input inside a 1 px clear edge makes the box 52 px tall.
  it("is a white box with 26 px corners, a soft shadow and no border, 52 px tall on one line", () => {
    render(<Composer running={false} value="" pill onChange={() => {}} onSend={() => {}} onCancel={() => {}} />)
    const box = screen.getByRole("textbox", { name: "Ask Avana a question" })
    const bar = box.closest("[data-slot='composer-bar']")!
    expect(bar).toHaveClass("rounded-[26px]", "bg-background", "border-transparent", "py-[7px]")
    expect(bar.className).toContain("shadow-[0_0_0_1px_rgba(0,0,0,0.04),0_2px_8px_rgba(0,0,0,0.04),0_4px_80px_8px_rgba(0,0,0,0.024)]")
    expect(box).toHaveClass("min-h-9", "placeholder:text-[#8f8f8f]")
  })

  // Stop was a black circle: it is the send button's purple, with the white square.
  it("draws Stop as a purple circle, and Send purple once there is something to send", () => {
    const { rerender } = render(<Composer running value="" onChange={() => {}} onSend={() => {}} onCancel={() => {}} />)
    expect(screen.getByRole("button", { name: "Stop generating" })).toHaveClass("rounded-full", "bg-brand", "text-white")
    rerender(<Composer running={false} value="What is a health factor?" onChange={() => {}} onSend={() => {}} onCancel={() => {}} />)
    const send = screen.getByRole("button", { name: "Send message" })
    expect(send).toBeEnabled()
    expect(send).toHaveClass("bg-brand", "text-white")
    // Empty, it stays as it was: greyed out beside the mic.
    rerender(<Composer running={false} value="" onChange={() => {}} onSend={() => {}} onCancel={() => {}} />)
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled()
  })

  // While an answer is written the box stays as it is: no light round it and no dots over it, only Stop.
  it("runs no light round the box and shows no dots over it while an answer is written", () => {
    render(<Composer running value="" onChange={() => {}} onSend={() => {}} onCancel={() => {}} />)
    const bar = screen.getByRole("textbox", { name: "Ask Avana a question" }).closest("[data-slot='composer-bar']")!
    expect(bar).not.toHaveClass("beam-border")
    expect(bar).not.toHaveAttribute("data-beam")
    expect(screen.queryByTestId("ask-ai-working")).toBeNull()
    expect(screen.getByRole("button", { name: "Stop generating" })).toBeInTheDocument()
  })

  // Arabic was typed left to right.
  it("takes its direction from what is typed", () => {
    render(<Composer running={false} value="ما هو معامل الصحة؟" onChange={() => {}} onSend={() => {}} onCancel={() => {}} />)
    expect(screen.getByRole("textbox", { name: "Ask Avana a question" })).toHaveAttribute("dir", "auto")
  })
})

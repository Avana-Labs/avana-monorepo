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

  // Arabic was typed left to right.
  it("takes its direction from what is typed", () => {
    render(<Composer running={false} value="ما هو معامل الصحة؟" onChange={() => {}} onSend={() => {}} onCancel={() => {}} />)
    expect(screen.getByRole("textbox", { name: "Ask Avana a question" })).toHaveAttribute("dir", "auto")
  })
})

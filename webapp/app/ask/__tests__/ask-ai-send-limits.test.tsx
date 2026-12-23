import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useState } from "react"

vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }))
vi.mock("../components/ask-ai-side-panel", () => ({
  ASK_AI_COMPOSE_EVENT: "ask-ai:compose",
  AskAIPositionChip: () => null,
  AskAISettingsMenu: () => null,
}))

import { Composer, isOverAskAILimit } from "../components/ask-ai-thread"
import { retriesWithOlderShape } from "../ask-ai-page-client"
import { ASK_AI_CONFIG } from "@/convex/lib/askAI/config"

afterEach(cleanup)

function Harness({ initial, onSend }: { initial: string; onSend: (prompt: string) => void }) {
  const [value, setValue] = useState(initial)
  return <Composer running={false} value={value} onChange={setValue} onSend={onSend} onCancel={() => {}} />
}

describe("a message past the storage bound (G1); no 2,000 cap (Josue, 23 Dec 2026)", () => {
  const bound = ASK_AI_CONFIG.maxInputCharacters
  const shown = bound.toLocaleString("en-US")

  it("is a storage bound, not a product limit: far past the old 2,000", () => {
    expect(bound).toBeGreaterThanOrEqual(100_000)
    expect(isOverAskAILimit("a".repeat(20_000))).toBe(false)
  })

  it("counts as the server counts: trimmed", () => {
    expect(isOverAskAILimit("a".repeat(bound))).toBe(false)
    expect(isOverAskAILimit(` ${"a".repeat(bound)}  `)).toBe(false)
    expect(isOverAskAILimit("a".repeat(bound + 1))).toBe(true)
  })

  it("lets a long message be typed and sent: no maxLength on the box", () => {
    const onSend = vi.fn()
    const long = "a".repeat(20_000)
    render(<Harness initial={long} onSend={onSend} />)
    const box = screen.getByRole("textbox", { name: "Ask Avana a question" })
    expect(box).not.toHaveAttribute("maxLength")
    expect(screen.queryByTestId("ask-ai-too-long")).not.toBeInTheDocument()
    fireEvent.keyDown(box, { key: "Enter" })
    expect(onSend).toHaveBeenCalledWith(long)
  })

  it("past the bound stays in the box with a note and Send off, and is never sent", () => {
    const onSend = vi.fn()
    render(<Harness initial={"a".repeat(bound + 500)} onSend={onSend} />)

    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled()
    expect(screen.getByTestId("ask-ai-too-long")).toHaveTextContent(
      `${(bound + 500).toLocaleString("en-US")} / ${shown} · Up to ${shown} characters`,
    )
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Ask Avana a question" }), { key: "Enter" })
    expect(onSend).not.toHaveBeenCalled()
  })

  it("shows no note for a message within the bound", () => {
    render(<Harness initial="How much can I borrow?" onSend={vi.fn()} />)
    expect(screen.queryByTestId("ask-ai-too-long")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled()
  })
})

describe("which refused sends are asked again with an older shape (G1)", () => {
  // What the Convex client throws for the backend's own ConvexError: its message always carries "Server Error".
  const convexError = (data: unknown) =>
    Object.assign(new Error("[CONVEX M(askAI:enqueueTurn)] [Request ID: abc] Server Error\nUncaught ConvexError"), { data })

  it("never asks again when the backend refused the message itself", () => {
    expect(
      retriesWithOlderShape(convexError({ code: "ASK_AI_GENERATION_FAILED", message: "Message must contain 1 to 2000 characters" })),
    ).toBe(false)
    expect(retriesWithOlderShape(convexError({ code: "ASK_AI_RATE_LIMITED", message: "You've used today's 50 Ask AI messages." }))).toBe(false)
    expect(retriesWithOlderShape(convexError({ kind: "RateLimited" }))).toBe(false)
    expect(retriesWithOlderShape(convexError("Thread is archived"))).toBe(false)
  })

  it("asks again for a snapshot over its bounds, which a smaller older shape can pass", () => {
    expect(
      retriesWithOlderShape(
        convexError({ code: "ASK_AI_GENERATION_FAILED", message: "Sandbox snapshot is invalid: markets has too many rows" }),
      ),
    ).toBe(true)
  })

  it("asks again when an older backend's validator rejects a newer field", () => {
    expect(retriesWithOlderShape(new Error("ArgumentValidationError: Object contains extra field `markets`"))).toBe(true)
    // Production hides the validator's words.
    expect(retriesWithOlderShape(new Error("[Request ID: abc] Server Error"))).toBe(true)
    expect(retriesWithOlderShape(new Error("network down"))).toBe(false)
  })
})

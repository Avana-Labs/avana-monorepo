import { cleanup, fireEvent, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

/**
 * The conversation: quotes picked from an answer go first in the
 * question, the bubble shows them muted behind a rule, a long question folds under "Show more", and images sit in a
 * row over the bubble.
 */
vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }))
vi.mock("next/dynamic", () => ({ default: () => () => null }))
vi.mock("../components/ask-ai-side-panel", () => ({
  ASK_AI_COMPOSE_EVENT: "ask-ai:compose",
  AskAIPositionChip: () => null,
  AskAISettingsMenu: () => null,
}))
import { formatAskAIQuotes, splitAskAIQuotes } from "../components/ask-ai-quote"
import { DirectUserMessage } from "../components/ask-ai-thread"
import { ASK_AI_COLUMN_CLASS, ASK_AI_GREETING_CLASS, ASK_AI_WELCOME_CLASS } from "../components/ask-ai-frame"

afterEach(cleanup)

describe("a question's time", () => {
  it("shows on a touch screen when the question is tapped, and goes on the next tap", () => {
    const message = { id: "u1", role: "user", content: [{ type: "text", text: "Borrow 20 GHO" }], createdAt: new Date(2026, 0, 2, 9, 30), attachments: [], metadata: { custom: {} } }
    const { container } = render(<DirectUserMessage message={message as never} />)
    const time = container.querySelector("time")!
    expect(time.className).not.toMatch(/(^|\s)opacity-100(\s|$)/)
    fireEvent.pointerUp(container.firstElementChild!, { pointerType: "touch" })
    expect(time.className).toMatch(/(^|\s)opacity-100(\s|$)/)
    fireEvent.pointerUp(container.firstElementChild!, { pointerType: "touch" })
    expect(time.className).not.toMatch(/(^|\s)opacity-100(\s|$)/)
    // A mouse click is not a tap: hover shows it.
    fireEvent.pointerUp(container.firstElementChild!, { pointerType: "mouse" })
    expect(time.className).not.toMatch(/(^|\s)opacity-100(\s|$)/)
  })
})

describe("the column", () => {
  // From 768 px the question and the input share one 768 px column: no inset of the message's own.
  it("is 768 px inside its sides, and a message adds no inset of its own from 768 px up", () => {
    expect(ASK_AI_COLUMN_CLASS.split(" ")).toEqual(expect.arrayContaining(["max-w-[50rem]", "px-4"]))
    const message = { id: "u1", role: "user", content: [{ type: "text", text: "Borrow 20 GHO" }], createdAt: new Date(2026, 0, 2, 9, 30), attachments: [], metadata: { custom: {} } }
    const { container } = render(<DirectUserMessage message={message as never} />)
    expect(container.firstElementChild).toHaveClass("px-2", "md:px-0")
  })
})

describe("a question's bubble", () => {
  it("is a light purple tint with 22 px corners, 10 by 16 px padding, 16/24 text, at most 70% wide from 768 px", () => {
    const message = { id: "u1", role: "user", content: [{ type: "text", text: "Borrow 20 GHO" }], createdAt: new Date(2026, 0, 2, 9, 30), attachments: [], metadata: { custom: {} } }
    const { getByTestId } = render(<DirectUserMessage message={message as never} />)
    const bubble = getByTestId("ask-ai-user-bubble")
    expect(bubble).toHaveClass("bg-brand-soft", "dark:bg-brand/15", "text-foreground", "rounded-[22px]", "px-4", "py-2.5", "text-base", "leading-6", "md:max-w-[70%]")
    // A phone keeps its wider bubble.
    expect(bubble).toHaveClass("max-w-[85%]")
    expect(bubble).not.toHaveClass("bg-muted")
  })
})

describe("a question in Japanese", () => {
  it("is marked lang=ja, so its kanji and kana take one font; any other is left to the page's language", () => {
    const message = (text: string) => ({ id: "u1", role: "user", content: [{ type: "text", text }], createdAt: new Date(2026, 0, 2, 9, 30), attachments: [], metadata: { custom: {} } })
    const { getByTestId, rerender } = render(<DirectUserMessage message={message("GHOの金利を教えて") as never} />)
    expect(getByTestId("ask-ai-user-text")).toHaveAttribute("lang", "ja")
    rerender(<DirectUserMessage message={message("Borrow 20 GHO") as never} />)
    expect(getByTestId("ask-ai-user-text")).not.toHaveAttribute("lang")
  })
})

describe("a new chat's greeting", () => {
  it("is 24/28.8 in the body's weight, 36 px above the input from 768 px", () => {
    expect(ASK_AI_GREETING_CLASS.split(" ")).toEqual(expect.arrayContaining(["text-[24px]", "leading-[28.8px]", "font-normal"]))
    expect(ASK_AI_WELCOME_CLASS.split(" ")).toContain("md:mb-9")
  })
})

describe("quotes", () => {
  it("go first in the question as > lines and come back out of it", () => {
    const sent = formatAskAIQuotes(["Health factor 1.81\non the ETH loop", "Fee APY 2.4%"], "Why so low?")
    expect(sent).toBe("> Health factor 1.81\n> on the ETH loop\n\n> Fee APY 2.4%\n\nWhy so low?")
    expect(splitAskAIQuotes(sent)).toEqual({ quotes: ["Health factor 1.81\non the ETH loop", "Fee APY 2.4%"], body: "Why so low?" })
    expect(splitAskAIQuotes("No quote here\n> later line")).toEqual({ quotes: [], body: "No quote here\n> later line" })
  })
})

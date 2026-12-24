import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useState } from "react"
import type { ThreadMessage } from "@assistant-ui/react"

/**
 * The conversation as the Claude app shows one (Josue, 23 Dec F22): quotes picked from an answer go first in the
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

import { Composer, DirectUserMessage } from "../components/ask-ai-thread"
import { ASK_AI_QUOTE_EVENT, formatAskAIQuotes, splitAskAIQuotes } from "../components/ask-ai-quote"
import { figureColumns } from "../components/ask-ai-markdown"

afterEach(cleanup)

function userMessage(text: string, images: string[] = []): ThreadMessage {
  return {
    id: "u1",
    role: "user",
    content: [{ type: "text", text }],
    createdAt: new Date(Date.UTC(2026, 11, 23, 18)),
    metadata: { custom: { images } },
  } as unknown as ThreadMessage
}

describe("quotes", () => {
  it("go first in the question as > lines and come back out of it", () => {
    const sent = formatAskAIQuotes(["Health factor 1.81\non the ETH loop", "Fee APY 2.4%"], "Why so low?")
    expect(sent).toBe("> Health factor 1.81\n> on the ETH loop\n\n> Fee APY 2.4%\n\nWhy so low?")
    expect(splitAskAIQuotes(sent)).toEqual({ quotes: ["Health factor 1.81\non the ETH loop", "Fee APY 2.4%"], body: "Why so low?" })
    expect(splitAskAIQuotes("No quote here\n> later line")).toEqual({ quotes: [], body: "No quote here\n> later line" })
  })

  it("a Quote press puts the words in the input, and Send sends them before the question", () => {
    const onSend = vi.fn()
    function Chat() {
      const [value, setValue] = useState("")
      return <Composer running={false} value={value} onChange={setValue} onSend={onSend} onCancel={() => {}} />
    }
    render(<Chat />)
    act(() => {
      window.dispatchEvent(new CustomEvent(ASK_AI_QUOTE_EVENT, { detail: "Borrow APY 4.1%" }))
    })
    expect(screen.getByTestId("ask-ai-quote-tray").textContent).toContain("Borrow APY 4.1%")
    const box = screen.getByRole("textbox", { name: "Ask Avana a question" })
    fireEvent.change(box, { target: { value: "Is that high?" } })
    fireEvent.keyDown(box, { key: "Enter" })
    expect(onSend).toHaveBeenCalledWith("> Borrow APY 4.1%\n\nIs that high?")
    expect(screen.queryByTestId("ask-ai-quote-tray")).toBeNull()
  })

  it("a sent question shows its quote muted behind a rule, then the words", () => {
    render(<DirectUserMessage message={userMessage("> Fee APY 2.4%\n\nWhy?")} />)
    expect(screen.getByTestId("ask-ai-quote").textContent).toBe("Fee APY 2.4%")
    expect(screen.getByTestId("ask-ai-user-text").textContent).toBe("Why?")
  })
})

describe("the question bubble", () => {
  it("folds a long question under Show more, and opens it", () => {
    const spy = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(600)
    render(<DirectUserMessage message={userMessage("word ".repeat(400))} />)
    const toggle = screen.getByTestId("ask-ai-show-more")
    expect(toggle.textContent).toBe("Show more")
    expect(screen.getByTestId("ask-ai-user-text").style.maxHeight).toBe("216px")
    fireEvent.click(toggle)
    expect(toggle.textContent).toBe("Show less")
    expect(screen.getByTestId("ask-ai-user-text").style.maxHeight).toBe("")
    spy.mockRestore()
  })

  it("leaves a short one whole, and sets its images in a row over it", () => {
    render(<DirectUserMessage message={userMessage("Look at these", ["blob:a", "blob:b", "blob:c"])} />)
    expect(screen.queryByTestId("ask-ai-show-more")).toBeNull()
    expect(screen.getByTestId("ask-ai-user-images").querySelectorAll("img")).toHaveLength(3)
    expect(screen.getByTestId("ask-ai-user-bubble").className).not.toContain("border")
  })
})

describe("tables in answers", () => {
  it("set figure columns right and leave words left", () => {
    expect(
      figureColumns(
        [
          ["ETH loop", "1.81", "$12,400", "Open"],
          ["GHO", "2.4%", "—", "Closed"],
        ],
        4,
      ),
    ).toEqual([0, 1])
  })
})

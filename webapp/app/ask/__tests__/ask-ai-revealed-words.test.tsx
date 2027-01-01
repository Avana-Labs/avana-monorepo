import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { createRef } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AskAIRevealedWords, insertedRange } from "../components/ask-ai-revealed-words"

afterEach(cleanup)

describe("dictated words coming into the input", () => {
  it("finds the words a dictation added, wherever the caret was", () => {
    expect(insertedRange("", "what is a health factor")).toEqual({ from: 0, to: 23 })
    expect(insertedRange("deposit", "deposit twenty USDC")).toEqual({ from: 7, to: 19 })
    expect(insertedRange("borrow GHO", "borrow 20 GHO")).toEqual({ from: 7, to: 10 })
    expect(insertedRange("same", "same")).toBeNull()
  })

  it("draws only the new words as coming in, and says when the last one is in", () => {
    const onDone = vi.fn()
    render(
      <AskAIRevealedWords
        reveal={{ text: "deposit twenty USDC", from: 7, to: 19 }}
        inputRef={createRef<HTMLTextAreaElement>()}
        onDone={onDone}
      />,
    )
    const words = screen.getByTestId("ask-ai-revealed-words").querySelectorAll(".ask-ai-word-in")
    expect([...words].map((word) => word.textContent)).toEqual(["twenty", "USDC"])
    expect(screen.getByTestId("ask-ai-revealed-words").textContent).toBe("deposit twenty USDC")
    fireEvent(words[0]!, new Event("animationend", { bubbles: true }))
    expect(onDone).not.toHaveBeenCalled()
    fireEvent(words[1]!, new Event("animationend", { bubbles: true }))
    expect(onDone).toHaveBeenCalledOnce()
  })
})

import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { AskAILoadingBody } from "@/app/ask/components/ask-ai-skeleton"

afterEach(cleanup)

describe("Ask AI loading body", () => {
  it("is a blank main with no skeleton blocks or interim copy", () => {
    const { container } = render(<AskAILoadingBody />)

    expect(screen.getByTestId("ask-ai-loading-body")).toBeEmptyDOMElement()
    expect(container.querySelectorAll(".skeleton-shimmer").length).toBe(0)
    expect(screen.queryByText("Loading conversations")).not.toBeInTheDocument()
  })
})

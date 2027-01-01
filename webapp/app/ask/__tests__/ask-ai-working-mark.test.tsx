import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { AskAIWorkingMark } from "../components/ask-ai-working-mark"

afterEach(cleanup)

describe("Ask AI working mark", () => {
  it("is drawn in the page, with nothing to download, so it shows every time", () => {
    const { container } = render(<AskAIWorkingMark />)
    const mark = screen.getByTestId("ask-ai-working-mark")
    expect(mark.tagName.toLowerCase()).toBe("svg")
    expect(container.querySelector("img, picture, source")).toBeNull()
  })

  it("unfolds the icon's four blades one after another, in the text's colour", () => {
    const { container } = render(<AskAIWorkingMark />)
    const blades = [...container.querySelectorAll("path.ask-mark-blade")] as SVGPathElement[]
    expect(blades).toHaveLength(4)
    expect(blades.map((blade) => blade.style.animationDelay)).toEqual(["0ms", "160ms", "320ms", "480ms"])
    expect(container.querySelector("g")?.getAttribute("fill")).toBe("currentColor")
    expect(screen.getByTestId("ask-ai-working-mark").getAttribute("class")).toContain("text-foreground")
  })
})

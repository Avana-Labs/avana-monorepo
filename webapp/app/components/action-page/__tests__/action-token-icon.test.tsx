import { fireEvent, render } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { ActionTokenIcon } from "../action-token-icon"

describe("ActionTokenIcon", () => {
  it("renders a neutral placeholder (not the clipped 'Ass') when no asset is selected", () => {
    const { container } = render(<ActionTokenIcon symbol="Asset" />)
    expect(container.textContent).not.toContain("Ass")
    expect(container.textContent).toBe("?")
  })

  it("treats an empty symbol as a placeholder", () => {
    const { container } = render(<ActionTokenIcon symbol="" />)
    expect(container.textContent).toBe("?")
  })

  it("still shows a short fallback for a real icon-less token symbol", () => {
    const { container } = render(<ActionTokenIcon symbol="FOOBAR" />)
    expect(container.textContent).toBe("FOO")
  })

  // An icon that fails to load left the pill's icon space empty: its letters take its place.
  it("falls back to the token's letters when its icon fails to load", () => {
    const { container } = render(<ActionTokenIcon symbol="USDC" />)
    const img = container.querySelector("img")
    expect(img).not.toBeNull()
    fireEvent.error(img!)
    expect(container.querySelector("img")).toBeNull()
    expect(container.textContent).toBe("USD")
  })
})

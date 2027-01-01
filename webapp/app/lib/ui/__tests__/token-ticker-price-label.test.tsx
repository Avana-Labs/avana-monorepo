import { describe, expect, it } from "vitest"
import { render } from "@testing-library/react"
import { TickerPriceFlip } from "@/app/lib/ui/token-ticker-price-label"

describe("a list row's token line", () => {
  it("shows the ticker on touch, where there is no hover to flip it to the price", () => {
    const { container } = render(<TickerPriceFlip symbol="cbETH" detail="$1,833.11" />)
    // The first face is the touch line (hidden where a pointer can hover); the hover faces follow it.
    const touch = container.firstElementChild as HTMLElement
    expect(touch.className).toContain("hover:hover")
    expect(touch.textContent).toBe("cbETH")
    expect(container.textContent).toContain("$1,833.11")
  })

  it("shows only the price when the name above is already the ticker", () => {
    const { container } = render(<TickerPriceFlip symbol="GHO" detail="$0.9992" noTicker />)
    expect(container.textContent).toBe("$0.9992")
  })
})

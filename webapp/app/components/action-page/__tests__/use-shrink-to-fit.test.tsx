import { useRef } from "react"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useShrinkToFit } from "../use-fitted-amount"

// Each character 16px wide at the field's 32px: a 10-character amount needs 160px.
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    font: "",
    measureText: (text: string) => ({ width: text.length * 16 }),
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(162)
  // The field's CSS size (its class), read whenever no smaller size is set.
  vi.spyOn(window, "getComputedStyle").mockImplementation(
    (element) =>
      ({
        fontSize: (element as HTMLElement).style.fontSize || "32px",
        fontWeight: "400",
        fontFamily: "Diatype",
        letterSpacing: "0px",
      }) as CSSStyleDeclaration,
  )
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function Field({ value }: { value: string }) {
  const ref = useRef<HTMLInputElement>(null)
  useShrinkToFit(ref, value)
  return <input ref={ref} aria-label="Sell" value={value} readOnly />
}

it("keeps a short amount at the field's own size", () => {
  render(<Field value="1234567890" />)
  expect(screen.getByLabelText("Sell").style.fontSize).toBe("")
})

it("draws a longer amount smaller so every digit stays in view, never under 15px", () => {
  const { rerender } = render(<Field value="12345678901234567890" />)
  // 320px of text in 160px: half the size.
  expect(screen.getByLabelText("Sell").style.fontSize).toBe("16px")
  rerender(<Field value={"9".repeat(80)} />)
  expect(screen.getByLabelText("Sell").style.fontSize).toBe("15px")
})

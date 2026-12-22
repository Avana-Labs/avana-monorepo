import { act, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { formatChartValue } from "@/app/components/charts/format"
import { setActiveCurrency, setActiveLocale } from "@/app/lib/currency/active-rate"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { FIT_MIN_PX, figureForms, fitFigure } from "@/app/lib/ui/stat-value-size"

/** The app typeface at `px`: a tabular digit is ~0.62em, a separator ~0.28em, a letter or symbol ~0.7em. */
const widthAt = (px: number) => (text: string) =>
  [...text].reduce((sum, char) => sum + (/\d/.test(char) ? 0.62 : /[.,\s]/.test(char) ? 0.28 : 0.7), 0) * px

afterEach(() => setActiveLocale("EN"))

describe("figureForms", () => {
  it("drops decimals, then goes compact", () => {
    expect(figureForms("$1,234,567.89")).toEqual(["$1,234,567.89", "$1,234,568", "$1.23M"])
    expect(figureForms("-$1,999,999.60")).toEqual(["-$1,999,999.60", "-$2,000,000", "-$2.00M"])
    expect(figureForms("$48,120.45 (0.87%)")).toEqual(["$48,120.45 (0.87%)", "$48,120 (0.87%)", "$48.12K (0.87%)"])
    expect(figureForms("$999,999.99")).toEqual(["$999,999.99", "$1,000,000", "$1.00M"])
    expect(figureForms("Rp1,610,000,000,000")).toEqual(["Rp1,610,000,000,000", "Rp1.61T"])
    expect(figureForms("24,789.05 USDC")).toEqual(["24,789.05 USDC", "24,789 USDC", "24.79K USDC"])
  })

  it("leaves small, compact, masked and rate figures as they are", () => {
    for (const text of ["$0.00", "$9,999.99", "$1.2M", "••••", "—", "12345.67%", "10.0×", "None", "Dec 2026"]) {
      expect(figureForms(text)).toEqual([text])
    }
  })

  it("reads other languages' separators", () => {
    setActiveLocale("DE")
    expect(figureForms("$1.234.567,89")).toEqual(["$1.234.567,89", "$1.234.568", "$1.23M"])
    setActiveLocale("FR")
    expect(figureForms("$24 888,15")).toEqual(["$24 888,15", "$24 888", "$24.89K"])
  })
})

describe("fitFigure (S7-98: every figure fits its box)", () => {
  // The Portfolio hero's 208px column at 24px, a stat tile in the 1440/768/375 rows at 20px, a phone row's value at 13px.
  const boxes = [
    { name: "hero 1440", box: 208, px: 24 },
    { name: "stat 1440", box: 163, px: 20 },
    { name: "stat 768", box: 142, px: 20 },
    { name: "stat 375", box: 163, px: 20 },
    { name: "row 375", box: 96, px: 13 },
  ]
  for (const currency of ["USD", "CNY", "IDR", "COP"] as const) {
    for (const usd of [10_000_000, 100_000_000]) {
      for (const { name, box, px } of boxes) {
        it(`$${usd / 1e6}M in ${currency} fits the ${name} box`, () => {
          setActiveCurrency(currency)
          const text = formatChartValue("usd", usd)
          const fitted = fitFigure(text, box, px, widthAt(px))
          expect(widthAt(px)(fitted.text) * fitted.scale).toBeLessThanOrEqual(box)
          expect(px * fitted.scale).toBeGreaterThanOrEqual(FIT_MIN_PX)
        })
      }
    }
  }

  it("keeps a figure that fits at full size, and steps the size before it drops digits", () => {
    expect(fitFigure("$224,149.43", 208, 24, widthAt(24))).toEqual({ text: "$224,149.43", scale: 1 })
    expect(fitFigure("$10,000,000.00", 170, 24, widthAt(24))).toEqual({ text: "$10,000,000.00", scale: 0.85 })
  })
})

describe("FitFigure", () => {
  afterEach(() => vi.restoreAllMocks())

  // Portfolio on the run-7 preview (21 Dec 2026): 160 figures, each written to the ruler and read back, were one
  // 580 ms task. A figure already inside its box is read, never measured.
  it("leaves figures that fit as they are, without the ruler or a second draw", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(200)
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(200)
    const ruler = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
    const draws = vi.fn()
    const figures = ["$100,000,000.00", "$48,120.45", "5.44%"]
    await act(async () => {
      render(
        <div style={{ fontSize: 20 }}>
          {figures.map((value) => (
            <FitFigure key={value} value={value} render={(text) => (draws(text), text)} />
          ))}
        </div>,
      )
    })
    for (const value of figures) expect(screen.getByText(value)).not.toHaveAttribute("title")
    expect(ruler).not.toHaveBeenCalled()
    expect(draws.mock.calls.map(([text]) => text)).toEqual(figures)
  })

  it("measures its box and shows the form that fits, the full figure as its title", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(80)
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(194)
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { width: widthAt(20)(this.textContent ?? "") } as DOMRect
    })
    await act(async () => {
      render(<div style={{ fontSize: 20 }}><FitFigure value="$100,000,000.00" /></div>)
    })
    expect(screen.getByText("$100.00M")).toBeInTheDocument()
    expect(screen.getByTitle("$100,000,000.00")).toBeInTheDocument()
  })
})

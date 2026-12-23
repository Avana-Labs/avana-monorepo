import { describe, expect, it } from "vitest"
import { compactBeforeAfter, compactFigure } from "@/app/lib/action-system/compact-before-after"

describe("compactBeforeAfter", () => {
  it("compacts every figure at 10,000 and up, 2 decimals at most below, rounded", () => {
    expect(compactFigure(999.99)).toBe("999.99")
    expect(compactFigure(4_985.123)).toBe("4,985.12")
    expect(compactFigure(25_997.04)).toBe("26.00K")
    expect(compactFigure(24_975.02)).toBe("24.98K")
    expect(compactFigure(999_996)).toBe("1.00M")
    expect(compactFigure(1_234_567)).toBe("1.23M")
    expect(compactFigure(98_765_432)).toBe("98.77M")
    expect(compactFigure(12_500_000)).toBe("12.50M")
  })

  it("writes a token's symbol once at the end, with no dollars", () => {
    expect(compactBeforeAfter("25,997.04 GHO ($25,997)", "26,997.04 GHO ($26,997)")).toEqual({
      before: "26.00K",
      after: "27.00K GHO",
    })
    expect(compactBeforeAfter("156.23 USDT", "0 USDT ($0.00)")).toEqual({ before: "156.23", after: "0.00 USDT" })
    expect(compactBeforeAfter("999.99 USDC", "98,765,432 USDC")).toEqual({ before: "999.99", after: "98.77M USDC" })
  })

  it("keeps dollar rows in dollars, compact", () => {
    expect(compactBeforeAfter("$35,690.12", "$30,710")).toEqual({ before: "$35.69K", after: "$30.71K" })
    expect(compactBeforeAfter("$1,234,567", "$98,765,432")).toEqual({ before: "$1.23M", after: "$98.77M" })
  })

  it("leaves a health factor, a percent or a leverage as it reads", () => {
    expect(compactBeforeAfter("8.80", "1.63")).toEqual({ before: "8.80", after: "1.63" })
    expect(compactBeforeAfter("0%", "40.00%")).toEqual({ before: "0%", after: "40.00%" })
    expect(compactBeforeAfter("1.00x", "3.80x")).toEqual({ before: "1.00x", after: "3.80x" })
  })

  it("shows whole figures when compact ones would misstate the change", () => {
    expect(compactBeforeAfter("20,000 GHO", "19,998.999 GHO")).toEqual({ before: "20,000.00", after: "19,999.00 GHO" })
  })
})

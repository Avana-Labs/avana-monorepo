import { describe, expect, it } from "vitest"
import { compactBeforeAfter, compactFigure } from "@/app/lib/action-system/compact-before-after"

describe("compactFigure", () => {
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
})

describe("compactBeforeAfter", () => {
  it("writes both sides in full, a token's symbol once at the end, with no dollars", () => {
    expect(compactBeforeAfter("25,997.04 GHO ($25,997)", "26,997.04 GHO ($26,997)")).toEqual({
      before: "25,997.04",
      after: "26,997.04 GHO",
    })
    expect(compactBeforeAfter("156.23 USDT", "0 USDT ($0.00)")).toEqual({ before: "156.23", after: "0.00 USDT" })
    expect(compactBeforeAfter("999.99 USDC", "98,765,432 USDC")).toEqual({ before: "999.99", after: "98,765,432.00 USDC" })
  })

  it("never mixes a full figure with a compact one (F4)", () => {
    // "Deposited 0.00 → 24.98K USDC" beside "Deposit 24,975.02 USDC".
    expect(compactBeforeAfter("0 USDC ($0.00)", "24,975.02 USDC ($24,975.02)")).toEqual({ before: "0.00", after: "24,975.02 USDC" })
    // "Wallet balance 25.00K → 23.76K".
    expect(compactBeforeAfter("25,000 USDC", "23,760.48 USDC")).toEqual({ before: "25,000.00", after: "23,760.48 USDC" })
    // "Position exposure $5,555.56 → $14.13K".
    expect(compactBeforeAfter("$5,555.56", "$14,125.3")).toEqual({ before: "$5,555.56", after: "$14,125.30" })
    // An already compact side is written out in full too.
    expect(compactBeforeAfter("$5,555.56", "$14.13K")).toEqual({ before: "$5,555.56", after: "$14,130.00" })
  })

  it("keeps a token's decimals, 2 to 6, the same on both sides", () => {
    expect(compactBeforeAfter("0.0123 WBTC", "0.5 WBTC")).toEqual({ before: "0.0123", after: "0.5000 WBTC" })
    expect(compactBeforeAfter("20,000 GHO", "19,998.999 GHO")).toEqual({ before: "20,000.000", after: "19,998.999 GHO" })
    expect(compactBeforeAfter("1.123456789 WETH", "2 WETH")).toEqual({ before: "1.123457", after: "2.000000 WETH" })
  })

  it("keeps dollar rows in dollars, to the cent", () => {
    expect(compactBeforeAfter("$35,690.12", "$30,710")).toEqual({ before: "$35,690.12", after: "$30,710.00" })
    expect(compactBeforeAfter("$1,234,567", "$98,765,432")).toEqual({ before: "$1,234,567.00", after: "$98,765,432.00" })
    expect(compactBeforeAfter("$10.8249", "$10.83")).toEqual({ before: "$10.82", after: "$10.83" })
  })

  it("leaves a health factor, a percent or a leverage as it reads", () => {
    expect(compactBeforeAfter("8.80", "1.63")).toEqual({ before: "8.80", after: "1.63" })
    expect(compactBeforeAfter("0%", "40.00%")).toEqual({ before: "0%", after: "40.00%" })
    expect(compactBeforeAfter("1.00x", "3.80x")).toEqual({ before: "1.00x", after: "3.80x" })
  })
})

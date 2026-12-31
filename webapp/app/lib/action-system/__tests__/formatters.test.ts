import { describe, expect, it } from "vitest"
import { formatActionAmount, formatActionFeeSummary, formatActionUsd } from "@/app/lib/action-system/formatters"
import { smallTokenFigure } from "@/app/lib/action-system/wallet-flow"

describe("action formatters", () => {
  it("avoids million-scale billion bug seen on borrow hero", () => {
    expect(formatActionUsd(6_885_000_000, { compact: true })).not.toBe("$6885.0M")
  })

  it("moves to the next unit when the rounded figure reaches 1,000 ($1.0M, never $1000.0K)", () => {
    expect(formatActionUsd(999_940, { compact: true })).toBe("$999.94K")
    expect(formatActionUsd(999_995, { compact: true })).toBe("$1.00M")
    expect(formatActionUsd(999_999, { compact: true })).toBe("$1.00M")
    expect(formatActionUsd(1_000_000, { compact: true })).toBe("$1.00M")
    expect(formatActionUsd(999_995_000, { compact: true })).toBe("$1.00B")
  })

  it("fee summary is the action's front-end fee, 10 bps by default", () => {
    expect(formatActionFeeSummary("borrow", 1000)).toBe("~ $1.00")
    expect(formatActionFeeSummary("supply", 100)).toBe("~ $0.10")
    expect(formatActionFeeSummary("supply", 0)).toBe("~ $0.00")
  })
})

describe("a token amount under a hundredth", () => {
  it("never rounds up past what arrived (0.005005 GHO read 0.01 GHO)", () => {
    expect(formatActionAmount(0.005005, "GHO")).toBe("0.005005 GHO")
    expect(formatActionAmount(0.0058, "ETH")).toBe("0.0058 ETH")
    expect(formatActionAmount(0.00999999, "USDC", 4)).toBe("0.0099 USDC")
    expect(formatActionAmount(0.012, "USDC")).toBe("0.01 USDC")
    expect(smallTokenFigure(0.12349, "ETH")).toBe("0.1234 ETH")
  })
})

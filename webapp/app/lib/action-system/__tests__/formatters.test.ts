import { describe, expect, it } from "vitest"
import { formatActionFeeSummary, formatActionUsd } from "@/app/lib/action-system/formatters"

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

  it("fee summary is the action's front-end fee, 10 bps by default (#30, #F1, Q-409)", () => {
    expect(formatActionFeeSummary("borrow", 1000)).toBe("~ $1.00")
    expect(formatActionFeeSummary("supply", 100)).toBe("~ $0.10")
    expect(formatActionFeeSummary("supply", 0)).toBe("~ $0.00")
  })
})

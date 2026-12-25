import { afterEach, describe, expect, it } from "vitest"
import { DEFAULT_FEE_RULES } from "@/convex/lib/fees"
import { formatActionFeeSummary } from "@/app/lib/action-system/formatters"
import { setFrontendFeeRules } from "@/app/lib/fees/front-end-fee"

describe("one honest fee story", () => {
  afterEach(() => {
    setFrontendFeeRules(DEFAULT_FEE_RULES)
  })

  it("states the front-end fee from the fee rules on the action amount (10 bps by default)", () => {
    expect(formatActionFeeSummary("supply", 1000)).toBe("~ $1.00")
    expect(formatActionFeeSummary("borrow", 5000)).toBe("~ $5.00")
    expect(formatActionFeeSummary("supply", 0)).toBe("~ $0.00")
  })

  it("follows the rules from Convex: a per-action rate, an exempt action, fees off", () => {
    setFrontendFeeRules({ ...DEFAULT_FEE_RULES, actionBps: { repay: 20 }, exemptActions: ["withdraw"] })
    expect(formatActionFeeSummary("repay", 1000)).toBe("~ $2.00")
    expect(formatActionFeeSummary("withdraw", 1000)).toBe("~ $0.00")
    setFrontendFeeRules({ ...DEFAULT_FEE_RULES, enabled: false })
    expect(formatActionFeeSummary("supply", 1000)).toBe("~ $0.00")
  })
})

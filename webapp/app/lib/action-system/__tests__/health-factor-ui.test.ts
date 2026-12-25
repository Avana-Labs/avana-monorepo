import { describe, expect, it } from "vitest"
import {
  activeHealthFactorZoneIndex,
  healthFactorStatusLabel,
  parseHealthFactorValue,
} from "@/app/lib/action-system/health-factor-ui"

describe("health factor ui helpers", () => {
  it("parses health factor values and bands them", () => {
    expect(parseHealthFactorValue("4.39")).toBe(4.39)
    expect(parseHealthFactorValue("∞")).toBe(Number.POSITIVE_INFINITY)
    expect(parseHealthFactorValue("3.5K")).toBe(3500)
    expect(parseHealthFactorValue("1.2M")).toBe(1_200_000)
    expect(activeHealthFactorZoneIndex(4.39)).toBe(0)
    expect(activeHealthFactorZoneIndex(Number.POSITIVE_INFINITY)).toBe(0)
    expect(activeHealthFactorZoneIndex(1.6)).toBe(2) // watch
    expect(activeHealthFactorZoneIndex(1.0)).toBe(3) // danger
    expect(healthFactorStatusLabel(3.0).label).toBe("Safe")
    expect(healthFactorStatusLabel(2.0).label).toBe("Moderate")
    expect(healthFactorStatusLabel(1.6).label).toBe("Watch")
    expect(healthFactorStatusLabel(1.05).label).toBe("At risk")
  })
})

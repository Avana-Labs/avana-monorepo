import { describe, expect, it } from "vitest"
import {
  activeHealthFactorZoneIndex,
  healthFactorStatusLabel,
  parseHealthFactorValue,
} from "@/app/lib/action-system/health-factor-ui"
import { HEALTH_BANDS, healthFactorRisk } from "@/app/lib/health/health-factor-bands"

describe("health factor ui helpers", () => {
  it("parses health factor values and bands them", () => {
    expect(parseHealthFactorValue("4.39")).toBe(4.39)
    expect(parseHealthFactorValue("∞")).toBe(Number.POSITIVE_INFINITY)
    expect(parseHealthFactorValue("3.5K")).toBe(3500)
    expect(parseHealthFactorValue("1.2M")).toBe(1_200_000)
    expect(activeHealthFactorZoneIndex(4.39)).toBe(0)
    expect(activeHealthFactorZoneIndex(Number.POSITIVE_INFINITY)).toBe(0)
    expect(activeHealthFactorZoneIndex(1.6)).toBe(1) // moderate: 1.50 and up is no risk
    expect(activeHealthFactorZoneIndex(1.4)).toBe(2) // watch
    expect(activeHealthFactorZoneIndex(1.0)).toBe(3) // danger
    expect(healthFactorStatusLabel(3.0).label).toBe("Safe")
    expect(healthFactorStatusLabel(2.0).label).toBe("Moderate")
    expect(healthFactorStatusLabel(1.6).label).toBe("Moderate")
    expect(healthFactorStatusLabel(1.5).label).toBe("Moderate")
    expect(healthFactorStatusLabel(1.49).label).toBe("Watch")
    expect(healthFactorStatusLabel(1.05).label).toBe("At risk")
  })
})

describe("one risk scale", () => {
  it("Risky starts below 1.50, danger below 1.20, and the bands share those edges", () => {
    expect(healthFactorRisk(Number.POSITIVE_INFINITY)).toBeNull()
    expect(healthFactorRisk(2.6)).toBeNull()
    expect(healthFactorRisk(1.5)).toBeNull()
    expect(healthFactorRisk(1.499)).toBe("warning")
    expect(healthFactorRisk(1.2)).toBe("warning")
    expect(healthFactorRisk(1.19)).toBe("danger")
    expect(HEALTH_BANDS.map((band) => [band.id, band.min])).toEqual([
      ["safe", 2.5],
      ["moderate", 1.5],
      ["watch", 1.2],
      ["danger", 0],
    ])
  })
})

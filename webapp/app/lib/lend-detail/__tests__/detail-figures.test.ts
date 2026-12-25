import { describe, expect, it } from "vitest"
import type { RiskAssessment, RiskModuleFactor } from "@/app/lib/borrow-detail"
import { EMPTY_RISK_ASSESSMENT } from "@/app/lib/detail-page/empty-risk-assessment"
import { alignRiskHubUtilization } from "@/app/lib/lend-detail/detail-base"

const factor = (id: RiskModuleFactor["id"], value: string | null): RiskModuleFactor => ({
  id,
  label: id,
  level: "low",
  value,
  description: "",
})

const withFactors = (...factors: RiskModuleFactor[]): RiskAssessment => ({ ...EMPTY_RISK_ASSESSMENT, factors })

describe("Earn page Hub utilization", () => {
  it("writes the Risk Module's Hub utilization as the page does", () => {
    const risk = alignRiskHubUtilization(withFactors(factor("debtLiquidity", "44.2%"), factor("capacityUsed", "12.3%")), 44.17)
    expect(risk.factors?.find((f) => f.id === "debtLiquidity")?.value).toBe("44.17%")
    // Only the Hub utilization row is rewritten.
    expect(risk.factors?.find((f) => f.id === "capacityUsed")?.value).toBe("12.3%")
  })

  it("keeps a Hub utilization that is a different reading", () => {
    const risk = withFactors(factor("debtLiquidity", "51.0%"))
    expect(alignRiskHubUtilization(risk, 44.17)).toBe(risk)
    const empty = withFactors(factor("debtLiquidity", null))
    expect(alignRiskHubUtilization(empty, 44.17)).toBe(empty)
    expect(alignRiskHubUtilization(EMPTY_RISK_ASSESSMENT, 44.17)).toBe(EMPTY_RISK_ASSESSMENT)
  })
})

import { describe, expect, it } from "vitest"
import {
  RISK_PARAMETER_LABELS,
  normalizeGovernanceParameters,
  withGovernanceParameterView,
} from "../governance-parameters"

describe("risk parameter normalization", () => {
  it("rewrites the IRM five-pack into the four protocol parameters, leaving unknown ones empty", () => {
    const about = withGovernanceParameterView(
      {
        description: "x",
        stats: [],
        history: [{ date: "2025-01-01", title: "Listed", description: "Opened" }],
      },
      [
        { id: "collateralFactor", label: "Collateral factor", value: "63.5%" },
        { id: "optimalUtilization", label: "Optimal utilization", value: "83%" },
        { id: "slopeBelowOptimal", label: "Slope below optimal", value: "5.3%" },
        { id: "slopeAboveOptimal", label: "Slope above optimal", value: "61%" },
        { id: "baseBorrowRate", label: "Base borrow rate", value: "0.42%" },
      ],
    )

    expect(about.governanceParameters?.parameters.map((parameter) => parameter.label)).toEqual(RISK_PARAMETER_LABELS)
    expect(about.governanceParameters?.parameters.map((parameter) => parameter.value)).toEqual(["63.5%", "—", "—", "—"])
  })

  it("keeps the four parameters of a full set and drops the ones shown elsewhere", () => {
    const about = normalizeGovernanceParameters({
      description: "x",
      stats: [],
      history: [],
      governanceParameters: {
        parameters: [
          { id: "collateralFactor", label: "Collateral factor", value: "78.00%" },
          { id: "collateralRisk", label: "Collateral risk", value: "5.00%" },
          { id: "depositCapacity", label: "Deposit capacity", value: "$120.0M" },
          { id: "liquidationPenalty", label: "Liquidation penalty", value: "5.00% - 5.55%" },
          { id: "borrowCapacity", label: "Borrow capacity", value: "$40.0M" },
          { id: "targetHealthFactor", label: "Target health factor", value: "1.28" },
          { id: "liquidationThreshold", label: "Liquidation threshold", value: "83.00%" },
          { id: "oracle", label: "Oracle source", value: "Chainlink" },
        ],
        changelog: [],
      },
    })

    expect(about.parameters.map((parameter) => parameter.label)).toEqual(RISK_PARAMETER_LABELS)
    expect(about.parameters.map((parameter) => parameter.value)).toEqual(["78.00%", "5.00% - 5.55%", "$120.0M", "$40.0M"])
  })

  // 23 Dec: the Sandbox USDC borrow page listed Max LTV, Deposit capacity and Liquidation bonus, a collateral's.
  it("lists a borrowable asset's own parameters on an asset page: borrow cap and reserve factor", () => {
    const about = withGovernanceParameterView(
      {
        description: "x",
        stats: [],
        history: [],
        governanceParameters: {
          parameters: [
            { id: "collateralFactor", label: "Collateral factor", value: "78.00%" },
            { id: "depositCapacity", label: "Deposit capacity", value: "$120.0M" },
            { id: "borrowCapacity", label: "Borrow capacity", value: "$40.0M" },
          ],
          changelog: [],
        },
      },
      [],
      "asset",
      [{ id: "reserveFactor", label: "Reserve Factor", value: "10%" }],
    )
    expect(about.governanceParameters?.parameters.map((p) => [p.label, p.value])).toEqual([
      ["Borrow capacity", "$40.0M"],
      ["Reserve factor", "10%"],
    ])
    // A page normalizing it again keeps the asset's set.
    expect(normalizeGovernanceParameters(about, "asset").parameters.map((p) => p.value)).toEqual(["$40.0M", "10%"])
  })

  it("prefers the rich governance changelog over the thin history, uncapped", () => {
    const changelog = Array.from({ length: 14 }, (_, i) => ({
      id: `chg-${i}`,
      parameter: "Supply cap",
      previous: "$100M",
      current: "$120M",
      date: `2026-0${(i % 9) + 1}-01`,
      source: "Risk parameter review",
      executor: "Governance executor",
      category: "Risk Management",
    }))
    const about = normalizeGovernanceParameters({
      description: "x",
      stats: [],
      history: [{ date: "2026-03-01", title: "Raised LTV", description: "68% → 75%" }],
      governanceParameters: {
        parameters: [{ id: "collateralFactor", label: "Collateral factor", value: "75.00%" }],
        changelog,
      },
    })

    // Rich changelog wins over about.history, and is not capped at 3.
    expect(about.changelog).toHaveLength(14)
    expect(about.changelog[0]?.parameter).toBe("Pledge capacity")
    expect(about.changelog[0]?.category).toBe("Risk Management")
  })

  it("names the liquidation bonus one way in the parameters and the changelog", () => {
    const entry = { previous: "—", current: "5%", date: "2026-03-01", source: "Governance", executor: "Governance executor" }
    const about = normalizeGovernanceParameters({
      description: "x",
      stats: [],
      history: [],
      governanceParameters: {
        parameters: [{ id: "liquidationPenalty", label: "Liquidation penalty", value: "5.00%" }],
        changelog: [
          { id: "a", parameter: "Max liquidation bonus", ...entry },
          { id: "b", parameter: "Liquidation penalty", ...entry },
          { id: "c", parameter: "Collateral factor", ...entry },
        ],
      },
    })

    expect(about.parameters.find((parameter) => parameter.id === "liquidationPenalty")?.label).toBe("Liquidation bonus")
    expect(about.changelog.map((change) => change.parameter)).toEqual([
      "Liquidation bonus",
      "Liquidation bonus",
      "Max LTV",
    ])
  })

  it("falls back to about.history when no rich changelog was seeded", () => {
    const about = normalizeGovernanceParameters({
      description: "x",
      stats: [],
      history: [{ date: "2026-03-01", title: "Raised LTV", description: "68% → 75%" }],
      governanceParameters: {
        parameters: [{ id: "collateralFactor", label: "Collateral factor", value: "75.00%" }],
        changelog: [],
      },
    })

    expect(about.changelog).toHaveLength(1)
    expect(about.changelog[0]?.parameter).toBe("Raised LTV")
    expect(about.changelog[0]?.current).toBe("68% → 75%")
  })
})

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
    // Max LTV is the safe borrow limit: the collateral factor over a health factor of 1.10, rounded down (63.5% → 57.7% → 57%).
    expect(about.governanceParameters?.parameters.map((parameter) => parameter.value)).toEqual(["57%", "—", "—", "—"])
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
    // The lesser of the collateral factor and the liquidation threshold at a health factor of 1.10 (83% / 1.10 = 75%).
    expect(about.parameters.map((parameter) => parameter.value)).toEqual(["75%", "5.00% - 5.55%", "$120.0M", "$40.0M"])
  })

  it("derives the Max LTV once, however many times the page normalizes the list", () => {
    const about = withGovernanceParameterView(
      { description: "x", stats: [], history: [] },
      [
        { id: "collateralFactor", label: "Collateral factor", value: "75.00%" },
        { id: "liquidationThreshold", label: "Liquidation threshold", value: "75.00%" },
      ],
    )
    expect(about.governanceParameters?.parameters[0]).toMatchObject({ label: "Max LTV", value: "68%" })
    expect(normalizeGovernanceParameters(about).parameters[0]).toMatchObject({ label: "Max LTV", value: "68%" })
  })

  // The Sandbox USDC borrow page listed Max LTV, Deposit capacity and Liquidation bonus, a collateral's.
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
      // A collateral factor change states where liquidation starts, not the Max LTV the tables derive from it.
      "Liquidation at",
    ])
  })

  it("names each change by what it changed and keeps its recorded values", () => {
    const entry = { source: "Governance", executor: "Governance executor" }
    const about = (collateralFactorApart: boolean) =>
      normalizeGovernanceParameters(
        {
          description: "x",
          stats: [],
          history: [],
          governanceParameters: {
            parameters: [
              { id: "collateralFactor", label: "Collateral factor", value: "90.00%" },
              { id: "liquidationThreshold", label: "Liquidation threshold", value: "95.00%" },
            ],
            changelog: [
              { id: "a", parameter: "Collateral factor", previous: "88.81%", current: "90.00%", date: "2026-05-01", ...entry },
              { id: "b", parameter: "Max LTV", previous: "—", current: "81%", date: "2026-04-01", ...entry },
              { id: "c", parameter: "Liquidation threshold", previous: "93.00%", current: "95.00%", date: "2026-03-01", ...entry },
              { id: "d", parameter: "Reserve frozen", previous: "Frozen", current: "Active", date: "2025-11-19", ...entry },
            ],
          },
        },
        "collateral",
        [],
        { collateralFactorApart },
      )

    // The Sandbox sets its own liquidation threshold: its collateral factor history reads under its own name.
    const sandbox = about(true)
    expect(sandbox.changelog).toMatchObject([
      { parameter: "Collateral factor", previous: "88.81%", current: "90.00%" },
      { parameter: "Max LTV", previous: "—", current: "81%" },
      { parameter: "Liquidation at", previous: "93.00%", current: "95.00%" },
      { parameter: "Reserve status", previous: "Frozen", current: "Active" },
    ])
    // A second pass over the shown list names it the same way.
    expect(
      normalizeGovernanceParameters({ description: "x", stats: [], history: [], governanceParameters: sandbox }, "collateral", [], {
        collateralFactorApart: true,
      }).changelog,
    ).toEqual(sandbox.changelog)
    // On Aave V4 the collateral factor is where liquidation starts.
    expect(about(false).changelog.map((change) => change.parameter)).toEqual(["Liquidation at", "Max LTV", "Liquidation at", "Reserve status"])
  })
})

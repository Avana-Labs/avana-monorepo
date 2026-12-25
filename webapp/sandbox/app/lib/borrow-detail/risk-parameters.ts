import type { AboutCard, QuickStat } from "@sandbox/app/lib/borrow-detail"
import type { ProtocolParameterRow } from "@sandbox/app/lib/borrow-detail/protocol-parameters"
import { liquidationThresholdPctFromMaxLtvPct } from "@sandbox/app/lib/borrow-system/liquidation-threshold"
import { plainFigure } from "@/app/lib/currency/locale-digits"

type ParameterInput = Pick<ProtocolParameterRow, "id" | "label" | "value"> | Pick<QuickStat, "id" | "label" | "value">
type GovernanceParameters = NonNullable<AboutCard["governanceParameters"]>
type GovernanceParameter = GovernanceParameters["parameters"][number]

const LIQUIDATION_BONUS_LABEL = "Liquidation bonus"
const LIQUIDATION_BONUS_DESCRIPTION =
  "The bonus a liquidator receives. A range runs from the bonus near a health factor of 1.00 up to the max bonus set by governance."

/**
 * Aave V4 `liquidationBonusFactor`: the share of the max liquidation bonus paid near a health factor of 1.00
 * (Avana's sample Spoke config, 50%). The bonus rises from that share to the full max bonus at the max-bonus
 * health factor.
 */
export const LIQUIDATION_BONUS_FACTOR = 0.5

/**
 * The liquidation bonus range for a max bonus governance sets (in %): from `max × bonus factor` up to `max`,
 * as services/convex `liquidationPenaltyRange` formats it.
 */
export function liquidationBonusRange(maxBonusPct: number): string {
  const min = Math.floor(maxBonusPct * LIQUIDATION_BONUS_FACTOR * 100) / 100
  return min === maxBonusPct ? formatPctValue(maxBonusPct) : `${formatPctValue(min)} – ${formatPctValue(maxBonusPct)}`
}

/** The stablecoins a Sandbox pool pairs: a pool of these alone lists the lower max liquidation bonus. */
export const SANDBOX_STABLECOIN_SYMBOLS: ReadonlySet<string> = new Set(["USDC", "USDT", "DAI", "GHO", "FRAX", "CRVUSD", "USDS"])

/** The max liquidation bonus (%) the Sandbox lists for a market of stablecoins alone. */
export const STABLE_MAX_LIQUIDATION_BONUS_PCT = 5
/** The max liquidation bonus (%) the Sandbox lists for every other market. */
export const MAX_LIQUIDATION_BONUS_PCT = 7

/** A Sandbox pool's max liquidation bonus (%), from its tokens: the lower one when every token is a stablecoin. */
export function sandboxPoolMaxLiquidationBonusPct(symbols: readonly string[]): number {
  return symbols.every((symbol) => SANDBOX_STABLECOIN_SYMBOLS.has(symbol.toUpperCase()))
    ? STABLE_MAX_LIQUIDATION_BONUS_PCT
    : MAX_LIQUIDATION_BONUS_PCT
}

/** The health factor a liquidation restores a Borrow market to, from its max LTV (%), as its Risk Parameters list it. */
export function targetHealthFactorFromMaxLtvPct(maxLtvPct: number): number {
  return Math.max(1.1, Math.round((1 / Math.max(0.5, maxLtvPct / 100)) * 100) / 100)
}

/**
 * Canonical Risk Parameters grid (2×4 on desktop, 2-col on mobile).
 * Morpho-aligned set without Hub/Market.
 */
const LEND_RISK_PARAMETERS = [
  {
    id: "collateralFactor",
    label: "Max LTV",
    aliases: ["collateral factor", "max ltv", "ltv"],
    description: "Maximum percentage of an asset's value that can be borrowed against",
    fallback: "75.00%",
  },
  {
    id: "collateralRisk",
    label: "Collateral risk",
    aliases: ["collateral risk", "risk premium"],
    description: "Risk premium adjustment applied to borrows backed by this collateral",
    fallback: "0.00%",
  },
  {
    id: "depositCapacity",
    label: "Deposit capacity",
    aliases: ["deposit capacity", "supply cap"],
    description: "Maximum total deposits allowed before the cap is reached",
    fallback: "$25.0M",
  },
  {
    id: "liquidationPenalty",
    label: LIQUIDATION_BONUS_LABEL,
    aliases: ["liquidation bonus", "liquidation penalty", "max liquidation bonus"],
    description: LIQUIDATION_BONUS_DESCRIPTION,
    fallback: "2.50% – 5.00%",
  },
  {
    id: "borrowCapacity",
    label: "Borrow capacity",
    aliases: ["borrow capacity", "borrow cap"],
    description: "Maximum total borrows allowed before the cap is reached",
    fallback: "$10.0M",
  },
  {
    id: "targetHealthFactor",
    label: "Target health factor",
    aliases: ["target health factor"],
    description: "The ideal health factor to restore during liquidation",
    fallback: "1.25",
  },
  {
    id: "liquidationThreshold",
    label: "Liquidation threshold",
    aliases: ["liquidation threshold"],
    description: "Health factor begins breaking down when collateral value crosses this threshold.",
    fallback: "80.00%",
  },
  {
    id: "oracle",
    label: "Oracle source",
    aliases: ["oracle source", "oracle"],
    description: "Price feed family used by the market risk engine.",
    fallback: "Chainlink",
  },
] as const

export const RISK_PARAMETER_LABELS = LEND_RISK_PARAMETERS.map((spec) => spec.label)

function isIrmLabel(label: string) {
  const normalized = label.trim().toLowerCase()
  return (
    normalized.includes("optimal utilization") ||
    normalized.includes("optimal utilisation") ||
    normalized.includes("slope below") ||
    normalized.includes("slope above") ||
    normalized.includes("base borrow")
  )
}

function parsePct(value: string) {
  const numeric = Number.parseFloat(plainFigure(value).replace(/[^0-9.-]/g, ""))
  return Number.isFinite(numeric) ? numeric : null
}

function formatPctValue(value: number, digits = 2) {
  return `${value.toFixed(digits)}%`
}

/** A single Governance value is the max bonus; a range is shown as given. */
function formatPenaltyRange(value: string) {
  if (/\d\s*[-–]\s*\d/.test(value)) return value
  const pct = parsePct(value)
  if (pct == null) return value
  return liquidationBonusRange(pct)
}

function sourceFor(title: string, index: number) {
  const normalized = title.toLowerCase()
  if (normalized.includes("deploy")) return "Deployment"
  if (normalized.includes("list") || normalized.includes("onboard")) return "Market onboarding"
  if (normalized.includes("review") || normalized.includes("refresh")) return "Risk parameter review"
  return index === 0 ? "Latest update" : "Protocol note"
}

function pickParameter(
  spec: (typeof LEND_RISK_PARAMETERS)[number],
  byId: Map<string, GovernanceParameter>,
  byLabel: Map<string, GovernanceParameter>,
): GovernanceParameter {
  const found = byId.get(spec.id) ?? spec.aliases.map((alias) => byId.get(alias) ?? byLabel.get(alias)).find(Boolean)
  if (found?.value && !isIrmLabel(found.label)) {
    return {
      id: spec.id,
      label: spec.label,
      value: found.value,
      description: found.description ?? spec.description,
      href: found.href,
      status: found.status,
    }
  }
  return {
    id: spec.id,
    label: spec.label,
    value: spec.fallback,
    description: spec.description,
  }
}

function findIndex(id: (typeof LEND_RISK_PARAMETERS)[number]["id"]) {
  return LEND_RISK_PARAMETERS.findIndex((spec) => spec.id === id)
}

/** Always eight Morpho-aligned risk parameters. Drops IRM rows and fills any gaps. */
export function normalizeGovernanceParameters(about: AboutCard): GovernanceParameters {
  const incoming = about.governanceParameters?.parameters ?? []
  const usable = incoming.filter((parameter) => !isIrmLabel(parameter.label))
  const byId = new Map(usable.map((parameter) => [parameter.id, parameter]))
  const byLabel = new Map(usable.map((parameter) => [parameter.label.trim().toLowerCase(), parameter]))

  // Older builders still emit `ltv` / `supplyCap` ids — index those too.
  for (const parameter of usable) {
    if (parameter.id === "ltv") byId.set("collateralFactor", parameter)
    if (parameter.id === "supplyCap") byId.set("depositCapacity", parameter)
    if (parameter.id === "borrowCap") byId.set("borrowCapacity", parameter)
    if (parameter.id === "liquidationBonus") byId.set("liquidationPenalty", parameter)
  }

  const parameters = LEND_RISK_PARAMETERS.map((spec) => pickParameter(spec, byId, byLabel))

  const cfIndex = findIndex("collateralFactor")
  const ltIndex = findIndex("liquidationThreshold")
  const riskIndex = findIndex("collateralRisk")
  const hfIndex = findIndex("targetHealthFactor")
  const penaltyIndex = findIndex("liquidationPenalty")

  const cf = parsePct(parameters[cfIndex]?.value ?? "")
  const ltSpec = LEND_RISK_PARAMETERS[ltIndex]!
  if (cf != null && parameters[ltIndex]?.value === ltSpec.fallback) {
    parameters[ltIndex] = {
      ...parameters[ltIndex]!,
      value: formatPctValue(Math.round(liquidationThresholdPctFromMaxLtvPct(cf) * 10) / 10),
    }
  }

  const lt = parsePct(parameters[ltIndex]?.value ?? "")
  const riskSpec = LEND_RISK_PARAMETERS[riskIndex]!
  if (cf != null && lt != null && parameters[riskIndex]?.value === riskSpec.fallback) {
    parameters[riskIndex] = {
      ...parameters[riskIndex]!,
      value: formatPctValue(Math.max(0, Math.round((lt - cf) * 100) / 100)),
    }
  }

  const hfSpec = LEND_RISK_PARAMETERS[hfIndex]!
  if (cf != null && parameters[hfIndex]?.value === hfSpec.fallback) {
    const target = Math.max(1.1, Math.round((1 / Math.max(0.5, cf / 100)) * 100) / 100)
    parameters[hfIndex] = {
      ...parameters[hfIndex]!,
      value: target.toFixed(2),
    }
  }

  if (parameters[penaltyIndex]) {
    parameters[penaltyIndex] = {
      ...parameters[penaltyIndex]!,
      value: formatPenaltyRange(parameters[penaltyIndex]!.value),
    }
  }

  // The rich governance changelog (Convex `parameterChanges`, or the mock fallback):
  // real previous → current transitions with source/executor/category. This is the
  // authoritative changelog and drives the paginated detail table.
  const fromGovernance = about.governanceParameters?.changelog.filter((entry) => !isIrmLabel(entry.parameter)) ?? []

  // Last-resort fallback: the thin `about.history` timeline (title + description only,
  // no real transitions). Used when no rich changelog was seeded.
  const fromHistory = about.history.map((entry, index) => ({
    id: `${entry.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${index}`,
    parameter: entry.title,
    previous: "—",
    current: entry.description ?? "Updated",
    date: entry.date,
    source: sourceFor(entry.title, index),
    executor: entry.title.toLowerCase().includes("deploy") ? "Deployment executor" : "Governance executor",
  }))

  return {
    parameters,
    changelog: fromGovernance.length > 0 ? fromGovernance : fromHistory,
  }
}

export function withGovernanceParameterView(about: AboutCard, parameters: readonly ParameterInput[] = []): AboutCard {
  if (about.governanceParameters?.parameters.length) {
    return { ...about, governanceParameters: normalizeGovernanceParameters(about) }
  }

  const seeded: AboutCard = {
    ...about,
    governanceParameters: {
      parameters: parameters
        .filter((parameter) => !isIrmLabel(parameter.label))
        .map((parameter) => ({
          id: parameter.id,
          label: parameter.label,
          value: parameter.value,
        })),
      changelog: [],
    },
  }

  return { ...about, governanceParameters: normalizeGovernanceParameters(seeded) }
}

/** Build the canonical eight-parameter Risk Parameters set for mock/Convex seeders. */
export function buildRiskParameterSet(input: {
  collateralFactorPct: number
  liquidationThresholdPct?: number
  depositCapacityLabel: string
  borrowCapacityLabel: string
  liquidationPenaltyPct: number
  oracle?: string
  collateralFactorDescription?: string
}): GovernanceParameter[] {
  const cf = input.collateralFactorPct
  const lt = input.liquidationThresholdPct ?? Math.round(liquidationThresholdPctFromMaxLtvPct(cf) * 10) / 10
  const collateralRisk = Math.max(0, Math.round((lt - cf) * 100) / 100)
  const targetHf = targetHealthFactorFromMaxLtvPct(cf)

  return [
    {
      id: "collateralFactor",
      label: "Max LTV",
      value: formatPctValue(cf),
      description:
        input.collateralFactorDescription ?? "Maximum percentage of an asset's value that can be borrowed against",
    },
    {
      id: "collateralRisk",
      label: "Collateral risk",
      value: formatPctValue(collateralRisk),
      description: "Risk premium adjustment applied to borrows backed by this collateral",
    },
    {
      id: "depositCapacity",
      label: "Deposit capacity",
      value: input.depositCapacityLabel,
      description: "Maximum total deposits allowed before the cap is reached",
    },
    {
      id: "liquidationPenalty",
      label: LIQUIDATION_BONUS_LABEL,
      // The Governance value is the max bonus, the top of the range.
      value: liquidationBonusRange(input.liquidationPenaltyPct),
      description: LIQUIDATION_BONUS_DESCRIPTION,
    },
    {
      id: "borrowCapacity",
      label: "Borrow capacity",
      value: input.borrowCapacityLabel,
      description: "Maximum total borrows allowed before the cap is reached",
    },
    {
      id: "targetHealthFactor",
      label: "Target health factor",
      value: targetHf.toFixed(2),
      description: "The ideal health factor to restore during liquidation",
    },
    {
      id: "liquidationThreshold",
      label: "Liquidation threshold",
      value: formatPctValue(lt),
      description: "Health factor begins breaking down when collateral value crosses this threshold.",
    },
    {
      id: "oracle",
      label: "Oracle source",
      value: input.oracle ?? "Chainlink",
      description: "Price feed family used by the market risk engine.",
    },
  ]
}

/**
 * LP collateral is liquidated at the engine's threshold (collateral factor + the fixed spread,
 * see liquidation-threshold.ts), which the Borrow list shows as "LT". The seeded governance row
 * carried collateral factor + 5, so the detail page read 70% where the list and the engine used
 * 75%. Rewrite that row from the collateral factor so every Borrow surface shows one threshold.
 */
export function withEngineLiquidationThreshold(about: AboutCard): AboutCard {
  const parameters = about.governanceParameters?.parameters
  if (!parameters?.length) return about
  const cf = parsePct(parameters.find((parameter) => parameter.id === "collateralFactor")?.value ?? "")
  if (cf == null) return about
  const lt = formatPctValue(Math.round(liquidationThresholdPctFromMaxLtvPct(cf) * 10) / 10)
  return {
    ...about,
    governanceParameters: {
      ...about.governanceParameters!,
      parameters: parameters.map((parameter) =>
        parameter.id === "liquidationThreshold" ? { ...parameter, value: lt } : parameter,
      ),
    },
  }
}

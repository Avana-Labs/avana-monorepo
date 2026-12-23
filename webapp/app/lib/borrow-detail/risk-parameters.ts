import type { AboutCard, QuickStat } from "@/app/lib/borrow-detail"
import type { ProtocolParameterRow } from "@/app/lib/borrow-detail/protocol-parameters"

type ParameterInput = Pick<ProtocolParameterRow, "id" | "label" | "value"> | Pick<QuickStat, "id" | "label" | "value">
type GovernanceParameters = NonNullable<AboutCard["governanceParameters"]>
type GovernanceParameter = GovernanceParameters["parameters"][number]

/** The liquidation bonus's one display name; the older names services report map to it. */
export const LIQUIDATION_BONUS_LABEL = "Liquidation bonus"
const LIQUIDATION_BONUS_ALIASES = new Set(["liquidation penalty", "liquidation bonus", "max liquidation bonus"])

/** The collateral factor's one display name, as every list, card and action summary says it (22 Dec QA). */
export const MAX_LTV_LABEL = "Max LTV"
const MAX_LTV_ALIASES = new Set(["collateral factor", "max ltv", "ltv", "cf"])

/**
 * A parameter name as the page shows it: the liquidation bonus and the Max LTV under their one names, any other name as
 * reported.
 */
/** A pool page's name for its cap. */
function pledgeName(name: string, set: GovernanceParameterSet): string {
  return set === "collateral" && /^(deposit capacity|supply cap)$/i.test(name.trim()) ? "Pledge capacity" : name
}

export function canonicalParameterName(name: string): string {
  const key = name.trim().toLowerCase()
  if (LIQUIDATION_BONUS_ALIASES.has(key)) return LIQUIDATION_BONUS_LABEL
  return MAX_LTV_ALIASES.has(key) ? MAX_LTV_LABEL : name
}

/**
 * Canonical Protocol Parameters: the four a user acts on. The collateral risk premium (Risk Module), the
 * oracle (Oracle Configuration) and the liquidation threshold (equal to the collateral factor in Aave V4)
 * show elsewhere, so they are not repeated here.
 */
const LEND_RISK_PARAMETERS = [
  {
    id: "collateralFactor",
    label: MAX_LTV_LABEL,
    aliases: ["collateral factor", "max ltv", "ltv"],
    description: "Maximum percentage of an asset's value that can be borrowed against",
    fallback: "—",
  },
  {
    // One name on every surface (Protocol Parameters, Governance Activity, Collateral bands): Aave V4's liquidation
    // bonus. A range runs from the bonus near a health factor of 1.00 up to the max bonus governance sets.
    id: "liquidationPenalty",
    label: LIQUIDATION_BONUS_LABEL,
    aliases: ["liquidation bonus", "liquidation penalty", "max liquidation bonus"],
    description:
      "The bonus a liquidator receives. A range runs from the bonus near a health factor of 1.00 up to the max bonus set by governance.",
    fallback: "—",
  },
  {
    id: "depositCapacity",
    label: "Deposit capacity",
    aliases: ["deposit capacity", "supply cap"],
    description: "Maximum total deposits allowed before the cap is reached",
    fallback: "—",
  },
  {
    id: "borrowCapacity",
    label: "Borrow capacity",
    aliases: ["borrow capacity", "borrow cap"],
    description: "Maximum total borrows allowed before the cap is reached",
    fallback: "—",
  },
] as const

/** The labels a pool page shows: its cap is what can be pledged. */
export const RISK_PARAMETER_LABELS = LEND_RISK_PARAMETERS.map((spec) => (spec.label === "Deposit capacity" ? "Pledge capacity" : spec.label))

/**
 * A Borrow asset page's own parameters: what borrowing the asset is bound by (its borrow cap and the Hub's reserve
 * factor), not a collateral's Max LTV, deposit capacity or liquidation bonus (23 Dec: the USDC borrow page listed
 * those). Its rate model has its own card.
 */
const ASSET_RISK_PARAMETERS = [
  LEND_RISK_PARAMETERS[3],
  {
    id: "reserveFactor",
    label: "Reserve factor",
    aliases: ["reserve factor"],
    description: "The reserve factor accrues a protocol safety buffer from borrower interest.",
    fallback: "—",
  },
] as const

/** Which parameters a page lists: a collateral's four, or a borrowable asset's own. */
export type GovernanceParameterSet = "collateral" | "asset"

type ParameterSpec = {
  readonly id: string
  readonly label: string
  readonly aliases: readonly string[]
  readonly description: string
  readonly fallback: string
}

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

function sourceFor(title: string, index: number) {
  const normalized = title.toLowerCase()
  if (normalized.includes("deploy")) return "Deployment"
  if (normalized.includes("list") || normalized.includes("onboard")) return "Market onboarding"
  if (normalized.includes("review") || normalized.includes("refresh")) return "Risk parameter review"
  return index === 0 ? "Latest update" : "Protocol note"
}

function pickParameter(
  spec: ParameterSpec,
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

/**
 * Always the page's protocol parameters, in order: a collateral's four, or a borrowable asset's own (`set`). Drops IRM
 * rows and fills any gaps; `extra` fills a parameter the about card lacks (the asset's reserve factor from its stats).
 */
export function normalizeGovernanceParameters(
  about: AboutCard,
  set: GovernanceParameterSet = "collateral",
  extra: readonly ParameterInput[] = [],
): GovernanceParameters {
  const incoming = [
    ...(about.governanceParameters?.parameters ?? []),
    ...extra.map((parameter) => ({ id: parameter.id, label: parameter.label, value: parameter.value })),
  ]
  const usable = incoming.filter((parameter) => !isIrmLabel(parameter.label))
  // The about card's own row wins over an `extra` one of the same id or name.
  const byId = new Map([...usable].reverse().map((parameter) => [parameter.id, parameter]))
  const byLabel = new Map([...usable].reverse().map((parameter) => [parameter.label.trim().toLowerCase(), parameter]))

  // Legacy builders still emit `ltv` / `supplyCap` ids — index those too.
  for (const parameter of usable) {
    if (parameter.id === "ltv") byId.set("collateralFactor", parameter)
    if (parameter.id === "supplyCap") byId.set("depositCapacity", parameter)
    if (parameter.id === "borrowCap") byId.set("borrowCapacity", parameter)
    if (parameter.id === "liquidationBonus") byId.set("liquidationPenalty", parameter)
  }

  const specs: readonly ParameterSpec[] = set === "asset" ? ASSET_RISK_PARAMETERS : LEND_RISK_PARAMETERS
  // A pool page's cap is what can be pledged: "Pledge capacity", never "Deposit capacity" (23 Dec review, repeat).
  const pledge = set === "collateral"
  const parameters = specs
    .map((spec) => pickParameter(spec, byId, byLabel))
    .map((parameter) => (pledge && parameter.label === "Deposit capacity" ? { ...parameter, label: "Pledge capacity", description: "Maximum total pledged collateral allowed before the cap is reached" } : parameter))

  // The rich governance changelog (services/convex `parameterChanges`):
  // real previous → current transitions with source/executor/category. This is the
  // authoritative changelog and drives the paginated detail table.
  const fromGovernance =
    about.governanceParameters?.changelog
      .filter((entry) => !isIrmLabel(entry.parameter))
      .map((entry) => ({ ...entry, parameter: pledgeName(canonicalParameterName(entry.parameter), set) })) ?? []

  // Last-resort fallback: the thin `about.history` timeline (title + description only,
  // no real transitions). Used when no rich changelog was seeded.
  const fromHistory = about.history.map((entry, index) => ({
    id: `${entry.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${index}`,
    parameter: canonicalParameterName(entry.title),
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

export function withGovernanceParameterView(
  about: AboutCard,
  parameters: readonly ParameterInput[] = [],
  set: GovernanceParameterSet = "collateral",
  extra: readonly ParameterInput[] = [],
): AboutCard {
  if (about.governanceParameters?.parameters.length) {
    return { ...about, governanceParameters: normalizeGovernanceParameters(about, set, extra) }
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

  return { ...about, governanceParameters: normalizeGovernanceParameters(seeded, set, extra) }
}

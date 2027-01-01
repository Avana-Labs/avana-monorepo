import type { AboutCard, QuickStat } from "@/app/lib/borrow-detail"
import type { ProtocolParameterRow } from "@/app/lib/borrow-detail/protocol-parameters"
import { formatMaxLtvPct } from "@/app/lib/borrow-market-rows"
import { plainFigure } from "@/app/lib/currency/locale-digits"
import { compactFigure } from "@/app/lib/action-system/compact-before-after"
import { reserveChangeName } from "@/app/lib/detail-page/governance-display"
import { LIQUIDATION_BONUS_HELP } from "./metric-help"
import { BORROW_CAP_STAT } from "./pool-key-stats"
import {
  LIQUIDATION_THRESHOLD_CAP_PCT,
  liquidationThresholdPctFromMaxLtvPct as sandboxLiquidationThresholdPct,
} from "@sandbox/app/lib/borrow-system/liquidation-threshold"

type ParameterInput = Pick<ProtocolParameterRow, "id" | "label" | "value"> | Pick<QuickStat, "id" | "label" | "value">
type GovernanceParameters = NonNullable<AboutCard["governanceParameters"]>
type GovernanceParameter = GovernanceParameters["parameters"][number]

/** The liquidation bonus's one display name; the older names services report map to it. */
export const LIQUIDATION_BONUS_LABEL = "Liquidation bonus"
const LIQUIDATION_BONUS_ALIASES = new Set(["liquidation penalty", "liquidation bonus", "max liquidation bonus"])

export const MAX_LTV_LABEL = "Max LTV"
/** The collateral factor's name in a changelog: its value is where liquidation starts, not the Max LTV the tables show. */
export const LIQUIDATION_AT_LABEL = "Liquidation at"
const MAX_LTV_ALIASES = new Set(["collateral factor", "max ltv", "ltv", "cf"])

const percentOf = (value: string | undefined): number | null => {
  if (!value || !/%/.test(value)) return null
  const numeric = Number.parseFloat(plainFigure(value).replace(/[^0-9.-]/g, ""))
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null
}

/** The Max LTV a parameter list shows from its collateral factor and liquidation threshold ("75.00%" → "68%"). */
export function maxLtvParameterValue(collateralFactor: string | undefined, liquidationThreshold?: string): string | undefined {
  const cf = percentOf(collateralFactor)
  return cf == null ? collateralFactor : formatMaxLtvPct(cf, percentOf(liquidationThreshold) ?? cf)
}

/** A parameter name as the page shows it: the liquidation bonus and the Max LTV under their one names, any other name as reported. */
function pledgeName(name: string, set: GovernanceParameterSet): string {
  return set === "collateral" && /^(deposit capacity|supply cap)$/i.test(name.trim()) ? "Pledge capacity" : name
}

export function canonicalParameterName(name: string): string {
  const key = name.trim().toLowerCase()
  if (LIQUIDATION_BONUS_ALIASES.has(key)) return LIQUIDATION_BONUS_LABEL
  return MAX_LTV_ALIASES.has(key) ? MAX_LTV_LABEL : name
}

const COLLATERAL_FACTOR_ALIASES = new Set(["collateral factor", "cf"])
const COLLATERAL_FACTOR_LABEL = "Collateral factor"

/** Options for a network whose collateral factor is not where liquidation starts (the Sandbox sets a liquidation threshold of its own). */
export type GovernanceNaming = { collateralFactorApart?: boolean }

/**
 * A changelog row under the name of what it changed: a liquidation threshold reads "Liquidation at", a Max LTV "Max LTV",
 * and a collateral factor "Liquidation at" where it is the liquidation line (Aave V4), else "Collateral factor".
 */
function changelogParameterName(name: string, naming: GovernanceNaming): string {
  const key = name.trim().toLowerCase()
  if (key === "liquidation threshold") return LIQUIDATION_AT_LABEL
  if (COLLATERAL_FACTOR_ALIASES.has(key)) return naming.collateralFactorApart ? COLLATERAL_FACTOR_LABEL : LIQUIDATION_AT_LABEL
  return reserveChangeName(canonicalParameterName(name))
}

/** The collateral risk premium (Risk Module), the oracle (Oracle Configuration) and the liquidation threshold (equal to the collateral factor in Aave V4) show elsewhere, so they are not repeated here. */
const LEND_RISK_PARAMETERS = [
  {
    id: "collateralFactor",
    label: MAX_LTV_LABEL,
    aliases: ["collateral factor", "max ltv", "ltv"],
    description: "Maximum percentage of an asset's value that can be borrowed against.",
    fallback: "—",
  },
  {
    // One name on every surface (Protocol Parameters, Governance Activity, Collateral bands): Aave V4's liquidation bonus.
    id: "liquidationPenalty",
    label: LIQUIDATION_BONUS_LABEL,
    aliases: ["liquidation bonus", "liquidation penalty", "max liquidation bonus"],
    description: LIQUIDATION_BONUS_HELP,
    fallback: "—",
  },
  {
    id: "depositCapacity",
    label: "Deposit capacity",
    aliases: ["deposit capacity", "supply cap"],
    description: "Maximum total deposits allowed before the cap is reached.",
    fallback: "—",
  },
  {
    id: "borrowCapacity",
    label: "Borrow capacity",
    aliases: ["borrow capacity", "borrow cap"],
    description: "Maximum total borrows allowed before the cap is reached.",
    fallback: "—",
  },
] as const

/** A cap in Key Statistics, in the compact form of the dollar figures beside it: "10,000,000 USDC" reads "10.00M USDC" next to "$9.99M". */
export function compactCapacityValue(value: string): string {
  const match = plainFigure(value.trim()).match(/^(\d+(?:\.\d+)?)\s+(\S+)$/)
  if (!match) return value
  const amount = Number(match[1])
  return Number.isFinite(amount) && amount >= 10_000 ? `${compactFigure(amount)} ${match[2]}` : value
}

export const RISK_PARAMETER_LABELS = LEND_RISK_PARAMETERS.map((spec) => (spec.label === "Deposit capacity" ? "Pledge capacity" : spec.label))

/** A Borrow asset page's own parameters: what borrowing the asset is bound by (its borrow cap and the Hub's reserve factor), not a collateral's Max LTV, deposit capacity or liquidation bonus (the USDC borrow page listed those). */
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
      // The page's own explanation, never the one a source reports: a term reads the same everywhere on the page.
      description: spec.description,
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

type ChangelogEntry = GovernanceParameters["changelog"][number]

const newestFirst = (a: ChangelogEntry, b: ChangelogEntry) => (b.at ?? 0) - (a.at ?? 0) || b.date.localeCompare(a.date)

/**
 * The Sandbox's liquidation line follows its collateral factor (10 points above it, capped): its recorded "Liquidation
 * threshold" changes move by the same step, so the newest reads where the page says liquidation starts ("Liquidation
 * at 86.50%"), never an older line beside it. `shown` and `recorded` are the same changes in the same order.
 */
function sandboxLiquidationOnPageScale(
  shown: ChangelogEntry[],
  recorded: readonly ChangelogEntry[],
  naming: GovernanceNaming,
): ChangelogEntry[] {
  if (!naming.collateralFactorApart) return shown
  const fresh = (name: Set<string> | string) => (entry: ChangelogEntry) => {
    const key = entry.parameter.trim().toLowerCase()
    return !entry.onPageScale && (typeof name === "string" ? key === name : name.has(key))
  }
  const factor = percentOf(recorded.filter(fresh(COLLATERAL_FACTOR_ALIASES)).sort(newestFirst)[0]?.current)
  const thresholds = recorded.filter(fresh("liquidation threshold"))
  const newest = percentOf([...thresholds].sort(newestFirst)[0]?.current)
  if (factor == null || newest == null) return shown
  const step = sandboxLiquidationThresholdPct(factor) - newest
  const moved = (value: string) => {
    const pct = percentOf(value)
    return pct == null ? value : `${Math.min(Math.max(pct + step, 0), LIQUIDATION_THRESHOLD_CAP_PCT).toFixed(2)}%`
  }
  return shown.map((entry, index) =>
    thresholds.includes(recorded[index]!)
      ? { ...entry, previous: moved(entry.previous), current: moved(entry.current), onPageScale: true }
      : entry,
  )
}

export function normalizeGovernanceParameters(
  about: AboutCard,
  set: GovernanceParameterSet = "collateral",
  extra: readonly ParameterInput[] = [],
  naming: GovernanceNaming = {},
): GovernanceParameters {
  const incoming = [
    ...(about.governanceParameters?.parameters ?? []),
    ...extra.map((parameter) => ({ id: parameter.id, label: parameter.label, value: parameter.value })),
  ]
  const usable = incoming.filter((parameter) => !isIrmLabel(parameter.label))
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
  // A pool page's cap is what can be pledged: "Pledge capacity", never "Deposit capacity" (repeat).
  const pledge = set === "collateral"
  // Max LTV from the collateral factor, once: a list normalized before carries it under "maxLtv".
  const derivedMaxLtv = byId.get("maxLtv")
  const threshold = byId.get("liquidationThreshold") ?? byLabel.get("liquidation threshold") ?? byLabel.get("liquidation at")
  const parameters = specs
    .map((spec) => pickParameter(spec, byId, byLabel))
    .map((parameter) =>
      parameter.id !== "collateralFactor"
        ? parameter
        : { ...parameter, id: "maxLtv", value: derivedMaxLtv?.value ?? maxLtvParameterValue(parameter.value, threshold?.value) ?? parameter.value },
    )
    .map((parameter) => (pledge && parameter.label === "Deposit capacity" ? { ...parameter, label: "Pledge capacity", description: "Maximum total pledged collateral allowed before the cap is reached." } : parameter))
    // The pool's borrow cap reads as Key Statistics explains it.
    .map((parameter) => (pledge && parameter.id === "borrowCapacity" ? { ...parameter, description: BORROW_CAP_STAT.tooltip } : parameter))

  // The rich governance changelog (services/convex `parameterChanges`): real previous → current transitions with source/executor/category. This is the authoritative changelog and drives the paginated detail table.
  const recorded = about.governanceParameters?.changelog.filter((entry) => !isIrmLabel(entry.parameter)) ?? []
  const fromGovernance = sandboxLiquidationOnPageScale(
    recorded.map((entry) => {
        // Already shown (a page normalizes the list twice): a collateral factor is never divided by 1.10 again (75% → 68% → 61%).
        if (entry.onPageScale) return entry
        const parameter = pledgeName(changelogParameterName(entry.parameter, naming), set)
        // A chain listing records its ltv, the collateral factor, as "Max LTV", and the Sandbox's collateral factor
        // changes are its Max LTV's: both show the borrow limit the page shows (76.50% reads "69%", as Max LTV does).
        const listed = parameter === MAX_LTV_LABEL && !naming.collateralFactorApart
        const sandboxFactor = naming.collateralFactorApart && COLLATERAL_FACTOR_ALIASES.has(entry.parameter.trim().toLowerCase())
        const shown = (value: string) => maxLtvParameterValue(value) ?? value
        return listed || sandboxFactor
          ? { ...entry, parameter: MAX_LTV_LABEL, previous: shown(entry.previous), current: shown(entry.current), onPageScale: true }
          : { ...entry, parameter }
    }),
    recorded,
    naming,
  )

  const fromHistory = about.history.map((entry, index) => ({
    id: `${entry.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${index}`,
    parameter: changelogParameterName(entry.title, naming),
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
  naming: GovernanceNaming = {},
): AboutCard {
  if (about.governanceParameters?.parameters.length) {
    return { ...about, governanceParameters: normalizeGovernanceParameters(about, set, extra, naming) }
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

  return { ...about, governanceParameters: normalizeGovernanceParameters(seeded, set, extra, naming) }
}

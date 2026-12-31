import { aaveNumber, aaveObject, aavePlainText, aaveRows, type AaveObject } from "@/convex/lib/askAI/aaveMcp"
import { ASK_AI_AMOUNT_MASK, type AskAIFinancialResult } from "./ask-ai-financial-result-card"
import { formatActionUsd } from "@/app/lib/action-system/formatters"
import { formatPercent, formatTokenAmount } from "@/app/lib/format"
import { formatNumber } from "@/app/lib/currency/format"
import { formatCompactUsd } from "@/app/lib/borrow-market-rows"
import { compactUnit } from "@/app/lib/compact-unit"
import { getCompactNumbers } from "@/app/lib/currency/active-rate"

const number = (value: unknown, suffix = "") => {
  const n = aaveNumber(value)
  return n === undefined ? "Unavailable" : `${formatNumber(n, { maximumFractionDigits: 4 })}${suffix}`
}
const dollars = (value: unknown) => {
  const n = aaveNumber(value)
  return n === undefined ? "Unavailable" : formatActionUsd(n, { exact: true })
}
const pct = (value: unknown) => {
  const n = aaveNumber(value)
  return n === undefined ? "Unavailable" : formatPercent(n)
}
const tokens = (value: unknown) => {
  const n = aaveNumber(value)
  return n === undefined ? "Unavailable" : formatTokenAmount(n)
}
const bool = (value: unknown) => (value === true ? "Yes" : value === false ? "No" : "Unavailable")
const compactDollars = (value: unknown) => {
  const n = aaveNumber(value)
  return n === undefined ? "Unavailable" : formatCompactUsd(n)
}
/** A vote count as the app's other large figures read: compact ("383.24K AAVE"), or whole when compact numbers are off. */
const votes = (value: unknown) => {
  const n = aaveNumber(value)
  if (n === undefined) return "Unavailable"
  const unit = getCompactNumbers() ? compactUnit(Math.abs(n), 2) : null
  const figure = unit
    ? `${formatNumber(n / unit.divisor, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${unit.suffix}`
    : formatNumber(Math.round(n), { maximumFractionDigits: 0 })
  return `${figure} AAVE`
}
const capitalized =(word: string) => word.charAt(0).toUpperCase() + word.slice(1)

const metricNames: Record<string, string> = {
  suppliedUsd: "Deposits",
  borrowedUsd: "Borrowed",
  supplyCapUsd: "Deposit cap",
  borrowCapUsd: "Borrow cap",
  utilizationPct: "Utilization",
  totalSuppliedUsd: "Deposits",
  totalCollateralUsd: "Collateral",
  totalDebtUsd: "Debt",
  netWorthUsd: "Net worth",
  netApyPct: "Net APY",
  healthFactor: "Health factor",
  lowestHealthFactor: "Lowest health factor",
  totalBorrowsUsd: "Borrows",
  totalSupplyBalanceUsd: "Deposit balance",
  totalBorrowBalanceUsd: "Borrow balance",
  collateralValueUsd: "Collateral",
  debtValueUsd: "Debt",
  healthFactorAfter: "Health factor after",
  healthFactorBefore: "Health factor before",
  maxLtvPct: "Max LTV",
  liquidationThresholdPct: "Liquidation threshold",
}

function metricsIn(
  value: unknown,
  prefix = "",
  depth = 0,
  money: (value: unknown) => string = dollars,
): AskAIFinancialResult["metrics"] {
  if (depth > 5) return []
  if (Array.isArray(value))
    return value
      .slice(0, 12)
      .flatMap((row, index) =>
        metricsIn(
          row,
          `${prefix} ${aavePlainText(aaveObject(row).marketName ?? aaveObject(row).name, 60) || index + 1}`,
          depth + 1,
          money,
        ),
      )
  return Object.entries(aaveObject(value))
    .flatMap(([key, item]) => {
      const label = metricNames[key]
      if (label && aaveNumber(item) !== undefined)
        return [
          {
            label: `${prefix} ${label}`.trim(),
            value: key.endsWith("Usd") ? money(item) : key.endsWith("Pct") ? pct(item) : number(item),
          },
        ]
      return item && typeof item === "object" ? metricsIn(item, `${prefix} ${key}`.trim(), depth + 1, money) : []
    })
    .slice(0, 30)
}

export function buildAaveCard(
  kind: string,
  payload: unknown,
  { hideAmounts = false }: { hideAmounts?: boolean } = {},
): AskAIFinancialResult | null {
  const ownMoney = (value: unknown) => (hideAmounts && dollars(value) !== "Unavailable" ? ASK_AI_AMOUNT_MASK : dollars(value))
  const ownTokens = (value: unknown) => (hideAmounts && tokens(value) !== "Unavailable" ? ASK_AI_AMOUNT_MASK : tokens(value))
  const p = aaveObject(payload)
  if (p.walletRequired || p.status === "unavailable" || p.status === "needs_market") return null
  const data = aaveObject(p.data)
  const base = { asOf: aaveNumber(p.asOf), freshness: "fresh" as const }
  if (kind === "aave_reserve") {
    return {
      ...base,
      kind: "market",
      title: `${aavePlainText(data.symbol, 32)} · Aave reserve (live)`,
      // A figure Aave did not give is left out, never printed as "Unavailable".
      metrics: [
        { label: "Market", value: aavePlainText(data.marketName ?? data.spoke, 100) || "Aave" },
        { label: "Chain", value: number(data.chainId) },
        { label: "Deposit APY", value: pct(data.supplyApyPct) },
        { label: "Borrow APY", value: pct(data.borrowApyPct) },
        { label: "Max LTV", value: pct(data.maxLtvPct) },
        {
          label: data.collateralFactorPct !== undefined ? "Collateral factor (v4)" : "Liquidation threshold",
          value: pct(data.liquidationThresholdPct ?? data.collateralFactorPct),
        },
        { label: "Deposit cap (tokens)", value: tokens(aaveObject(data.supplyCap).value ?? data.supplyCap) },
        { label: "Borrow cap (tokens)", value: tokens(aaveObject(data.borrowCap).value ?? data.borrowCap) },
        {
          label: data.liquidityFeePct !== undefined ? "Liquidity fee (v4)" : "Reserve factor",
          value: pct(data.reserveFactorPct ?? data.liquidityFeePct),
        },
        { label: "Decimals", value: number(data.decimals) },
      ].filter((metric) => metric.value !== "Unavailable"),
      badges: aaveRows(data.eModes)
        .slice(0, 6)
        .map((mode) => `eMode: ${aavePlainText(mode.label, 80)}`),
    }
  }
  if (kind === "aave_governance") {
    const proposals = Array.isArray(data.proposals) ? aaveRows(data.proposals) : [aaveObject(data.proposal ?? data)]
    return {
      ...base,
      kind: "market",
      title: "Aave governance (live)",
      metrics: [],
      // The votes first, each figure with its unit, as other cards' second lines read ("Deposits $1.00M / Utilization 53.29%").
      columns: ["Proposal", "Status", "For", "Against", "Quorum", "Quorum met"],
      rows: proposals
        .filter((proposal) => proposal.proposalId)
        .map((proposal) => ({
          id: String(proposal.proposalId),
          cells: [
            `#${proposal.proposalId} ${aavePlainText(proposal.title, 200)}`,
            capitalized(aavePlainText(proposal.state, 30)),
            votes(proposal.votesFor),
            votes(proposal.votesAgainst),
            votes(proposal.quorum),
            bool(proposal.quorumMet),
          ],
        })),
    }
  }
  if (kind === "aave_positions") {
    const metrics = metricsIn(data.summary, "Aave on-chain", 0, ownMoney)
    const totals = aaveObject(aaveObject(data.avana).totals)
    for (const [key, label] of [
      ["lendUsd", "Lend"],
      ["borrowUsd", "Borrow balance"],
    ]) {
      if (aaveNumber(totals[key]) !== undefined) metrics.push({ label: `Avana ${label}`, value: ownMoney(totals[key]) })
    }
    return metrics.length
      ? {
          ...base,
          kind: "portfolio",
          title: data.avana ? "Your Aave vs Avana" : "Your Aave positions (on-chain)",
          metrics,
        }
      : null
  }
  if (kind === "aave_rewards") {
    const rewards: Array<{ symbol: string; amount: unknown; usd: unknown; chain: unknown }> = []
    const collect = (value: unknown, chain: unknown, depth = 0) => {
      if (depth > 7) return
      if (Array.isArray(value)) {
        value.forEach((row) => collect(row, chain, depth + 1))
        return
      }
      const row = aaveObject(value)
      const amount = aaveObject(row.amount)
      const currency = aaveObject(row.currency ?? row.token)
      if (currency.symbol && (amount.usd !== undefined || amount.amount !== undefined)) {
        rewards.push({
          symbol: aavePlainText(currency.symbol, 32),
          amount: aaveObject(amount.amount).value ?? amount.value,
          usd: amount.usd,
          chain: row.chainId ?? currency.chainId ?? chain,
        })
        return
      }
      Object.values(row)
        .filter((item) => item && typeof item === "object")
        .forEach((item) => collect(item, row.chainId ?? chain, depth + 1))
    }
    collect(data, undefined)
    if (!rewards.length) return null
    return {
      ...base,
      kind: "portfolio",
      title: "Aave claimable rewards",
      metrics: [],
      columns: ["Reward", "Amount", "Value", "Chain"],
      rows: rewards.slice(0, 30).map((row, index) => ({
        id: String(index),
        cells: [row.symbol, ownTokens(row.amount), ownMoney(row.usd), number(row.chain)],
      })),
    }
  }
  if (kind === "aave_emode") {
    const categories: AaveObject[] = []
    const collect = (value: unknown, depth = 0) => {
      if (depth > 5) return
      if (Array.isArray(value)) {
        value.forEach((row) => collect(row, depth + 1))
        return
      }
      const row = aaveObject(value)
      if (row.categoryId !== undefined) {
        categories.push(row)
        return
      }
      Object.values(row).forEach((item) => {
        if (item && typeof item === "object") collect(item, depth + 1)
      })
    }
    collect(p.data)
    return {
      ...base,
      kind: "market",
      title: "Aave eMode categories (live)",
      metrics: [],
      columns: ["eMode", "Max LTV", "Liquidation threshold"],
      rows: categories.slice(0, 20).map((row, i) => ({
        id: String(i),
        cells: [aavePlainText(row.label ?? row.name, 100), pct(row.maxLtvPct), pct(row.liquidationThresholdPct)],
      })),
    }
  }
  if (kind === "aave_hubs") {
    // One row per hub, never a flat list of every hub's every figure. A reply that writes its own table keeps it, and
    // this card then stays out (a card with rows never repeats the reply's table).
    const hubs = (Array.isArray(p.data) ? aaveRows(p.data) : aaveRows(data.hubs)).filter(
      (row) => aaveNumber(row.suppliedUsd) !== undefined || aaveNumber(row.borrowedUsd) !== undefined,
    )
    if (hubs.length) {
      return {
        ...base,
        kind: "market",
        title: "Aave v4 hubs (live)",
        metrics: [],
        columns: ["Hub", "Deposits", "Borrowed", "Utilization"],
        rows: hubs.slice(0, 20).map((row, i) => ({
          id: String(i),
          cells: [
            aavePlainText(row.name ?? row.marketName, 80) || `Hub ${i + 1}`,
            compactDollars(row.suppliedUsd),
            compactDollars(row.borrowedUsd),
            pct(row.utilizationPct),
          ],
        })),
      }
    }
  }
  const metrics = metricsIn(p.data, "", 0, kind === "aave_preview" ? ownMoney : compactDollars)
  return metrics.length
    ? {
        ...base,
        kind: "position_risk",
        title: kind === "aave_preview" ? "Aave simulation (on-chain, read-only)" : "Aave v4 hubs (live)",
        metrics,
      }
    : null
}

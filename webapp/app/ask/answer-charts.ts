/**
 * The extra chart types an answer can carry (pie, area, radar, scatter). Every figure comes from a read the answer was
 * written from (its saved financial results, visual or price widget), never from the reply's words: the question only
 * picks which chart is drawn.
 */
export type AskAIAnswerChart =
  | { kind: "pie"; title: string; slices: { label: string; value: number }[]; hideAmounts?: boolean }
  | { kind: "area"; title: string; points: { t?: number; v: number }[]; unit: "usd" | "pct"; from: "price" | "visual" }
  | { kind: "scatter"; title: string; points: { label: string; x: number; y: number }[] }
  | { kind: "radar"; title: string; axes: AskAIRadarAxis[]; series: { label: string; values: (number | null)[] }[] }

export type AskAIRadarAxis = "APY" | "Size" | "Max LTV" | "Utilization"

type Saved = {
  financialResults?: Array<{ kind?: string; payload: unknown }>
  visual?: { kind?: string; label?: string; points?: number[]; timestamps?: number[] }
  widgets?: Array<{ type?: string; metric?: string; series?: Array<{ symbol?: string; points?: { t: number; v: number }[] }> }>
}

const PIE = /\b(?:pie|split|allocations?|allocated|breakdown|break(?:s)? down|mix|distribution|spread|diversif\w*)\b/i
const AREA = /\barea\b/i
// "Against" alone is how people borrow ("borrow GHO against my LP"), never a chart request.
const SCATTER = /\b(?:scatter|plot|versus|vs)\b|\brisk[- ](?:and|to)[- ](?:return|reward)\b/i
const RADAR = /\b(?:radar|spider|side[- ]by[- ]side|strengths?)\b/i

const asObject = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? (value as Record<string, unknown>) : {})
const finite = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null)
const first = (...values: unknown[]): number | null => {
  for (const value of values) {
    const number = finite(value)
    if (number !== null) return number
  }
  return null
}

/** The portfolio's parts by product, as the holdings card and the Portfolio count them: only the ones above zero. */
export function portfolioSlices(payload: unknown): { label: string; value: number }[] {
  const totals = asObject(asObject(payload).totals)
  const parts: Array<[string, number | null]> = [
    ["Earn", first(totals.lendNetValueUsd, totals.lendNetUsd, totals.lendUsd)],
    ["Borrow", first(totals.borrowNetValueUsd, totals.borrowNetUsd, totals.borrowUsd)],
    ["Leverage", first(totals.loopNetValueUsd)],
    ["Umbrella", first(totals.umbrellaNetValueUsd)],
    ["Wallet", first(totals.liquidNetValueUsd, totals.liquidNetUsd, totals.liquidUsd)],
  ]
  return parts.flatMap(([label, value]) => (value !== null && value > 0.005 ? [{ label, value }] : []))
}

type MarketPoint = { label: string; apy: number | null; size: number | null; ltv: number | null; utilization: number | null }

const PRODUCT_OF_SCOPE: Record<string, string> = { lend: "earn", multiply: "loop", asset: "borrow" }
const productOf = (row: Record<string, unknown>) =>
  typeof row.kind === "string" ? row.kind : typeof row.scope === "string" ? (PRODUCT_OF_SCOPE[row.scope] ?? row.scope) : "other"

/** A market's size as its page gives it: an Earn or Leverage market's deposits, never what is still available to borrow. */
function marketSize(row: Record<string, unknown>): number | null {
  const product = productOf(row)
  if (product === "earn") return first(row.suppliedUsd, row.tvlUsd)
  if (product === "loop") return first(row.suppliedUsd)
  return first(row.suppliedUsd, row.pledgedUsd, row.tvlUsd)
}

/** A market read's rows, each with the figures it holds: the page's rows first, else the providers'. The page's rows are of one product, the first one's, so a chart never sets a borrow APY beside a deposit APY. */
export function marketPoints(payload: unknown): MarketPoint[] {
  const p = asObject(payload)
  const pageRows = (Array.isArray(p.markets) ? p.markets : []).map(asObject)
  const lead = pageRows.find((row) => first(row.netApyPct, row.supplyApyPct, row.borrowApyPct, row.apyPct) !== null)
  const own = pageRows
    .filter((row) => !lead || productOf(row) === productOf(lead))
    .map((row) => ({
      label: String(row.name ?? row.symbol ?? row.slug ?? ""),
      apy: first(row.netApyPct, row.supplyApyPct, row.borrowApyPct, row.apyPct),
      size: marketSize(row),
      ltv: first(row.maxLtvPct),
      utilization: first(row.utilizationPct),
    }))
  const providers = (Array.isArray(p.providerData) ? p.providerData : []).map(asObject).flatMap((entry) => {
    if (entry.kind === "token_price") return []
    const data = asObject(entry.data)
    return [
      {
        label: String(data.symbol ?? data.pool ?? data.market ?? ""),
        apy: first(data.apyPct, data.supplyApyPct, data.borrowApyPct),
        size: first(data.tvlUsd, data.liquidityUsd, data.totalSupplyUsd),
        ltv: first(data.maxLtvPct),
        utilization: first(data.utilizationPct),
      },
    ]
  })
  const rows = own.some((row) => row.apy !== null) ? own : providers
  const seen = new Set<string>()
  return rows.filter((row) => {
    if (!row.label || seen.has(row.label)) return false
    seen.add(row.label)
    return true
  })
}

const RADAR_AXES: Array<[AskAIRadarAxis, keyof MarketPoint]> = [
  ["APY", "apy"],
  ["Size", "size"],
  ["Max LTV", "ltv"],
  ["Utilization", "utilization"],
]

/** The charts a saved answer carries for its question, none when the question asks for none or the reads lack the figures. */
export function answerChartsFor(question: string | undefined, saved: Saved | undefined, { hideAmounts = false } = {}): AskAIAnswerChart[] {
  const asked = question ?? ""
  if (!asked || !saved) return []
  const charts: AskAIAnswerChart[] = []
  const results = saved.financialResults ?? []
  const portfolio = results.find((entry) => entry.kind === "portfolio")
  if (portfolio && PIE.test(asked)) {
    const slices = portfolioSlices(portfolio.payload)
    if (slices.length >= 2) charts.push({ kind: "pie", title: "Portfolio split", slices, ...(hideAmounts ? { hideAmounts: true } : {}) })
  }
  const markets = results.filter((entry) => entry.kind === "market" || entry.kind === "pool").flatMap((entry) => marketPoints(entry.payload))
  if (RADAR.test(asked)) {
    const compared = markets.slice(0, 3)
    const axes = RADAR_AXES.filter(([, key]) => compared.every((row) => row[key] !== null))
    if (compared.length >= 2 && axes.length >= 3)
      charts.push({
        kind: "radar",
        title: "Market comparison",
        axes: axes.map(([axis]) => axis),
        series: compared.map((row) => ({ label: row.label, values: axes.map(([, key]) => row[key] as number) })),
      })
  } else if (SCATTER.test(asked)) {
    const points = markets.flatMap((row) => (row.apy !== null && row.size !== null && row.size > 0 ? [{ label: row.label, x: row.size, y: row.apy }] : []))
    if (points.length >= 3) charts.push({ kind: "scatter", title: "APY and size", points })
  }
  if (AREA.test(asked)) {
    const widget = saved.widgets?.find((entry) => entry.type === "price_chart")
    const series = widget?.series?.[0]
    const utilization = widget?.metric === "utilization"
    const visual = saved.visual
    if (series?.points && series.points.length >= 2)
      charts.push({
        kind: "area",
        title: `${series.symbol ?? ""} ${utilization ? "utilization" : "price"}`.trim(),
        points: series.points.map((point) => ({ t: point.t, v: point.v })),
        unit: utilization ? "pct" : "usd",
        from: "price",
      })
    // A read's sparkline without dates is its own price card already: an area chart of it has no time to show.
    else if (visual?.points && visual.points.length >= 2 && visual.timestamps?.length === visual.points.length)
      charts.push({
        kind: "area",
        title: visual.label ?? "",
        points: visual.points.map((v, index) => ({ v, ...(visual.timestamps?.[index] !== undefined ? { t: visual.timestamps[index] } : {}) })),
        unit: visual.kind === "aave_apy" ? "pct" : "usd",
        from: "visual",
      })
  }
  return charts
}

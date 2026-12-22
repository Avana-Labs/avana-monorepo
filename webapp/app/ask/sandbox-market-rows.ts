import type { LoopMarket } from "@/app/lib/loop-system/types"
import { SANDBOX_SNAPSHOT_LIMITS, type SandboxSnapshot } from "@/convex/lib/askAI/sandboxSnapshot"

/** One Sandbox market as Ask AI is sent it: a Borrow Spoke's asset, an Earn Hub asset or a Loop market. */
export type SandboxMarketRow = NonNullable<SandboxSnapshot["markets"]>[number]

/** The fields of the Sandbox market list (`markets:listMarketSnapshots`) these rows read. */
type ListRow = {
  scope?: string
  slug?: string
  symbol?: string
  spokeId?: string
  venueLabel?: string
  borrowAprPct?: number
  supplyApyPct?: number
  suppliedUsd?: number
  borrowedUsd?: number
  availableUsd?: number
  utilizationPct?: number
}

/** The Loop Spoke each Loop tab borrows through (the Sandbox ledger's names). */
const LOOP_SPOKES: Record<string, string> = {
  stable: "Uniswap v4 Loop Stable",
  "blue-chip": "Uniswap v4 Loop Blue-Chip",
  smart: "Uniswap v4 Loop Smart",
}

/** The token families a question names loosely: "BTC" asks about WBTC, "ETH" about WETH. */
const FAMILIES = [
  ["eth", "weth", "steth", "wsteth", "reth", "weeth", "cbeth"],
  ["btc", "wbtc", "cbbtc", "tbtc", "lbtc"],
]

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined)
const text = (value: string) => value.slice(0, SANDBOX_SNAPSHOT_LIMITS.text)
const symbolsOf = (name: string) =>
  name
    .split(/[/\-–]/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)

/** How closely a row's tokens match the ones the question names: 2 a token named, 1 its family. */
function score(symbols: readonly string[], words: ReadonlySet<string>): number {
  return symbols.reduce((total, symbol) => {
    if (words.has(symbol)) return total + 2
    return total + (FAMILIES.some((family) => family.includes(symbol) && family.some((member) => words.has(member))) ? 1 : 0)
  }, 0)
}

/**
 * The Sandbox markets a question goes with, at most the snapshot's row limit: the rows whose tokens it names first
 * (a borrow row by its lowest APR, an Earn row by its highest APY, a Loop by its highest net APY), or, when it names
 * none, the cheapest Borrow Spokes, the best Earn rates and every Loop market. The Spoke's draw cap is its supplied
 * line on the Sandbox ledger, the figure the Spoke distribution table shows.
 */
export function sandboxMarketRowsFor(
  prompt: string,
  list: readonly ListRow[],
  loops: readonly LoopMarket[],
  loopSpokes?: ReadonlyMap<string, LoopSpokeLine>,
): SandboxMarketRow[] {
  const spokeNames = new Map<string, string>()
  for (const row of list)
    if (row.scope === "pool" && row.spokeId && row.venueLabel && !spokeNames.has(row.spokeId))
      spokeNames.set(row.spokeId, row.venueLabel.replace(/\s+LPs?$/i, "").trim())
  const rows: SandboxMarketRow[] = []
  for (const row of list) {
    if (!row.slug || !row.symbol) continue
    if (row.scope === "asset") {
      const spoke = row.spokeId ? spokeNames.get(row.spokeId) : undefined
      rows.push({
        kind: "borrow",
        name: text(row.symbol),
        slug: text(row.slug),
        ...(spoke ? { spoke: text(spoke) } : {}),
        ...optional({
          borrowAprPct: num(row.borrowAprPct),
          borrowedUsd: num(row.borrowedUsd),
          drawCapUsd: num(row.suppliedUsd),
          availableUsd: num(row.availableUsd),
          utilizationPct: num(row.utilizationPct),
        }),
      })
    } else if (row.scope === "lend") {
      rows.push({
        kind: "earn",
        name: text(row.symbol),
        slug: text(row.slug),
        ...optional({
          supplyApyPct: num(row.supplyApyPct),
          suppliedUsd: num(row.suppliedUsd),
          borrowedUsd: num(row.borrowedUsd),
          availableUsd: num(row.availableUsd),
          utilizationPct: num(row.utilizationPct),
        }),
      })
    }
  }
  for (const market of loops) {
    const spoke = market.category ? LOOP_SPOKES[market.category] : undefined
    const spokeLine = loopSpokes?.get(market.poolSlug)
    rows.push({
      kind: "loop",
      name: text(market.pairLabel),
      slug: text(market.id),
      ...(spoke ? { spoke } : {}),
      ...optional({
        // The Loop list's own headline: the Net APY at the leverage it states beside it (ETH / USDT 83.10% at 2.55×).
        netApyPct: pct(market.netApyAtMax),
        targetLeverage: num(market.targetLeverage) !== undefined ? Math.round(market.targetLeverage! * 100) / 100 : undefined,
        // A Loop quotes its borrow cost as an APY (loop-markets.ts converts the Spoke's APR), so it is sent as one.
        borrowApyPct: pct(market.debt.borrowApy),
        // What the Loop page shows: this market's own borrowed, of its Loop Spoke's draw cap.
        borrowedUsd: num(spokeLine?.loopBorrowedUsd),
        drawCapUsd: num(spokeLine?.drawCapUsd),
        availableUsd: num(market.availableLiquidityUsd),
        utilizationPct: num(market.utilizationPct),
        maxLeverage: num(market.maxLeverage),
      }),
    })
  }
  const words = new Set(prompt.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean))
  // Within a kind, the best rate first (the lowest borrow APR, the highest supply APY, the highest Loop net APY); the
  // server ranks kinds itself.
  const KIND_ORDER = { borrow: 0, earn: 1, loop: 2 } as const
  const rate = (row: SandboxMarketRow) =>
    row.kind === "earn" ? -(row.supplyApyPct ?? 0) : row.kind === "loop" ? -(row.netApyPct ?? -Infinity) : (row.borrowAprPct ?? Infinity)
  const best = (a: SandboxMarketRow, b: SandboxMarketRow) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || rate(a) - rate(b)
  const scored = rows
    .map((row) => ({ row, score: score(row.kind === "loop" ? symbolsOf(row.name) : [row.name.toLowerCase()], words) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || best(a.row, b.row))
  if (scored.length) {
    const kept = scored.slice(0, SANDBOX_SNAPSHOT_LIMITS.rows).map((entry) => entry.row)
    // A token's Earn row always goes: "the USDC supply APY" must never lose it behind 16 USDC Spokes and 3 Loops.
    const earn = scored.filter((entry) => entry.row.kind === "earn" && entry.score >= 2 && !kept.includes(entry.row)).map((entry) => entry.row)
    return earn.length ? [...kept.slice(0, kept.length - earn.length), ...earn] : kept
  }
  const top = (kind: SandboxMarketRow["kind"], count: number) => rows.filter((row) => row.kind === kind).sort(best).slice(0, count)
  // Every Loop market (20) goes, so "the highest net APY" is read from the whole list, not the cheapest few.
  return [...top("borrow", 12), ...top("earn", 8), ...top("loop", 20)].slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)
}

/** A 0..1 rate as a percent with two decimals. */
const pct = (value: number | undefined) => (num(value) !== undefined ? Math.round(value! * 10_000) / 100 : undefined)

/** A Loop market's Spoke line, as `loop:debtSpokeBySlug` reads it. */
type LoopSpokeLine = { loopBorrowedUsd?: number; drawCapUsd?: number }

/**
 * The rows for a backend from before the Loop figures (23 Dec): no net APY, leverage or borrow APY field, and the
 * Loop's borrow cost under borrowAprPct, as that backend reads it. Its validator rejects the newer fields.
 */
export function marketRowsForOlderBackend(rows: readonly SandboxMarketRow[]): SandboxMarketRow[] {
  return rows.map((row) => {
    const { netApyPct: _net, targetLeverage: _leverage, borrowApyPct, ...older } = row
    return row.kind === "loop" && borrowApyPct !== undefined ? { ...older, borrowAprPct: borrowApyPct } : older
  })
}

/** Only the figures that are there: an absent one is left out, never sent as zero. */
function optional<T extends Record<string, number | undefined>>(fields: T): Partial<Record<keyof T, number>> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<Record<keyof T, number>>
}

/**
 * The Sandbox markets for a question, read from the Sandbox's own market list (the same reads its Borrow, Earn and
 * Loop pages show). Loaded on the first question, so the Ask AI page carries none of it until then.
 */
export async function sandboxMarketRows(prompt: string): Promise<SandboxMarketRow[]> {
  const [{ resolveSnapshotQuery }, { sandboxLoopMarkets }] = await Promise.all([
    import("@sandbox/app/lib/sandbox-data/snapshot-resolver"),
    import("@/app/lib/sandbox-mode/loop-markets"),
  ])
  const [list, multiply] = await Promise.all([
    resolveSnapshotQuery("markets:listMarketSnapshots"),
    resolveSnapshotQuery("markets:listMultiplyMarketSnapshots"),
  ])
  const loops = sandboxLoopMarkets(Array.isArray(multiply) ? multiply : [])
  // Each Loop's borrowed and its Spoke's draw cap, the Loop page's figures; a failed read leaves them out.
  const lines = await Promise.all(
    loops.map(async (market) => {
      const line = (await resolveSnapshotQuery("loop:debtSpokeBySlug", { slug: market.poolSlug }).catch(() => null)) as LoopSpokeLine | null
      return [market.poolSlug, line ?? {}] as const
    }),
  )
  return sandboxMarketRowsFor(prompt, Array.isArray(list) ? list : [], loops, new Map(lines))
}

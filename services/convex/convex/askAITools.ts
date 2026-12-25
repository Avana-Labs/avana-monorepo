// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { v } from "convex/values"
import { ASK_AI_CONFIG, ASK_AI_WALLET_REQUIRED } from "./lib/askAI/config"
import type { AskAIMarketSource } from "./lib/askAI/providers/contracts"
import { internalMutation, internalQuery, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import { getSessionWallet } from "./walletAuth"
import { loadWorld, snapshotRows, spokeNameOf } from "./model.ts"
import type { Id } from "./_generated/dataModel"
import {
  sandboxBorrowCapacity,
  sandboxEngineSnapshot,
  sandboxActivity,
  asksOwnLoans,
  asksUmbrellaRates,
  pageMarketsAnswer,
  sandboxMarkets,
  sandboxPledgeTargets,
  portfolioForQuestion,
  sandboxPortfolio,
  sandboxPositionRisk,
  sandboxSimulationUnavailable,
  sandboxStress,
  withoutChainMarkets,
  positionsLoadingAnswer,
  positionsStillLoading,
  localTimeLabel,
  activityTimeNote,
  MARKET_ROWS_MAX,
  standingContext,
  type SandboxSnapshot,
  watchablePositions,
} from "./lib/askAI/sandboxSnapshot"
import { chainActivity, chainSnapshot } from "./lib/askAI/chainSnapshot"
import { turnSnapshot } from "./lib/askAI/turnSnapshot"
import { ASK_AI_PRICE_SYMBOLS } from "./lib/askAI/symbols"
import { AAVE_SHARED_READ_MS } from "./lib/askAI/aaveMcp"
import { withPageRates } from "./lib/askAI/marketRates"
import { cardsOfParts, nextProposalOutcome, type ProposalOutcome, type RecentCard } from "./lib/askAI/cardPolicy"

/** Money is shown to the cent, so the model is handed cents (not 962728.1321171904). */
const toCents = (usd: number) => Math.round(usd * 100) / 100

/**
 * Rounds every `*Usd` total to the cent, then rebuilds Net Value from the ROUNDED components so
 * "Lend + Borrow + Liquid = Net value" still adds up exactly in what the user reads.
 */
export function toCentsTotals<T extends Record<string, unknown>>(totals: T): T {
  const rounded: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(totals)) {
    rounded[key] = key.endsWith("Usd") && typeof value === "number" && Number.isFinite(value) ? toCents(value) : value
  }
  const parts = ["lendNetValueUsd", "borrowNetValueUsd", "liquidNetValueUsd"] as const
  if (parts.every((key) => typeof rounded[key] === "number")) {
    // Umbrella and Loop are their own rows when the read has them (Loop equity is never inside Borrow).
    const extra = ["umbrellaNetValueUsd", "loopNetValueUsd"].reduce(
      (sum, key) => sum + (typeof rounded[key] === "number" ? (rounded[key] as number) : 0),
      0,
    )
    rounded.netValueUsd = toCents(parts.reduce((sum, key) => sum + (rounded[key] as number), extra))
  }
  return rounded as T
}

type PortfolioReadCtx = Pick<QueryCtx | MutationCtx, "auth" | "db">

/** The running turn alone, for a read that needs none of what its tab sent. */
async function readRunningTurnRow(ctx: Pick<QueryCtx, "db">, turnId: Id<"askAITurns">) {
  const turn = await ctx.db.get(turnId)
  if (!turn || turn.status !== "running") throw new Error("Ask AI turn is not running")
  return turn
}

/** The running turn with the positions and market rows its tab sent. */
async function readRunningTurn(ctx: Pick<QueryCtx, "db">, turnId: Id<"askAITurns">) {
  const turn = await readRunningTurnRow(ctx, turnId)
  return { ...turn, ...(await turnSnapshot(ctx, turn)) }
}

async function readRunningTurnWallet(ctx: Pick<QueryCtx, "db">, turnId: Id<"askAITurns">) {
  return (await readRunningTurnRow(ctx, turnId)).wallet
}

// Scheduled actions have no client auth: the queue stamped this wallet from the authenticated
// identity, and a model can only supply the running turn ID internally.
/**
 * Where a turn's check-ins live: a Sandbox tab keeps its own (the tab sends them with its positions, and Ask AI hands a
 * new one back to the tab), a chain turn's are the wallet's on the backend.
 */
export const checkinOwnerForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => {
    const turn = await readRunningTurn(ctx, turnId)
    const shot = turn.sandboxSnapshot
    const positions = watchablePositions(shot)
    if (shot && shot.source !== "wallet") return { sandbox: true as const, checkins: shot.checkins ?? [], positions }
    return { sandbox: false as const, wallet: turn.wallet ?? null, positions }
  },
})

export const aaveWalletForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => (await readRunningTurnWallet(ctx, turnId)) ?? null,
})


/**
 * The wallet tools (portfolio, engine snapshot, borrow capacity, position risk, borrow simulation,
 * stress) read a wallet's positions. Those will come from live chain reads (each account's Spoke
 * `getUserAccountData` and the LP vault's positions, the Lend Spoke's supplied assets) in a Convex action; until that lands each tool answers that the
 * data is not available yet, never with figures from another source. The one exception is Sandbox: its positions
 * exist only in the asker's tab, which sends them with the turn, so a Sandbox turn is answered from them, marked
 * simulated (see lib/askAI/sandboxSnapshot.ts).
 */
const WALLET_DATA_UNAVAILABLE = "Wallet positions are not available yet in Ask AI. Avana reads them from the chain, which is coming soon."

async function walletDataUnavailable(ctx: PortfolioReadCtx) {
  const wallet = await getSessionWallet(ctx)
  if (!wallet) return { walletRequired: true as const, message: ASK_AI_WALLET_REQUIRED }
  return { unavailable: true as const, message: WALLET_DATA_UNAVAILABLE }
}

/** A wallet tool's answer: figures, or a wallet requirement or "not available" message in their place. */
type WalletToolAnswer = { walletRequired?: true; unavailable?: true; message?: string; [field: string]: unknown }

/** A turn's wallet read: from the Sandbox tab's snapshot when the turn carries one, otherwise not available yet. */
async function walletReadForTurn(
  ctx: Pick<QueryCtx, "db">,
  turnId: Id<"askAITurns">,
  fromSandbox: (snapshot: SandboxSnapshot, prompt: string) => WalletToolAnswer,
): Promise<WalletToolAnswer> {
  const turn = await readRunningTurn(ctx, turnId)
  // The tab sent its positions before its Portfolio had loaded them: no figure is computed from a part of them (a 4 s old page answered "$55,777.62 deposited" while Portfolio read $301,234.00).
  if (turn.sandboxSnapshot && positionsStillLoading(turn.sandboxSnapshot)) return positionsLoadingAnswer(turn.sandboxSnapshot)
  if (turn.sandboxSnapshot) return fromSandbox(turn.sandboxSnapshot, turn.prompt)
  if (!turn.wallet) return { walletRequired: true as const, message: ASK_AI_WALLET_REQUIRED }
  const onchain = await chainSnapshot(ctx, turn.wallet)
  if (!onchain) return { empty: true, dataSource: "onchain", message: CHAIN_EMPTY }
  return { ...fromSandbox(onchain, turn.prompt), simulated: false, dataSource: "onchain", note: CHAIN_NOTE }
}

const CHAIN_NOTE =
  "On-chain positions from Avana's indexer, as of asOf (ms). Totals are the Portfolio's last daily figures; current values may have moved since."
const CHAIN_EMPTY = "No Avana positions found for this wallet yet."

export const activityForTurn = internalQuery({
  args: { turnId: v.id("askAITurns"), limit: v.optional(v.number()) },
  handler: async (ctx, { turnId, limit }) => {
    const turn = await readRunningTurn(ctx, turnId)
    const shot = turn.sandboxSnapshot
    // A connected wallet's tab that has not read its Activity yet sends none: the indexed rows answer instead, unless
    // the tab is still reading it (then an older indexed row is never given as the latest).
    const tabStillReading = shot ? positionsStillLoading(shot) || (shot.notReadYet ?? []).some((part) => /activity/i.test(part)) : false
    if (shot && (tabStillReading || !(shot.source === "wallet" && !shot.activity?.length && turn.wallet))) return sandboxActivity(shot, limit)
    if (!turn.wallet) return { walletRequired: true as const, message: ASK_AI_WALLET_REQUIRED }
    const rows = await chainActivity(ctx, turn.wallet, limit)
    // Times as the user's app shows them, in their own zone ("6:27 AM UTC" where the app read 1:27 AM).
    return {
      dataSource: "onchain",
      timeNote: activityTimeNote(shot?.timeZone),
      rows: rows.map((row) => ({ ...row, at: localTimeLabel(row.at, shot?.timeZone) ?? row.at })),
    }
  },
})

export const portfolio = query({ args: {}, handler: (ctx) => walletDataUnavailable(ctx) })

export const portfolioForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  // The Sandbox tab's, a connected tab's or the indexed chain positions alike: a list of one product lists only it.
  handler: (ctx, { turnId }) =>
    walletReadForTurn(ctx, turnId, (snapshot, prompt) => portfolioForQuestion(sandboxPortfolio(snapshot), prompt)),
})

/**
 * Every turn's standing context: the user's whole position snapshot (the tab's, or the indexed chain positions), so a
 * question routed to one product's read, in any language, still sees all of them. Null when there are none to give.
 */
export const standingContextForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => {
    const turn = await readRunningTurn(ctx, turnId)
    if (turn.sandboxSnapshot) return standingContext(turn.sandboxSnapshot)
    if (!turn.wallet) return null
    const onchain = await chainSnapshot(ctx, turn.wallet)
    return onchain ? { ...standingContext(onchain), simulated: false, dataSource: "onchain", note: CHAIN_NOTE } : null
  },
})

const engineSnapshotArgs = {
  lendProjectionDays: v.optional(v.number()),
}

export const engineSnapshot = query({ args: engineSnapshotArgs, handler: (ctx) => walletDataUnavailable(ctx) })

export const engineSnapshotForTurn = internalQuery({
  args: { turnId: v.id("askAITurns"), ...engineSnapshotArgs },
  handler: (ctx, { turnId, lendProjectionDays }) =>
    walletReadForTurn(ctx, turnId, (snapshot) => sandboxEngineSnapshot(snapshot, lendProjectionDays)),
})

export const borrowCapacity = query({ args: {}, handler: (ctx) => walletDataUnavailable(ctx) })

export const borrowCapacityForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: (ctx, { turnId }) => walletReadForTurn(ctx, turnId, sandboxBorrowCapacity),
})

export const positionRisk = query({
  args: { positionId: v.optional(v.string()) },
  handler: (ctx) => walletDataUnavailable(ctx),
})

export const positionRiskForTurn = internalQuery({
  args: { turnId: v.id("askAITurns"), positionId: v.optional(v.string()) },
  handler: (ctx, { turnId }) => walletReadForTurn(ctx, turnId, sandboxPositionRisk),
})

const simulateBorrowArgs = {
  positionId: v.string(),
  additionalBorrowAmount: v.number(),
  borrowAsset: v.string(),
  projectionDays: v.optional(v.number()),
}

export const simulateBorrow = query({ args: simulateBorrowArgs, handler: (ctx) => walletDataUnavailable(ctx) })

export const simulateBorrowForTurn = internalQuery({
  args: { turnId: v.id("askAITurns"), ...simulateBorrowArgs },
  handler: (ctx, { turnId }) => walletReadForTurn(ctx, turnId, sandboxSimulationUnavailable),
})

const stressPositionArgs = {
  /** Optional: the stress runs on every position the wallet holds, so the user is never asked for an id. */
  positionId: v.optional(v.string()),
  assetPriceChanges: v.array(v.object({ symbol: v.string(), change: v.number() })),
}

export const stressPosition = query({ args: stressPositionArgs, handler: (ctx) => walletDataUnavailable(ctx) })

export const stressPositionForTurn = internalQuery({
  args: { turnId: v.id("askAITurns"), ...stressPositionArgs },
  handler: (ctx, { turnId, assetPriceChanges }) =>
    walletReadForTurn(ctx, turnId, (snapshot) => sandboxStress(snapshot, assetPriceChanges)),
})

export async function readAskAIMarketSnapshots(
  ctx: Pick<QueryCtx | MutationCtx, "db">,
  {
    sources,
    kind,
    limit,
  }: {
    sources?: AskAIMarketSource[]
    kind?: "token_price" | "dex_pool" | "lending_market"
    limit?: number
  },
) {
  const boundedLimit = Math.min(Math.max(limit ?? 10, 1), 50)
  const rows = sources
    ? (
        await Promise.all(
          sources.map((source) =>
            kind
              ? ctx.db
                  .query("askAIMarketSnapshots")
                  .withIndex("by_source_kind_key", (q) => q.eq("source", source).eq("kind", kind))
                  .take(boundedLimit)
              : ctx.db
                  .query("askAIMarketSnapshots")
                  .withIndex("by_source_kind_key", (q) => q.eq("source", source))
                  .take(boundedLimit),
          ),
        )
      ).flat()
    : await ctx.db.query("askAIMarketSnapshots").withIndex("by_fetched_at").order("desc").take(boundedLimit)
  return rows
    .filter((row) => !kind || row.kind === kind)
    .filter((row) => marketFreshness(row.kind, row.sourceUpdatedAt ?? row.fetchedAt, Date.now()) === "fresh")
    .sort((left, right) => right.fetchedAt - left.fetchedAt)
    .slice(0, boundedLimit)
}

export const marketSnapshots = internalQuery({
  args: {
    sources: v.optional(v.array(v.union(v.literal("coingecko"), v.literal("defillama"), v.literal("aave")))),
    kind: v.optional(v.union(v.literal("token_price"), v.literal("dex_pool"), v.literal("lending_market"))),
    limit: v.optional(v.number()),
  },
  handler: readAskAIMarketSnapshots,
})

export function marketFreshness(kind: "token_price" | "dex_pool" | "lending_market", at: number, now = Date.now()) {
  const threshold =
    kind === "dex_pool"
      ? ASK_AI_CONFIG.freshness.poolMetricsStaleAfterMs
      : kind === "lending_market"
        ? ASK_AI_CONFIG.freshness.aaveMarketStaleAfterMs
        : ASK_AI_CONFIG.freshness.tokenPriceStaleAfterMs
  return now - at <= threshold ? ("fresh" as const) : ("stale" as const)
}

// Filler words that match everything ("on" is a substring of many payloads) and drown out the
// meaningful terms in a natural question.
const ASK_AI_SEARCH_STOPWORDS = new Set([
  "the",
  "is",
  "are",
  "was",
  "on",
  "in",
  "of",
  "to",
  "for",
  "and",
  "or",
  "a",
  "an",
  "what",
  "whats",
  "which",
  "best",
  "top",
  "highest",
  "biggest",
  "largest",
  "good",
  "great",
  "show",
  "me",
  "my",
  "our",
  "i",
  "do",
  "does",
  "how",
  "now",
  "current",
  "currently",
  "price",
  "prices",
  "rate",
  "rates",
  "market",
  "markets",
  "pool",
  "pools",
  "token",
  "tokens",
  "asset",
  "assets",
])

const ASK_AI_SEARCH_TERM_ALIASES = new Map([
  ["bitcoin", "btc"],
  ["ethereum", "eth"],
  ["chainlink", "link"],
  ["uniswap", "uni"],
  ["arbitrum", "arb"],
  ["optimism", "op"],
  ["aerodrome", "aero"],
  ["curve", "crv"],
  ["tether", "usdt"],
])


const ASK_AI_PRICE_TERM_SYMBOLS = new Map<string, string[]>([
  ["btc", ["btc", "wbtc", "cbbtc"]],
  ["eth", ["eth", "weth", "steth", "wsteth", "reth", "weeth", "cbeth"]],
])

// Match on the payload's project/symbol/chain: the snapshot `key` is often an opaque hash
// ("defillama:0x…"), so key+source alone never finds a pool by name.
function askAISnapshotHaystack(snapshot: { source: string; kind: string; key: string; payload: unknown }): string {
  const payload = (snapshot.payload ?? {}) as Record<string, unknown>
  const fields = [
    snapshot.source,
    snapshot.kind,
    snapshot.key,
    payload.symbol,
    payload.project,
    payload.chain,
    payload.market,
    payload.name,
    payload.id,
  ]
  return fields
    .filter((value) => typeof value === "string")
    .join(" ")
    .toLowerCase()
}

// Rank magnitude so "best/top/largest" surfaces the deepest markets first.
function askAISnapshotSize(payload: unknown): number {
  const row = (payload ?? {}) as Record<string, unknown>
  const candidate = row.tvlUsd ?? row.totalValueLockedUSD ?? row.sizeUsd ?? row.availableLiquidity
  return typeof candidate === "number" && Number.isFinite(candidate) ? candidate : 0
}

function finiteMarketNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function compactMarketData(kind: "token_price" | "dex_pool" | "lending_market", payload: unknown) {
  const row = (payload ?? {}) as Record<string, unknown>
  const fields: Record<string, unknown> =
    kind === "token_price"
      ? {
          symbol: row.symbol,
          priceUsd: finiteMarketNumber(row.price) ?? finiteMarketNumber(row.priceUsd) ?? finiteMarketNumber(row.usd),
          confidence: finiteMarketNumber(row.confidence),
          status: row.status,
        }
      : kind === "dex_pool"
        ? {
            pool: row.pool ?? row.id,
            project: row.project,
            chain: row.chain,
            symbol: row.symbol,
            tvlUsd:
              finiteMarketNumber(row.tvlUsd) ??
              finiteMarketNumber(row.totalValueLockedUSD) ??
              finiteMarketNumber(row.liquidityUsd),
            volume24hUsd: finiteMarketNumber(row.volume24hUsd) ?? finiteMarketNumber(row.volume24h),
            apyPct: finiteMarketNumber(row.apy),
          }
        : {
            market: row.market,
            chainId: row.chainId,
            version: row.version,
            maxLtvPct: finiteMarketNumber(row.maxLtvPct),
            liquidationThresholdPct: finiteMarketNumber(row.liquidationThresholdPct),
            supplyCap: finiteMarketNumber(row.supplyCap),
            borrowCap: finiteMarketNumber(row.borrowCap),
            eModes: row.eModes,
            canSupply: row.canSupply,
            canBorrow: row.canBorrow,
            isFrozen: row.isFrozen,
            isPaused: row.isPaused,
            supplyCapReached: row.supplyCapReached,
            borrowCapReached: row.borrowCapReached,
            symbol: row.symbol,
            name: row.name,
            sizeUsd: finiteMarketNumber(row.sizeUsd),
            supplyApyPct: finiteMarketNumber(row.supplyApyPct),
            borrowApyPct: finiteMarketNumber(row.variableBorrowRate),
            utilizationPct: finiteMarketNumber(row.utilizationRate),
            availableLiquidityUsd: finiteMarketNumber(row.availableLiquidity),
          }
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
}

/** A market row's rank for a search: an exact symbol match, then (for a borrow question) a row that has a borrow rate. */
export function marketRowScore(
  market: { symbol?: unknown; borrowAprPct?: unknown; borrowApyPct?: unknown },
  searchTerms: readonly string[],
  wantsBorrow: boolean,
): number {
  const symbol = typeof market.symbol === "string" ? market.symbol.toLowerCase() : ""
  const exact = symbol.length > 0 && searchTerms.includes(symbol) ? 2 : 0
  const borrowRate = market.borrowApyPct ?? market.borrowAprPct
  const borrow = wantsBorrow && typeof borrowRate === "number" && Number.isFinite(borrowRate) ? 3 : 0
  return exact + borrow
}

type RankedMarket = {
  slug?: unknown
  name?: unknown
  symbol?: unknown
  venueLabel?: unknown
  supplyApyPct?: unknown
  borrowAprPct?: unknown
  borrowApyPct?: unknown
  tvlUsd?: unknown
}

const positiveRate = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null)

/**
 * The market rows an answer reads. Rows the question names come first, ranked by `marketRowScore`. A rate question
 * that names no market ("what's the best borrow rate?") matched nothing and the answer said the rate "isn't included
 * in the available market data": it now gets the best rows of every market, the lowest
 * borrow APY first for a borrow question (the Borrow list's figure, `withPageRates`) and the highest deposit APY first for
 * a yield one.
 */
export function marketsForQuestion<T extends RankedMarket>(
  markets: readonly T[],
  searchTerms: readonly string[],
  wants: { borrow: boolean; yield: boolean },
  limit: number,
): T[] {
  const named = markets.filter((market) => {
    const haystack = `${market.slug ?? ""} ${market.name ?? ""} ${market.symbol ?? ""} ${market.venueLabel ?? ""}`.toLowerCase()
    return searchTerms.some((term) => haystack.includes(term))
  })
  if (named.length > 0) {
    // Rank before the cut: lend rows come first in the world's order, so "USDC borrow rate" kept five supply-only
    // rows and dropped every row with a borrow APR ("isn't included in the available market data", Sepolia run).
    return named
      .map((market, index) => ({ market, index, score: marketRowScore(market, searchTerms, wants.borrow) }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map(({ market }) => market)
      // Every named row is listed (the limit cuts only the unnamed fallback): "USDC rates" listed 5 of the USDC Spokes.
      .slice(0, Math.max(limit, MARKET_ROWS_MAX))
  }
  if (!wants.borrow && !wants.yield) return []
  const rate = (market: T) => positiveRate(wants.borrow ? (market.borrowApyPct ?? market.borrowAprPct) : market.supplyApyPct)
  const size = (market: T) => (typeof market.tvlUsd === "number" && Number.isFinite(market.tvlUsd) ? market.tvlUsd : 0)
  return markets
    .filter((market) => rate(market) !== null)
    .sort((a, b) => (wants.borrow ? rate(a)! - rate(b)! : rate(b)! - rate(a)!) || size(b) - size(a))
    .slice(0, limit)
}

export const searchMarkets = internalQuery({
  args: { query: v.string(), limit: v.optional(v.number()) },
  handler: (ctx, args) => searchMarketsFor(ctx, args),
})

/**
 * A market question about another lending protocol (Aave's own markets), not Avana's. DEX names are left out: the
 * Sandbox's Spokes carry them ("Uniswap v2", "Curve Stable"), and a pool question already reads the pool search.
 */
export function asksOtherProtocol(text: string): boolean {
  return /\b(?:aave|compound|morpho|spark)\b/i.test(text) && !/\bavana\b/i.test(text)
}

/**
 * A turn's market search. A Sandbox turn whose tab sent its markets is answered from them: the chain's market rows are
 * not the Sandbox's ("cheapest place to borrow WBTC" found no WBTC figures). Any other turn reads
 * the chain's markets, as searchMarkets does.
 */
export const searchMarketsForTurn = internalQuery({
  args: { turnId: v.id("askAITurns"), query: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { turnId, query: text, limit }) => {
    const turn = await readRunningTurn(ctx, turnId)
    // The asker's own loans are in their positions, each with its rate and Spoke: no market's rows go beside them.
    if (turn.sandboxSnapshot && asksOwnLoans(text)) return { pageRows: true as const, note: "The user's own loans hold their rates; no market is listed.", markets: [], providerData: [] }
    // Token prices are the same everywhere: a price question keeps the price read.
    const priceQuestion = /\b(?:price|prices|priced|worth|quote|trading at)\b/i.test(text)
    // A question about another protocol's markets reads that protocol's data, never the Sandbox's: "What are Aave's
    // USDC supply and borrow rates on Ethereum?" was answered with Sandbox Spokes.
    const otherProtocol = asksOtherProtocol(text)
    const sandbox = turn.sandboxSnapshot && !priceQuestion && !otherProtocol ? sandboxMarkets(turn.sandboxSnapshot, text) : null
    if (sandbox) return sandbox
    if (!otherProtocol && asksUmbrellaRates(text)) return { ...pageMarketsAnswer(turn.pageMarkets ?? [], text, turn.sandboxSnapshot), providerData: [] }
    const chain = await searchMarketsFor(ctx, { query: text, limit })
    // A chain tab sent its pages' own rows: the answer quotes them (test-network rates and premiums the backend's rows
    // lack), with the search's prices and reference rows beside them.
    const inSandbox = turn.sandboxSnapshot && turn.sandboxSnapshot.source !== "wallet"
    if (turn.pageMarkets?.length && !inSandbox && !priceQuestion && !otherProtocol)
      return { ...pageMarketsAnswer(turn.pageMarkets, text), providerData: chain.providerData }
    // In Sandbox the chain's Avana markets are Sepolia's, never the Sandbox's: only prices and reference rows stay.
    return turn.sandboxSnapshot && turn.sandboxSnapshot.source !== "wallet" ? withoutChainMarkets(chain) : chain
  },
})

/** What a Pledge or Borrow-against-an-LP request can open on: every unpledged LP and the ones already pledged. */
export const pledgeTargetsForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: (ctx, { turnId }) => walletReadForTurn(ctx, turnId, sandboxPledgeTargets),
})

/** The Loop markets a Loop request can open on: the wallet's own loops first, then the Sandbox's Loop markets the tab sent. */
export const loopMarketsForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => {
    const shot = (await readRunningTurn(ctx, turnId)).sandboxSnapshot
    // `listed`: the tab sent the Sandbox's Loop markets, so a pair missing from them has no market here.
    if (!shot) return { markets: [], listed: false }
    return {
      markets: [
        ...shot.loops.flatMap((row) => (row.marketId ? [{ pair: row.pair, marketId: row.marketId, held: true }] : [])),
        ...(shot.markets ?? []).flatMap((row) => (row.kind === "loop" ? [{ pair: row.name, marketId: row.slug, held: false }] : [])),
      ],
      listed: Boolean(shot.markets?.some((row) => row.kind === "loop")),
    }
  },
})

/**
 * What an action request can open on (lib/askAI/actionIntent.ts): the positions the asker's tab sent, or the indexed
 * chain positions of the turn's wallet. Null when neither is there; `wallet` says whether a wallet asked.
 */
export const actionTargetsForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }): Promise<{ snapshot: SandboxSnapshot | null; wallet: boolean; loading?: true }> => {
    const turn = await readRunningTurn(ctx, turnId)
    // Still loading: no card is opened on a part of the positions, and none is said to be missing.
    if (turn.sandboxSnapshot && positionsStillLoading(turn.sandboxSnapshot)) return { snapshot: null, wallet: Boolean(turn.wallet), loading: true }
    if (turn.sandboxSnapshot) return { snapshot: turn.sandboxSnapshot, wallet: Boolean(turn.wallet) }
    if (!turn.wallet) return { snapshot: null, wallet: false }
    return { snapshot: (await chainSnapshot(ctx, turn.wallet)) ?? null, wallet: true }
  },
})

/**
 * The question asked just before this one in the same chat, when it was answered in the last 15 minutes: a short reply
 * ("the EURC one") may be the answer to that answer's "which one?" (lib/askAI/actionIntent.ts pickChoice).
 */
export const previousPromptForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }): Promise<string | null> => {
    const turn = await readRunningTurnRow(ctx, turnId)
    const previous = await ctx.db
      .query("askAITurns")
      .withIndex("by_thread_status_created", (q) => q.eq("threadId", turn.threadId).eq("status", "complete").lt("createdAt", turn.createdAt))
      .order("desc")
      .first()
    return previous && turn.createdAt - previous.createdAt < 15 * 60 * 1000 ? previous.prompt : null
  },
})

/** The action cards of the chat's last answers and what became of each (lib/askAI/cardPolicy.ts), newest first. */
export const recentCardsForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }): Promise<RecentCard[]> => {
    const turn = await readRunningTurnRow(ctx, turnId)
    const rows = await ctx.db
      .query("askAIMessageParts")
      .withIndex("by_thread", (q) => q.eq("threadId", turn.threadId))
      .order("desc")
      .take(10)
    const now = Date.now()
    return rows.flatMap((row) => cardsOfParts(row.parts, row.createdAt, now).map((card) => ({ ...card, messageId: row.messageId })).reverse()).slice(0, 5)
  },
})

/**
 * What a yes or no answered on the backend does to its card: a no drops it for good (the reply said it was dropped and
 * its button stayed live), and a yes that shows the card again retires the earlier copy.
 */
export const settleCardForTurn = internalMutation({
  args: { turnId: v.id("askAITurns"), messageId: v.string(), index: v.number(), status: v.union(v.literal("cancelled"), v.literal("replaced")) },
  handler: async (ctx, { turnId, messageId, index, status }) => {
    const turn = await readRunningTurnRow(ctx, turnId)
    const row = await ctx.db
      .query("askAIMessageParts")
      .withIndex("by_message", (q) => q.eq("messageId", messageId))
      .unique()
    if (!row || row.threadId !== turn.threadId) return null
    const parts = (row.parts && typeof row.parts === "object" ? row.parts : {}) as Record<string, unknown>
    const outcomes = { ...((parts.proposalOutcomes ?? {}) as Record<string, ProposalOutcome>) }
    const result = nextProposalOutcome(outcomes[String(index)], { status }, Date.now())
    if (result.ok) await ctx.db.patch(row._id, { parts: { ...parts, proposalOutcomes: { ...outcomes, [String(index)]: result.outcome } } })
    return null
  },
})

const chartRange = v.union(v.literal("1D"), v.literal("7D"), v.literal("30D"), v.literal("90D"), v.literal("1Y"))
const chartPoints = v.array(v.object({ t: v.number(), v: v.number() }))

/** A token's stored daily closes from `since` (YYYY-MM-DD), oldest first: a price chart's last fallback. */
export const dailyPriceHistory = internalQuery({
  args: { symbol: v.string(), since: v.string() },
  handler: async (ctx, { symbol, since }) => {
    const rows = await ctx.db
      .query("tokenPricesHistory")
      .withIndex("by_symbol_day", (q) => q.eq("symbol", symbol).gte("day", since))
      .take(400)
    return rows.flatMap((row) =>
      Number.isFinite(row.priceUsd) && row.priceUsd > 0 ? [{ day: row.day, priceUsd: row.priceUsd, updatedAt: row.updatedAt }] : [],
    )
  },
})

/** Cached price-chart series by key (`coingeckoId:range`), at most 3 per chart. */
export const priceChartCache = internalQuery({
  args: { keys: v.array(v.string()) },
  handler: async (ctx, { keys }) => {
    const rows = await Promise.all(
      keys.slice(0, 3).map((key) => ctx.db.query("askAIPriceCharts").withIndex("by_key", (q) => q.eq("key", key)).unique()),
    )
    return rows.flatMap((row) => (row ? [{ key: row.key, points: row.points, fetchedAt: row.fetchedAt, source: row.source ?? "CoinGecko" }] : []))
  },
})

/** Another answer's Aave read of the last minute, as JSON (lib/askAI/aaveMcp.ts). */
export const aaveRead = internalQuery({
  args: { key: v.string(), now: v.number() },
  handler: async (ctx, { key, now }): Promise<string | null> => {
    const row = await ctx.db.query("askAIAaveReads").withIndex("by_key", (q) => q.eq("key", key)).first()
    return row && now - row.fetchedAt < AAVE_SHARED_READ_MS ? row.json : null
  },
})

/** Leaves an Aave read for the next answers: one row per request. */
export const saveAaveRead = internalMutation({
  args: { key: v.string(), json: v.string() },
  handler: async (ctx, { key, json }) => {
    const row = await ctx.db.query("askAIAaveReads").withIndex("by_key", (q) => q.eq("key", key)).first()
    const now = Date.now()
    // Many answers can read the same at once: the first copy serves them all.
    if (row && now - row.fetchedAt < AAVE_SHARED_READ_MS / 2) return
    if (row) await ctx.db.patch(row._id, { json, fetchedAt: now })
    else await ctx.db.insert("askAIAaveReads", { key, json, fetchedAt: now })
  },
})

/** Writes fetched price-chart series over the cached ones: one row per coin and range, so the table stays small. */
export const savePriceCharts = internalMutation({
  args: {
    rows: v.array(
      v.object({ key: v.string(), coingeckoId: v.string(), range: chartRange, points: chartPoints, fetchedAt: v.number(), source: v.optional(v.string()) }),
    ),
  },
  handler: async (ctx, { rows }) => {
    for (const row of rows.slice(0, 3)) {
      if (row.points.length < 2 || row.points.length > 200) continue
      const existing = await ctx.db.query("askAIPriceCharts").withIndex("by_key", (q) => q.eq("key", row.key)).unique()
      if (existing) await ctx.db.patch(existing._id, { points: row.points, fetchedAt: row.fetchedAt, source: row.source })
      else await ctx.db.insert("askAIPriceCharts", row)
    }
  },
})

/** The networks a market row can be on, by the name the app shows them under. */
const NETWORK_NAMES: Record<number, string> = { 1: "Ethereum", 11155111: "Ethereum Sepolia", 8453: "Base", 84532: "Base Sepolia" }

/**
 * A chain market row as an answer names it: an Earn row by its Hub, a Spoke's debt row by its Spoke, each with the
 * network's own name. The Sepolia card listed USDC five times at one rate under the venue "ethereum": the
 * Spoke rows carried their Hub's supply APY, and a Hub's manifest label is a bare network word. A Spoke row's rate is
 * its borrow APY (`withPageRates`); the deposit APY is its Hub's Earn row.
 */
export function labelledMarketRow<R extends { scope: string; chainId?: number; hubLabel?: string; spokeId?: string; venueLabel?: string; supplyApyPct?: number }>(
  world: Parameters<typeof spokeNameOf>[0],
  row: R,
): R {
  const network = row.chainId !== undefined ? NETWORK_NAMES[row.chainId] : undefined
  const bare = !row.hubLabel || /^[a-z]+$/.test(row.hubLabel)
  const hub = bare ? (network ? `${network} Hub` : row.hubLabel) : row.hubLabel
  if (row.scope === "lend") return { ...row, venueLabel: row.venueLabel ?? (hub ? `Earn · ${hub}` : "Earn") }
  if (row.scope !== "asset") return row
  const { supplyApyPct: _hubSupplyApy, ...spokeRow } = row
  const spoke = row.spokeId && row.chainId !== undefined ? spokeNameOf(world, row.chainId, row.spokeId) : undefined
  return { ...spokeRow, venueLabel: row.venueLabel ?? spoke ?? (hub ? `Spoke · ${hub}` : "Spoke") } as unknown as R
}

/** How much of a question the market search reads, and how many of its words. */
const MAX_MARKET_QUERY = 2_000
const MAX_MARKET_TERMS = 80

async function searchMarketsFor(ctx: QueryCtx, { query: rawQuery, limit }: { query: string; limit?: number }) {
  {
    // The whole question comes in: a long one is read from its start, never refused (it failed the turn).
    const queryText = rawQuery.trim().toLowerCase().slice(0, MAX_MARKET_QUERY)
    if (!queryText) throw new Error("Market query is empty")
    const boundedLimit = Math.min(Math.max(limit ?? 10, 1), 20)
    const terms = [...new Set(queryText.split(/[^\p{L}\p{N}]+/u).filter(Boolean))].slice(0, MAX_MARKET_TERMS)
    // Drop filler words so "best ETH pools on Uniswap" matches "eth"/"uniswap", falling back
    // to the raw terms when the query is entirely stopwords.
    const meaningfulTerms = terms.filter((term) => term.length >= 3 && !ASK_AI_SEARCH_STOPWORDS.has(term))
    const searchTerms = (meaningfulTerms.length > 0 ? meaningfulTerms : terms).map(
      (term) => ASK_AI_SEARCH_TERM_ALIASES.get(term) ?? term,
    )
    // Bias the ranking by question kind, so a "pools" question surfaces pools and a "price"
    // question token prices even when both match the same asset term.
    const wantsPools = /\b(pool|pools|liquidity|tvl|lp)\b/.test(queryText)
    const wantsYield = /\b(yield|yields|apr|apy|rate|rates|lend|lending|supply|borrow|pay|pays|earn)\b/.test(queryText)
    const wantsBorrow = /\b(borrow|borrowing|debt|loan)\b/.test(queryText)
    // "What does it cost to borrow USDC" asks a rate, not a price: it was answered with USDC's price alone. "cost" is a price word only when the question names no borrowing or rate.
    const wantsPrice =
      /\b(price|prices|worth|value|quote)\b/.test(queryText) || (/\bcosts?\b/.test(queryText) && !wantsBorrow && !wantsYield)
    const wantsAaveProtocol =
      /\b(?:on|from|at)\s+aave\b/.test(queryText) ||
      /\baave(?:\s+v[34])?\s+(?:lend|lending|market|markets|pool|pools|apy|apr|rate|rates)\b/.test(queryText)
    const wantsAvanaOnly = /\bavana\b/.test(queryText) && !/\b(aave|compare|versus|vs)\b/.test(queryText)
    const wantsAaveOnly = /\baave\b/.test(queryText) && !wantsPrice && !/\b(avana|compare|versus|vs)\b/.test(queryText)
    const minimumYieldMatch = queryText.match(
      /\b(?:at least|above|over|more than|minimum(?: of)?)\s+(\d+(?:\.\d+)?)\s*%/,
    )
    const minimumYieldPct = minimumYieldMatch ? Number(minimumYieldMatch[1]) : null
    const kindBoost = (kind: "token_price" | "dex_pool" | "lending_market") =>
      (wantsPools && kind === "dex_pool" ? 2 : wantsPools && kind === "lending_market" ? 1 : 0) +
      (wantsYield && kind === "lending_market" ? 2 : wantsYield && kind === "dex_pool" ? 1 : 0) +
      (wantsPrice && kind === "token_price" ? 1 : 0)

    // Price questions are the highest-volume Ask AI read, so resolve ONLY the symbols named in
    // the prompt through indexes — collecting every price and history point per request does
    // not stay O(symbols requested) as the cache grows.
    const requestedSymbols = [
      ...new Set(
        searchTerms
          .filter((term) => ASK_AI_PRICE_SYMBOLS.has(term))
          .flatMap((term) => ASK_AI_PRICE_TERM_SYMBOLS.get(term) ?? [term])
          .slice(0, boundedLimit),
      ),
    ]
    const tokenPrices = (
      await Promise.all(
        requestedSymbols.map((symbol) =>
          ctx.db
            .query("tokenPrices")
            .withIndex("by_symbol", (q) => q.eq("symbol", symbol))
            .unique(),
        ),
      )
    ).filter((price): price is NonNullable<typeof price> => Boolean(price))
    const historyRows = await Promise.all(
      tokenPrices.map(async (price) => ({
        symbol: price.symbol,
        rows: await ctx.db
          .query("tokenPricesHistory")
          .withIndex("by_symbol_day", (q) => q.eq("symbol", price.symbol))
          .order("desc")
          .take(90),
      })),
    )
    const historyBySymbol = new Map(
      historyRows.map(({ symbol, rows }) => [
        symbol,
        rows.map((point) => ({ day: point.day, priceUsd: point.priceUsd })).sort((a, b) => a.day.localeCompare(b.day)),
      ]),
    )

    // The 90 days fetched above are stripped from the model context (askAIAgent.ts compacts
    // provider rows), so derive the moves here rather than shipping the raw series.
    const priceChangePct = (history: ReadonlyArray<{ priceUsd: number }>, daysBack: number, current: number) => {
      if (!Number.isFinite(current) || current <= 0 || history.length === 0) return undefined
      const past = history[history.length - 1 - daysBack]?.priceUsd
      return typeof past === "number" && past > 0 ? ((current - past) / past) * 100 : undefined
    }
    const scoredPrices = tokenPrices
      .filter((price) => price.status !== "invalid")
      .map((price) => {
        const haystack = price.symbol.toLowerCase()
        const matched = searchTerms.filter((term) => haystack.includes(term)).length
        const history = historyBySymbol.get(price.symbol) ?? []
        const changes = {
          // The picker's own 24 hours. The daily closes land at 23:58 UTC, so one row back was up to 48 hours ago.
          change24hPct: price.priceChange24hWad === undefined ? undefined : Number(price.priceChange24hWad) / 1e16,
          change7dPct: priceChangePct(history, 7, price.priceUsd),
          change30dPct: priceChangePct(history, 30, price.priceUsd),
        }
        return {
          matched,
          exact: searchTerms.includes(haystack) ? 1 : 0,
          boost: kindBoost("token_price"),
          size: 0,
          row: {
            source: "defillama" as const,
            kind: "token_price" as const,
            key: price.symbol,
            data: {
              ...compactMarketData("token_price", {
                symbol: price.symbol,
                priceUsd: price.priceUsd,
                confidence: price.confidence,
                status: price.status,
              }),
              ...Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)),
            },
            history,
            asOf: price.sourceUpdatedAt ?? price.updatedAt,
            freshness: price.status === "fresh" ? ("fresh" as const) : ("stale" as const),
          },
        }
      })
      .filter((entry) => entry.matched > 0)

    if (wantsPrice && scoredPrices.length > 0) {
      return {
        markets: [],
        providerData: scoredPrices
          .sort((a, b) => b.matched - a.matched || b.exact - a.exact)
          .slice(0, boundedLimit)
          .map((entry) => entry.row),
      }
    }

    const [marketRows, snapshots] = await Promise.all([
      loadWorld(ctx).then(async (world) => ({ world, rows: await snapshotRows(ctx, world, Math.floor(Date.now() / 1000)) })),
      wantsAaveOnly
        ? ctx.db
            .query("askAIMarketSnapshots")
            .withIndex("by_source_kind_key", (q) => q.eq("source", "aave"))
            .take(1500)
        : wantsPools && !wantsYield
          ? ctx.db
              .query("askAIMarketSnapshots")
              .withIndex("by_source_kind_key", (q) => q.eq("source", "defillama").eq("kind", "dex_pool"))
              .take(250)
          : ctx.db.query("askAIMarketSnapshots").withIndex("by_fetched_at").order("desc").take(250),
    ])
    // Each row with the rates its page shows (the APY and the green "+X%"), before the pick ranks by them.
    const markets = withPageRates(marketRows.rows, marketRows.rows)
    // Labelled after the pick, so a venue name ("Earn · …") never makes a row match the question.
    const matchingMarkets =
      wantsAaveProtocol || wantsAaveOnly
        ? []
        : marketsForQuestion(markets, searchTerms, { borrow: wantsBorrow, yield: wantsYield }, boundedLimit).map((row) =>
            labelledMarketRow(marketRows.world, row),
          )

    // Score canonical prices and cached snapshots on the SAME scale before ranking, or token
    // prices (added first) crowd out deep pools.
    const scoredSnapshots = (wantsAvanaOnly ? [] : snapshots)
      .filter((snapshot) => marketFreshness(snapshot.kind, snapshot.sourceUpdatedAt ?? snapshot.fetchedAt) === "fresh")
      .map((snapshot) => {
        const haystack = askAISnapshotHaystack(snapshot)
        const matched = searchTerms.filter((term) => haystack.includes(term)).length
        const data = compactMarketData(snapshot.kind, snapshot.payload)
        const symbol = typeof data.symbol === "string" ? data.symbol.toLowerCase() : ""
        return {
          matched,
          exact: symbol.length > 0 && searchTerms.includes(symbol) ? 1 : 0,
          boost: kindBoost(snapshot.kind),
          size: askAISnapshotSize(snapshot.payload),
          row: {
            source: snapshot.source,
            kind: snapshot.kind,
            key: snapshot.key,
            data,
            asOf: snapshot.sourceUpdatedAt ?? snapshot.fetchedAt,
            freshness: marketFreshness(snapshot.kind, snapshot.sourceUpdatedAt ?? snapshot.fetchedAt),
          },
          yieldPct:
            typeof data.supplyApyPct === "number"
              ? data.supplyApyPct
              : typeof data.apyPct === "number"
                ? data.apyPct
                : Number.NEGATIVE_INFINITY,
        }
      })
      .filter(
        (entry) =>
          entry.matched > 0 &&
          (!wantsAaveProtocol || entry.row.source === "aave") &&
          (!wantsYield || entry.row.kind === "lending_market" || entry.row.kind === "dex_pool"),
      )

    const providerData = [...scoredPrices, ...scoredSnapshots]
      // Most query terms matched, then the kind the question asked for, then depth.
      .sort((a, b) => {
        if (minimumYieldPct !== null && "yieldPct" in a && "yieldPct" in b) {
          const aMeets = a.yieldPct >= minimumYieldPct
          const bMeets = b.yieldPct >= minimumYieldPct
          if (aMeets !== bMeets) return aMeets ? -1 : 1
          if (a.yieldPct !== b.yieldPct) return b.yieldPct - a.yieldPct
        }
        return b.matched - a.matched || b.boost - a.boost || b.exact - a.exact || b.size - a.size
      })
      .slice(0, boundedLimit)
      .map((entry) => entry.row)

    return { markets: matchingMarkets, providerData }
  }
}

export const poolMetrics = internalQuery({
  args: { marketId: v.string() },
  handler: async (ctx, { marketId }) => {
    const normalizedId = marketId.trim().toLowerCase()
    if (!normalizedId || normalizedId.length > 160) throw new Error("Market ID is invalid")
    const snapshots = await ctx.db.query("askAIMarketSnapshots").withIndex("by_fetched_at").order("desc").take(100)
    // The market's services/convex snapshot row, by slug or symbol.
    const rows = await snapshotRows(ctx, await loadWorld(ctx), Math.floor(Date.now() / 1000))
    const market =
      rows.find((row) => row.slug.toLowerCase() === normalizedId) ??
      rows.find((row) => row.symbol.toLowerCase() === normalizedId) ??
      null
    const aliases = new Set([normalizedId, market?.slug.toLowerCase(), market?.symbol.toLowerCase()].filter(Boolean))
    const providerData = snapshots
      .filter((snapshot) => snapshot.kind === "dex_pool" && aliases.has(snapshot.key.toLowerCase()))
      .filter((snapshot) => marketFreshness("dex_pool", snapshot.sourceUpdatedAt ?? snapshot.fetchedAt) === "fresh")
      .map((snapshot) => ({
        source: snapshot.source,
        data: snapshot.payload,
        asOf: snapshot.sourceUpdatedAt ?? snapshot.fetchedAt,
        freshness: marketFreshness("dex_pool", snapshot.sourceUpdatedAt ?? snapshot.fetchedAt),
      }))
    if (!market && providerData.length === 0) throw new Error("Market not found")
    return { market: market ?? null, providerData }
  },
})

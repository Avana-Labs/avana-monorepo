// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { v } from "convex/values"
import { discountBpsOf } from "./lib/redemption"
import { ASK_AI_CONFIG, ASK_AI_WALLET_REQUIRED } from "./lib/askAI/config"
import type { AskAIMarketSource } from "./lib/askAI/providers/contracts"
import { internalMutation, internalQuery, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import { getSessionWallet } from "./walletAuth"
import { readExplorers } from "./deployments.ts"
import { explorerLinks } from "./lib/explorer.ts"
import { loadWorld, snapshotRows, spokeNameOf } from "./model.ts"
import { readPriceSnapshot } from "./prices.ts"
import type { Id } from "./_generated/dataModel"
import {
  sandboxBorrowCapacity,
  sandboxEngineSnapshot,
  sandboxActivity,
  asksOwnLoans,
  asksUmbrellaRates,
  asksLpVenues,
  pageMarketsAnswer,
  lpVenueRows,
  lpVenuesAnswer,
  sandboxMarkets,
  sandboxPledgeTargets,
  portfolioForQuestion,
  sandboxPortfolio,
  sandboxPositionRisk,
  sandboxBorrowSimulation,
  watchHealth,
  sandboxStressWithSteps,
  withoutChainMarkets,
  positionsLoadingAnswer,
  positionsStillLoading,
  localTimeLabel,
  activityTimeNote,
  activityAmounts,
  ACTIVITY_AMOUNTS_NOTE,
  snapshotPriceUsd,
  MARKET_ROWS_MAX,
  standingContext,
  type SandboxSnapshot,
  watchablePositions,
  appMarketPath,
  SANDBOX_SNAPSHOT_LIMITS,
} from "./lib/askAI/sandboxSnapshot"
import { asksBorrowPremium, asksMarketFigures, BORROW_WORDS, DEPOSIT_WORDS, RATE_WORDS } from "./lib/askAI/moneyWords"
import { chainActivity, chainSnapshot } from "./lib/askAI/chainSnapshot"
import { turnSnapshot } from "./lib/askAI/turnSnapshot"
import { ASK_AI_PRICE_SYMBOLS } from "./lib/askAI/symbols"
import { AAVE_SHARED_READ_MS } from "./lib/askAI/aaveMcp"
import { withPageRates } from "./lib/askAI/marketRates"
import { cardsOfParts, nextProposalOutcome, type ProposalOutcome, type RecentCard } from "./lib/askAI/cardPolicy"

/** Money is shown to the cent, so the model is handed cents (not 962728.1321171904). */
const toCents = (usd: number) => Math.round(usd * 100) / 100

/** Rounds every `*Usd` total to the cent, then rebuilds Net Value from the ROUNDED components so "Lend + Borrow + Liquid = Net value" still adds up exactly in what the user reads. */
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

async function readRunningTurnRow(ctx: Pick<QueryCtx, "db">, turnId: Id<"askAITurns">) {
  const turn = await ctx.db.get(turnId)
  if (!turn || turn.status !== "running") throw new Error("Ask AI turn is not running")
  return turn
}

async function readRunningTurn(ctx: Pick<QueryCtx, "db">, turnId: Id<"askAITurns">) {
  const turn = await readRunningTurnRow(ctx, turnId)
  return { ...turn, ...(await turnSnapshot(ctx, turn)) }
}

async function readRunningTurnWallet(ctx: Pick<QueryCtx, "db">, turnId: Id<"askAITurns">) {
  return (await readRunningTurnRow(ctx, turnId)).wallet
}

// Scheduled actions have no client auth: the queue stamped this wallet from the authenticated identity, and a model can only supply the running turn ID internally.
export const checkinOwnerForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => {
    const turn = await readRunningTurn(ctx, turnId)
    const shot = turn.sandboxSnapshot
    const positions = watchablePositions(shot)
    const health = watchHealth(shot)
    if (shot && shot.source !== "wallet") return { sandbox: true as const, checkins: shot.checkins ?? [], positions, health }
    return { sandbox: false as const, wallet: turn.wallet ?? null, positions, health }
  },
})

export const aaveWalletForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => (await readRunningTurnWallet(ctx, turnId)) ?? null,
})


/** Those will come from live chain reads (each account's Spoke `getUserAccountData` and the LP vault's positions, the Lend Spoke's supplied assets) in a Convex action; until that lands each tool answers that the data is not available yet, never with figures from another source. */
const WALLET_DATA_UNAVAILABLE = "Wallet positions are not available yet in Ask AI. Avana reads them from the chain, which is coming soon."

async function walletDataUnavailable(ctx: PortfolioReadCtx) {
  const wallet = await getSessionWallet(ctx)
  if (!wallet) return { walletRequired: true as const, message: ASK_AI_WALLET_REQUIRED }
  return { unavailable: true as const, message: WALLET_DATA_UNAVAILABLE }
}

type WalletToolAnswer = { walletRequired?: true; unavailable?: true; message?: string; [field: string]: unknown }

/** A turn's wallet read: from the Sandbox tab's snapshot when the turn carries one, otherwise not available yet. */
async function walletReadForTurn(
  ctx: Pick<QueryCtx, "db">,
  turnId: Id<"askAITurns">,
  fromSandbox: (snapshot: SandboxSnapshot, prompt: string) => WalletToolAnswer,
): Promise<WalletToolAnswer> {
  const turn = await readRunningTurn(ctx, turnId)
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

/**
 * Where a transaction made outside Avana can be looked up: the wallet's page on the network's explorer, and a hash's
 * own page when they gave one. Avana's Activity holds only what was done in Avana.
 */
async function explorerPagesFor(ctx: QueryCtx, wallet: string | undefined, hash: string | undefined) {
  const links = (await readExplorers(ctx)).map((row) => explorerLinks(row.explorerUrl)).find((row) => row !== null)
  if (!links) return undefined
  const walletPage = wallet ? links.address(wallet) : undefined
  const txPage = hash ? links.tx(hash) : undefined
  return walletPage || txPage ? { ...(walletPage ? { walletPage } : {}), ...(txPage ? { txPage } : {}) } : undefined
}

export const activityForTurn = internalQuery({
  // `oneTransaction`: they ask about one transaction they made, so the explorer pages come too (with its hash when they gave one).
  args: { turnId: v.id("askAITurns"), limit: v.optional(v.number()), oneTransaction: v.optional(v.object({ hash: v.optional(v.string()) })) },
  handler: async (ctx, { turnId, limit, oneTransaction }) => {
    const turn = await readRunningTurn(ctx, turnId)
    const shot = turn.sandboxSnapshot
    // A connected wallet's tab that has not read its Activity yet sends none: the indexed rows answer instead, unless the tab is still reading it (then an older indexed row is never given as the latest).
    const tabStillReading = shot ? positionsStillLoading(shot) || (shot.notReadYet ?? []).some((part) => /activity/i.test(part)) : false
    const explorer = oneTransaction ? await explorerPagesFor(ctx, turn.wallet, oneTransaction.hash) : undefined
    if (shot && (tabStillReading || !(shot.source === "wallet" && !shot.activity?.length && turn.wallet)))
      return { ...sandboxActivity(shot, limit), ...(explorer ? { explorer } : {}) }
    if (!turn.wallet) return { walletRequired: true as const, message: ASK_AI_WALLET_REQUIRED }
    const rows = await chainActivity(ctx, turn.wallet, limit)
    // The token prices the asker's app values rows at: the tab's own, else the app's live ones.
    const appPrices = shot?.prices?.length
      ? null
      : new Map((await readPriceSnapshot(ctx)).prices.flatMap((row) => (row.status !== "invalid" && row.priceUsd > 0 ? [[row.symbol.toLowerCase(), row.priceUsd] as const] : [])))
    const priceOf = (symbol: string) => (shot && !appPrices ? snapshotPriceUsd(shot, symbol) : appPrices?.get(symbol.toLowerCase()))
    return {
      ...(explorer ? { explorer } : {}),
      dataSource: "onchain",
      timeNote: activityTimeNote(shot?.timeZone),
      amountsNote: ACTIVITY_AMOUNTS_NOTE,
      rows: rows.map(({ amountLabel: _label, tokenAmountLabel, tokenSymbol, amountUsd, walletLabel: _wallet, txHashShort: _short, source: _source, ...row }) => ({
        ...row,
        at: localTimeLabel(row.at, shot?.timeZone) ?? row.at,
        ...(tokenSymbol ? { tokenSymbol } : {}),
        ...activityAmounts({ amountUsd, amount: tokenAmountLabel, tokenSymbol }, priceOf),
      })),
    }
  },
})

export const portfolio = query({ args: {}, handler: (ctx) => walletDataUnavailable(ctx) })

export const portfolioForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: (ctx, { turnId }) =>
    walletReadForTurn(ctx, turnId, (snapshot, prompt) => portfolioForQuestion(sandboxPortfolio(snapshot), prompt)),
})

/** The signed-in wallet's membership discount, as the card's fee row takes it off (wallet/membership.get). */
export const memberDiscountForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => {
    const wallet = await readRunningTurnWallet(ctx, turnId)
    return wallet ? await discountBpsOf(ctx, wallet, Date.now()) : 0
  },
})

/**
 * The token prices the asker's app shows: those sent with the turn, else (signed out, no positions sent) the app's
 * own live prices, the ones its pages read, so a chart ends on the price the page shows either way.
 */
export const appPricesForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => {
    const sent = (await readRunningTurn(ctx, turnId)).sandboxSnapshot?.prices ?? []
    if (sent.length) return sent
    return (await readPriceSnapshot(ctx)).prices.flatMap((row) =>
      row.status !== "invalid" && Number.isFinite(row.priceUsd) && row.priceUsd > 0 ? [{ symbol: row.symbol, priceUsd: row.priceUsd }] : [],
    )
  },
})

export const standingContextForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => {
    const turn = await readRunningTurn(ctx, turnId)
    // A chain tab's page rows name the tokens its Borrow markets lend.
    if (turn.sandboxSnapshot) return standingContext(turn.sandboxSnapshot, turn.pageMarkets ?? [])
    if (!turn.wallet) return null
    const onchain = await chainSnapshot(ctx, turn.wallet)
    return onchain ? { ...standingContext(onchain, turn.pageMarkets ?? []), simulated: false, dataSource: "onchain", note: CHAIN_NOTE } : null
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
  positionId: v.optional(v.string()),
  additionalBorrowAmount: v.number(),
  borrowAsset: v.optional(v.string()),
  /** The amount is in dollars, not in the token. */
  usd: v.optional(v.boolean()),
  projectionDays: v.optional(v.number()),
}

export const simulateBorrow = query({ args: simulateBorrowArgs, handler: (ctx) => walletDataUnavailable(ctx) })

export const simulateBorrowForTurn = internalQuery({
  args: { turnId: v.id("askAITurns"), ...simulateBorrowArgs },
  handler: (ctx, { turnId, ...input }) => walletReadForTurn(ctx, turnId, (snapshot, prompt) => sandboxBorrowSimulation(snapshot, input, prompt)),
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
    walletReadForTurn(ctx, turnId, (snapshot) => sandboxStressWithSteps(snapshot, assetPriceChanges)),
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

// Match on the payload's project/symbol/chain: the snapshot `key` is often an opaque hash ("defillama:0x…"), so key+source alone never finds a pool by name.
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

const plainToken = (token: string) => token.replace(/^w(eth|btc)$/, "$1")

export function marketRowScore(
  market: { symbol?: unknown; borrowAprPct?: unknown; borrowApyPct?: unknown; venueLabel?: unknown; spokeName?: unknown },
  searchTerms: readonly string[],
  wantsBorrow: boolean,
): number {
  const symbol = typeof market.symbol === "string" ? market.symbol.toLowerCase() : ""
  const exact = symbol.length > 0 && searchTerms.includes(symbol) ? 2 : 0
  const borrowRate = market.borrowApyPct ?? market.borrowAprPct
  const borrow = wantsBorrow && typeof borrowRate === "number" && Number.isFinite(borrowRate) ? 3 : 0
  // An LP market whose whole pair the question writes ("GHO/USDC Uniswap v3"): that market first, and its venue's before another venue's.
  const pair = symbol.includes("/") ? symbol.split("/").map((token) => plainToken(token.trim())).filter(Boolean) : []
  const terms = new Set(searchTerms.map(plainToken))
  const pairNamed = pair.length >= 2 && pair.every((token) => terms.has(token)) ? 3 : 0
  const venue = `${typeof market.venueLabel === "string" ? market.venueLabel : ""} ${typeof market.spokeName === "string" ? market.spokeName : ""}`.toLowerCase()
  const venueNamed = pairNamed && searchTerms.some((term) => !pair.includes(plainToken(term)) && new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(venue)) ? 1 : 0
  return exact + borrow + pairNamed + venueNamed
}

type RankedMarket = {
  scope?: unknown
  slug?: unknown
  name?: unknown
  symbol?: unknown
  venueLabel?: unknown
  supplyApyPct?: unknown
  borrowAprPct?: unknown
  borrowApyPct?: unknown
  tvlUsd?: unknown
}

const finiteRate = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null)
const positiveRate = (value: unknown): number | null => (finiteRate(value) !== null && (value as number) > 0 ? (value as number) : null)

export function marketsForQuestion<T extends RankedMarket>(
  markets: readonly T[],
  searchTerms: readonly string[],
  wants: { borrow: boolean; yield: boolean; list?: boolean; every?: boolean },
  limit: number,
): T[] {
  const symbolNamed = markets.some((market) => typeof market.symbol === "string" && searchTerms.includes(market.symbol.toLowerCase()))
  // "Every Earn market" names no token: its words ("earn", "chart") never pick rows by a slug that happens to hold them.
  const wholeKind = wants.every === true && (wants.borrow || wants.yield) && !symbolNamed
  const named = wholeKind
    ? []
    : markets.filter((market) => {
        const haystack = `${market.slug ?? ""} ${market.name ?? ""} ${market.symbol ?? ""} ${market.venueLabel ?? ""}`.toLowerCase()
        return searchTerms.some((term) => haystack.includes(term))
      })
  if (named.length > 0) {
    return named
      .map((market, index) => ({ market, index, score: marketRowScore(market, searchTerms, wants.borrow) }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map(({ market }) => market)
      // Every named row is listed (the limit cuts only the unnamed fallback): "USDC rates" listed 5 of the USDC Spokes.
      .slice(0, Math.max(limit, MARKET_ROWS_MAX))
  }
  // "Show me Avana's market list" names none and asks no rate: every market, as the pages list them (a Sepolia guest's answer said there was no list).
  if (!wants.borrow && !wants.yield) return wants.list ? markets.slice(0, Math.max(limit, MARKET_ROWS_MAX)) : []
  const rateOf = (market: T) => (wants.borrow ? (market.borrowApyPct ?? market.borrowAprPct) : market.supplyApyPct)
  // Every market of the kind is listed, one at 0% too; a pick of the best leaves out a row with no rate.
  const rate = (market: T) => (wholeKind ? finiteRate(rateOf(market)) : positiveRate(rateOf(market)))
  const size = (market: T) => (typeof market.tvlUsd === "number" && Number.isFinite(market.tvlUsd) ? market.tvlUsd : 0)
  // A deposit APY is an Earn row's: a Spoke row carries its Hub's supply rate too, and took an Earn row's place in the cut.
  const earnOnly = !wants.borrow && markets.some((market) => market.scope === "lend")
  return markets
    .filter((market) => rate(market) !== null && (!earnOnly || market.scope === "lend"))
    .sort((a, b) => (wants.borrow ? rate(a)! - rate(b)! : rate(b)! - rate(a)!) || size(b) - size(a))
    // "Every Earn market" is every one of them: a cut to the best 10 left out the six stablecoins.
    .slice(0, wholeKind ? Math.max(limit, MARKET_ROWS_MAX) : limit)
}

const pairKey = (pair: string) =>
  pair
    .toLowerCase()
    .replace(/\s+lps?$/i, "")
    .split("/")
    .map((token) => plainToken(token.trim()))
    .filter(Boolean)
    .sort()
    .join("/")

/**
 * An LP market's figures as its page shows them, where the asker's tab sent that market's row: its Fee APY (a test
 * network's pages show their own listed fee rate), Total Pledged, Total Borrowed and Utilization. The backend's row
 * keeps its own figure for any the tab did not send.
 */
export function withPagePoolFigures<R extends { scope?: unknown; symbol?: unknown; name?: unknown; spokeName?: unknown; venueLabel?: unknown }>(
  markets: readonly R[],
  pageRows: readonly PageMarketRow[],
): R[] {
  const shown = pageRows.filter((row) => row.kind === "borrow" && row.collateral)
  if (!shown.length) return [...markets]
  return markets.map((market) => {
    if (market.scope !== "pool") return market
    const pair = pairKey(String(market.symbol ?? market.name ?? ""))
    const sameLp = shown.filter((row) => pairKey(row.collateral!) === pair)
    const spoke = borrowListSpoke(typeof market.spokeName === "string" ? market.spokeName : undefined)?.toLowerCase()
    const page = sameLp.find((row) => spoke && row.spoke?.toLowerCase() === spoke) ?? (sameLp.length === 1 ? sameLp[0] : undefined)
    if (!page) return market
    return {
      ...market,
      ...(page.supplyApyPct !== undefined ? { lpFeeApyPct: page.supplyApyPct } : {}),
      ...(page.pledgedUsd !== undefined ? { tvlUsd: page.pledgedUsd } : {}),
      ...(page.borrowedUsd !== undefined ? { borrowedUsd: page.borrowedUsd } : {}),
      ...(page.utilizationPct !== undefined ? { utilizationPct: page.utilizationPct } : {}),
    }
  })
}

export const searchMarkets = internalQuery({
  args: { query: v.string(), limit: v.optional(v.number()) },
  handler: (ctx, args) => searchMarketsFor(ctx, args),
})

/** An LP market question: the markets search, each LP market with the figures its page shows the asker. */
export const searchPoolsForTurn = internalQuery({
  args: { turnId: v.id("askAITurns"), query: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { turnId, query: text, limit }) => {
    const turn = await readRunningTurn(ctx, turnId)
    const found = await searchMarketsFor(ctx, { query: text, limit })
    const inSandbox = turn.sandboxSnapshot && turn.sandboxSnapshot.source !== "wallet"
    return inSandbox ? found : { ...found, markets: withPagePoolFigures(found.markets, turn.pageMarkets ?? []) }
  },
})

export function asksOtherProtocol(text: string): boolean {
  return /\b(?:aave|compound|morpho|spark)\b/i.test(text) && !/\bavana\b/i.test(text)
}

type PageMarketRow = NonNullable<SandboxSnapshot["markets"]>[number]

const BORROW_ROW_WORDS = /\b(?:borrow\w*|debt|loans?|cheapest|spokes?)\b/i
// LP, Leverage, Umbrella and Earn rows are built by the pages from more than the Borrow list holds: those questions keep the market search.
const OTHER_ROW_WORDS =
  /\b(?:lps?|pools?|pairs?|collateral|pledg\w*|ltv|liquidation|loops?|looping|leverage|multipl\w*|umbrella|earn\w*|deposit\w*|suppl\w*|lend\w*|yields?)\b|[a-z0-9.]+\s*\/\s*[a-z0-9.]+/i

/** A question the Borrow list's Spoke rows answer: a borrow rate, its risk premium, the cheapest Spoke. */
export const asksBorrowRows = (text: string): boolean =>
  (asksBorrowPremium(text) || BORROW_ROW_WORDS.test(text) || BORROW_WORDS.test(text)) && !OTHER_ROW_WORDS.test(text) && !DEPOSIT_WORDS.test(text)

const finiteOrUndefined = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined)
const cutText = (value: string) => value.slice(0, SANDBOX_SNAPSHOT_LIMITS.text)

/**
 * The Borrow list's Spoke rows, as a chain tab sends them, from the backend's own markets: the borrow APY and the
 * "+X%" the list shows (`withPageRates`), named by Spoke. A turn with no page rows (a Sepolia guest's) gets the same
 * answer and card as one with them, never the bare market rows.
 */
export function chainBorrowRows(
  world: Parameters<typeof spokeNameOf>[0],
  rows: ReadonlyArray<Parameters<typeof withPageRates>[0][number] & { name?: string; spokeId?: string; borrowedUsd?: number; path?: string }>,
): PageMarketRow[] {
  return withPageRates(rows, rows).flatMap((row): PageMarketRow[] => {
    if (row.scope !== "asset" || !row.slug || !row.symbol) return []
    const named = row.spokeId && row.chainId !== undefined ? spokeNameOf(world, row.chainId, row.spokeId) : undefined
    // A Leverage Spoke's pools are all Leverage markets': the Borrow page lists no group for it ("Uniswap v4 Dynamic Stable" stood in the GHO borrow card).
    if (named && /\bLoop\b/.test(named)) return []
    // As the Borrow list names a Spoke (webapp `borrowSpokeName`).
    const spoke = named?.trim().replace(/\bLoop\b/, "Dynamic").replace(/\s+LPs?$/i, "").trim()
    const path = appMarketPath(row.path)
    const rated = row as typeof row & { borrowApyPct?: number; riskPremiumPct?: number; riskPremiumMinPct?: number; riskPremiumMaxPct?: number }
    const figures = {
      borrowApyPct: finiteOrUndefined(rated.borrowApyPct),
      riskPremiumPct: finiteOrUndefined(rated.riskPremiumPct),
      riskPremiumMinPct: finiteOrUndefined(rated.riskPremiumMinPct),
      riskPremiumMaxPct: finiteOrUndefined(rated.riskPremiumMaxPct),
      borrowedUsd: finiteOrUndefined(row.borrowedUsd),
    }
    return [
      {
        kind: "borrow",
        name: cutText(row.symbol),
        slug: cutText(row.slug),
        ...(spoke ? { spoke: cutText(spoke) } : {}),
        ...(path && path.length <= SANDBOX_SNAPSHOT_LIMITS.text ? { path } : {}),
        ...Object.fromEntries(Object.entries(figures).filter(([, value]) => value !== undefined)),
      },
    ]
  })
}

/** A Spoke's name as the Borrow list writes it (webapp `borrowSpokeName`): "Uniswap v4 Loop Stable LPs" is "Uniswap v4 Dynamic Stable". */
const borrowListSpoke = (name: string | undefined) => name?.trim().replace(/\bLoop\b/, "Dynamic").replace(/\s+LPs?$/i, "").trim() || undefined

/**
 * Every LP market as the Borrow page's venue groups list it, from the backend's own markets: its venue (the Spoke), the
 * pair, the LP pledged there (its "Total Pledged") and what the venue still lends against it ("Available"). The venues
 * with the most pledged come first.
 */
export function chainLpVenueRows(
  world: Parameters<typeof spokeNameOf>[0],
  rows: ReadonlyArray<{ scope: string; slug: string; name?: string; symbol?: string; chainId?: number; spokeId?: string; spokeName?: string; tvlUsd?: number; availableUsd?: number; path?: string }>,
): PageMarketRow[] {
  const venues = rows.flatMap((row): PageMarketRow[] => {
    const pair = (row.name || row.symbol || "").replace(/\s+LPs?$/i, "").trim()
    if (row.scope !== "pool" || !row.slug || !pair) return []
    const spoke = borrowListSpoke((row.spokeId && row.chainId !== undefined ? spokeNameOf(world, row.chainId, row.spokeId) : undefined) ?? row.spokeName)
    if (!spoke) return []
    const path = appMarketPath(row.path)
    return [
      {
        kind: "borrow",
        name: cutText(pair),
        slug: cutText(row.slug),
        spoke: cutText(spoke),
        collateral: cutText(pair),
        ...(path && path.length <= SANDBOX_SNAPSHOT_LIMITS.text ? { path } : {}),
        ...Object.fromEntries(
          Object.entries({ pledgedUsd: finiteOrUndefined(row.tvlUsd), availableUsd: finiteOrUndefined(row.availableUsd) }).filter(([, value]) => value !== undefined),
        ),
      },
    ]
  })
  const pledgedBySpoke = new Map<string, number>()
  for (const row of venues) pledgedBySpoke.set(row.spoke!, (pledgedBySpoke.get(row.spoke!) ?? 0) + (row.pledgedUsd ?? 0))
  return venues.sort(
    (a, b) => pledgedBySpoke.get(b.spoke!)! - pledgedBySpoke.get(a.spoke!)! || a.spoke!.localeCompare(b.spoke!) || (b.pledgedUsd ?? 0) - (a.pledgedUsd ?? 0),
  )
}

/** "Is there a PEPE / WETH market?": whether a market is listed here is answered from every market the network lists. */
const ASKS_LISTED =
  /\b(?:is there|are there|do you (?:have|list|support|offer|accept|take)|does avana (?:have|list|support|offer|accept|take)|can i (?:use|deposit|borrow|pledge|supply|lend|swap)|accepts?|accepted|supports?|supported|exists?|listed|available on avana)\b/i

/** How the model reads `listedOnThisNetwork`: a token in none of the lists is not on Avana, said plainly ("can't confirm whether Avana accepts PEPE"). */
const LISTED_NOTE =
  "listedOnThisNetwork names every market this network lists, by page: a token or market in none of them is not listed on Avana here. Say so plainly (\"PEPE isn't listed on Avana\"), never that you can't confirm or verify it."

/** Every market this network lists, by page, as their lists name them. */
export function listedMarkets(rows: ReadonlyArray<{ scope: string; name?: string; symbol?: string }>) {
  const names = (scope: string) => [...new Set(rows.filter((row) => row.scope === scope).map((row) => cutText(row.name || row.symbol || "")).filter(Boolean))].slice(0, 80)
  return { earn: names("lend"), borrowAgainstLps: names("pool"), leverage: names("multiply") }
}

export const searchMarketsForTurn = internalQuery({
  args: { turnId: v.id("askAITurns"), query: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { turnId, query: text, limit }) => {
    const turn = await readRunningTurn(ctx, turnId)
    if (turn.sandboxSnapshot && asksOwnLoans(text)) return { pageRows: true as const, note: "The user's own loans hold their rates; no market is listed.", markets: [], providerData: [] }
    // Only a price: a question that also asks a rate or a market keeps its market rows beside the price.
    const priceQuestion = /\b(?:price|prices|priced|worth|quote|trading at)\b/i.test(text) && !asksMarketFigures(text)
    // A question about another protocol's markets reads that protocol's data, never the Sandbox's: "What are Aave's USDC supply and borrow rates on Ethereum?" was answered with Sandbox Spokes.
    const otherProtocol = asksOtherProtocol(text)
    const sandbox = turn.sandboxSnapshot && !priceQuestion && !otherProtocol ? sandboxMarkets(turn.sandboxSnapshot, text) : null
    if (sandbox) return sandbox
    if (!otherProtocol && asksUmbrellaRates(text)) return { ...pageMarketsAnswer(turn.pageMarkets ?? [], text, turn.sandboxSnapshot), providerData: [] }
    const inSandbox = turn.sandboxSnapshot && turn.sandboxSnapshot.source !== "wallet"
    // "The LP venues on Avana, with what is available and pledged in each": every venue, from the backend's own markets, unless the page rows hold the venues of an LP the question names.
    if (!inSandbox && !priceQuestion && !otherProtocol && asksLpVenues(text) && !turn.pageMarkets?.some((row) => row.collateral)) {
      const world = await loadWorld(ctx)
      const rows = await snapshotRows(ctx, world, Math.floor(Date.now() / 1000))
      const venues = chainLpVenueRows(world, rows)
      const borrowable = [...new Set(rows.flatMap((row) => (row.scope === "asset" && row.symbol ? [row.symbol] : [])))]
      if (venues.length) return { ...lpVenuesAnswer(venues, borrowable), providerData: [] }
    }
    // No page rows on a chain turn: the Borrow list's rows from the backend's own markets, as a tab with them answers.
    if (!inSandbox && !turn.pageMarkets?.length && !priceQuestion && !otherProtocol && asksBorrowRows(text)) {
      const world = await loadWorld(ctx)
      const rows = chainBorrowRows(world, await snapshotRows(ctx, world, Math.floor(Date.now() / 1000)))
      if (rows.length) return { ...pageMarketsAnswer(rows, text), providerData: [] }
    }
    const chain = await searchMarketsFor(ctx, { query: text, limit })
    if (turn.pageMarkets?.length && !inSandbox && !priceQuestion && !otherProtocol) {
      const answer = pageMarketsAnswer(turn.pageMarkets, text)
      if (!ASKS_LISTED.test(text)) return { ...answer, providerData: chain.providerData }
      const world = await loadWorld(ctx)
      const listed = listedMarkets(await snapshotRows(ctx, world, Math.floor(Date.now() / 1000)))
      return { ...answer, listedOnThisNetwork: listed, note: [...answer.note, LISTED_NOTE], providerData: chain.providerData }
    }
    // In Sandbox the chain's Avana markets are Sepolia's, never the Sandbox's: only prices and reference rows stay.
    if (turn.sandboxSnapshot && turn.sandboxSnapshot.source !== "wallet") return withoutChainMarkets(chain)
    // A turn with no page rows (a guest's) is told what is listed too.
    if (!otherProtocol && ASKS_LISTED.test(text)) {
      const world = await loadWorld(ctx)
      return { ...chain, listedOnThisNetwork: listedMarkets(await snapshotRows(ctx, world, Math.floor(Date.now() / 1000))), note: [LISTED_NOTE] }
    }
    return chain
  },
})

/** The LP venue rows the turn's own page rows hold (the Sandbox's, or a chain tab's), saved with the answer for the app's venue figures. */
export const lpVenuesForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => {
    const turn = await readRunningTurn(ctx, turnId)
    const inSandbox = turn.sandboxSnapshot && turn.sandboxSnapshot.source !== "wallet"
    return lpVenueRows(inSandbox ? (turn.sandboxSnapshot?.markets ?? []) : (turn.pageMarkets ?? []))
  },
})

export const pledgeTargetsForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: (ctx, { turnId }) => walletReadForTurn(ctx, turnId, sandboxPledgeTargets),
})

export const loopMarketsForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }) => {
    const turn = await readRunningTurn(ctx, turnId)
    const shot = turn.sandboxSnapshot
    // A chain tab sends its Loop list as the page's rows, a guest's too: "Loop $200 on USDC/USDT" on Sepolia found no market to open its card on.
    const listedRows = [...(shot?.markets ?? []), ...(shot && shot.source !== "wallet" ? [] : (turn.pageMarkets ?? []))].filter((row) => row.kind === "loop")
    return {
      markets: [
        ...(shot?.loops ?? []).flatMap((row) => (row.marketId ? [{ pair: row.pair, marketId: row.marketId, held: true }] : [])),
        ...listedRows.map((row) => ({ pair: row.name, marketId: row.slug, held: false })),
      ],
      listed: listedRows.length > 0,
    }
  },
})

export const actionTargetsForTurn = internalQuery({
  args: { turnId: v.id("askAITurns") },
  handler: async (ctx, { turnId }): Promise<{ snapshot: SandboxSnapshot | null; wallet: boolean; loading?: true }> => {
    const turn = await readRunningTurn(ctx, turnId)
    if (turn.sandboxSnapshot && positionsStillLoading(turn.sandboxSnapshot)) return { snapshot: null, wallet: Boolean(turn.wallet), loading: true }
    if (turn.sandboxSnapshot) return { snapshot: turn.sandboxSnapshot, wallet: Boolean(turn.wallet) }
    if (!turn.wallet) return { snapshot: null, wallet: false }
    return { snapshot: (await chainSnapshot(ctx, turn.wallet)) ?? null, wallet: true }
  },
})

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
    return { ok: result.ok, status: result.outcome.status }
  },
})

const chartRange = v.union(v.literal("1D"), v.literal("7D"), v.literal("30D"), v.literal("90D"), v.literal("1Y"))
const chartPoints = v.array(v.object({ t: v.number(), v: v.number() }))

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

export const aaveRead = internalQuery({
  args: { key: v.string(), now: v.number() },
  handler: async (ctx, { key, now }): Promise<string | null> => {
    const row = await ctx.db.query("askAIAaveReads").withIndex("by_key", (q) => q.eq("key", key)).first()
    return row && now - row.fetchedAt < AAVE_SHARED_READ_MS ? row.json : null
  },
})

export const saveAaveRead = internalMutation({
  args: { key: v.string(), json: v.string() },
  handler: async (ctx, { key, json }) => {
    const row = await ctx.db.query("askAIAaveReads").withIndex("by_key", (q) => q.eq("key", key)).first()
    const now = Date.now()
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

const NETWORK_NAMES: Record<number, string> = { 1: "Ethereum", 11155111: "Ethereum Sepolia", 8453: "Base", 84532: "Base Sepolia" }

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
/** A question for the markets themselves, or their list, in the app's languages. */
const MARKET_LIST_WORDS = /\bmarkets\b|\bmarket\s+list\b|\blist\s+of\s+(?:the\s+)?markets?\b|(?<!\p{L})(?:mercados|march[ée]s|m[äa]rkte|markten|pasar-pasar)(?!\p{L})/iu
const MAX_MARKET_TERMS = 80

async function searchMarketsFor(ctx: QueryCtx, { query: rawQuery, limit }: { query: string; limit?: number }) {
  {
    // The whole question comes in: a long one is read from its start, never refused (it failed the turn).
    const queryText = rawQuery.trim().toLowerCase().slice(0, MAX_MARKET_QUERY)
    if (!queryText) throw new Error("Market query is empty")
    const boundedLimit = Math.min(Math.max(limit ?? 10, 1), 20)
    const terms = [...new Set(queryText.split(/[^\p{L}\p{N}]+/u).filter(Boolean))].slice(0, MAX_MARKET_TERMS)
    const meaningfulTerms = terms.filter((term) => term.length >= 3 && !ASK_AI_SEARCH_STOPWORDS.has(term))
    const searchTerms = (meaningfulTerms.length > 0 ? meaningfulTerms : terms).map(
      (term) => ASK_AI_SEARCH_TERM_ALIASES.get(term) ?? term,
    )
    // Bias the ranking by question kind, so a "pools" question surfaces pools and a "price" question token prices even when both match the same asset term.
    const wantsPools = /\b(pool|pools|liquidity|tvl|lp)\b/.test(queryText)
    // In every language the app speaks: "le meilleur rendement de dépôt" read no market at all.
    const wantsBorrow = /\b(borrow|borrowing|debt|loan)\b/.test(queryText) || BORROW_WORDS.test(queryText)
    const wantsYield =
      /\b(yield|yields|apr|apy|rate|rates|lend|lending|supply|borrow|pay|pays|earn|deposit|deposits)\b/.test(queryText) ||
      wantsBorrow ||
      DEPOSIT_WORDS.test(queryText) ||
      RATE_WORDS.test(queryText)
    const wantsPrice =
      /\b(price|prices|worth|value|quote)\b/.test(queryText) || (/\bcosts?\b/.test(queryText) && !wantsBorrow && !wantsYield)
    const wantsAaveProtocol =
      /\b(?:on|from|at)\s+aave\b/.test(queryText) ||
      /\baave(?:\s+v[34])?\s+(?:lend|lending|market|markets|pool|pools|apy|apr|rate|rates)\b/.test(queryText)
    const wantsMarketList = MARKET_LIST_WORDS.test(queryText)
    const wantsEvery = /\b(?:all|every|each)\b/.test(queryText)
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

    // Price questions are the highest-volume Ask AI read, so resolve ONLY the symbols named in the prompt through indexes — collecting every price and history point per request does not stay O(symbols requested) as the cache grows.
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

    if (wantsPrice && scoredPrices.length > 0 && !wantsYield) {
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
    const markets = withPageRates(marketRows.rows, marketRows.rows)
    // Labelled after the pick, so a venue name ("Earn · …") never makes a row match the question.
    const matchingMarkets =
      wantsAaveProtocol || wantsAaveOnly
        ? []
        : marketsForQuestion(markets, searchTerms, { borrow: wantsBorrow, yield: wantsYield, list: wantsMarketList, every: wantsEvery }, boundedLimit).map((row) =>
            labelledMarketRow(marketRows.world, row),
          )

    // Score canonical prices and cached snapshots on the SAME scale before ranking, or token prices (added first) crowd out deep pools.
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

    // A price the question names comes first, so the other rows never crowd it out.
    const named = wantsPrice ? scoredPrices.slice(0, boundedLimit) : []
    const providerData = [...named.map((entry) => entry.row), ...[...(wantsPrice ? [] : scoredPrices), ...scoredSnapshots]
      .sort((a, b) => {
        if (minimumYieldPct !== null && "yieldPct" in a && "yieldPct" in b) {
          const aMeets = a.yieldPct >= minimumYieldPct
          const bMeets = b.yieldPct >= minimumYieldPct
          if (aMeets !== bMeets) return aMeets ? -1 : 1
          if (a.yieldPct !== b.yieldPct) return b.yieldPct - a.yieldPct
        }
        return b.matched - a.matched || b.boost - a.boost || b.exact - a.exact || b.size - a.size
      })
      .map((entry) => entry.row)].slice(0, boundedLimit)

    return { markets: matchingMarkets, providerData }
  }
}

export const poolMetrics = internalQuery({
  args: { marketId: v.string() },
  handler: async (ctx, { marketId }) => {
    const normalizedId = marketId.trim().toLowerCase()
    if (!normalizedId || normalizedId.length > 160) throw new Error("Market ID is invalid")
    const snapshots = await ctx.db.query("askAIMarketSnapshots").withIndex("by_fetched_at").order("desc").take(100)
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

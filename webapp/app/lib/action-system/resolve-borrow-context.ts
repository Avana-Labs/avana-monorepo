import { fixedDigits } from "@/app/lib/format"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model"
import { networkLabel } from "@/app/lib/chains"
import { calculateMarketCreditMetrics, currentCollateralValueUsd6, currentDebtValueUsd6, formatFixed } from "@/app/lib/borrow-system/model"
import { formatActionUsd } from "@/app/lib/action-system/formatters"
import { formatLendMarketDropdownSublabel } from "@/app/lib/lend-system/market-labels"
import { selectRewardClaimableTotals } from "@/app/lib/borrow-system/home-runtime"
import { formatBorrowMarketContext } from "@/app/lib/borrow-system/market-labels"
import { borrowApyFigures, borrowablePremiumLabel, type PremiumApyRange } from "@/app/lib/borrow-market-rows"
import { getWalletLpBalanceUsd } from "@/app/lib/borrow-system/wallet-lp-balances"

function normalizeBorrowAssetKey(value: string) {
  return value.trim().toLowerCase()
}

/**
 * The borrow asset once the collateral changes to `poolId`: the same base asset on the new pool's Spoke when that
 * collateral can lend it; none when it cannot, with the asset's symbol so the page can ask for another one (it must
 * never switch silently: USDC became GHO and the GHO borrow was executed, anvil-qa F-056); and the market's first
 * borrowable token when nothing was chosen.
 */
export function borrowAssetForPool(
  state: BorrowSystemState,
  currentAssetId: string,
  poolId: string,
  firstTokenId?: string,
): { assetId: string; unavailableSymbol: string | null } {
  const chosen = currentAssetId.trim()
  if (chosen) {
    // A scoped id (`spoke:gho`) never matches another Spoke: look the asset up by its base asset there too.
    const base = state.assets[chosen]?.baseAssetId ?? chosen
    const kept = resolveBorrowAssetId(state, chosen, poolId) || resolveBorrowAssetId(state, base, poolId)
    if (kept) return { assetId: kept, unavailableSymbol: null }
    return { assetId: "", unavailableSymbol: state.assets[chosen]?.symbol ?? chosen }
  }
  return { assetId: firstTokenId ? resolveBorrowAssetId(state, firstTokenId, poolId) : "", unavailableSymbol: null }
}

/**
 * Whether a debt is in `rawAssetId`: its scoped id, base asset or symbol. Ask AI's Repay names the asset (`gho`), which
 * resolves to one Spoke's id; a debt on another Spoke's GHO was missed and the card fell back to "Borrow GHO".
 */
export function debtMatchesAsset(state: BorrowSystemState, debtAssetId: string, rawAssetId: string) {
  const wanted = normalizeBorrowAssetKey(rawAssetId)
  if (!wanted) return false
  const wantedAsset = state.assets[rawAssetId.trim()]
  const keys = new Set([wanted, ...(wantedAsset ? [wantedAsset.baseAssetId, wantedAsset.symbol].map(normalizeBorrowAssetKey) : [])])
  const asset = state.assets[debtAssetId]
  const own = [debtAssetId, ...(asset ? [asset.baseAssetId, asset.symbol] : [])].map(normalizeBorrowAssetKey)
  return own.some((key) => keys.has(key)) || keys.has(normalizeBorrowAssetKey(debtAssetId.split(":").pop() ?? ""))
}

/** Map short route params (`usdc`) to scoped engine asset ids (`uni-v3-bluechip:usdc`). */
export function resolveBorrowAssetId(state: BorrowSystemState, rawAssetId: string, marketId?: string) {
  const trimmed = rawAssetId.trim()
  if (!trimmed) return trimmed

  const normalized = normalizeBorrowAssetKey(trimmed)

  const matchesNormalized = (assetId: string) => {
    const asset = state.assets[assetId]
    if (!asset) return false
    return (
      normalizeBorrowAssetKey(asset.id) === normalized ||
      normalizeBorrowAssetKey(asset.baseAssetId) === normalized ||
      normalizeBorrowAssetKey(asset.symbol) === normalized ||
      asset.id.toLowerCase().endsWith(`:${normalized}`)
    )
  }

  if (marketId) {
    const market = state.markets[marketId]
    if (market) {
      const asset = state.assets[trimmed]
      if (asset && asset.spokeId === market.spokeId && market.relations.supportedBorrowAssetIds.includes(trimmed)) {
        return trimmed
      }

      const scoped = `${market.spokeId}:${normalized}`
      if (state.assets[scoped] && market.relations.supportedBorrowAssetIds.includes(scoped)) {
        return scoped
      }

      const supported = market.relations.supportedBorrowAssetIds.find((assetId) => matchesNormalized(assetId))
      if (supported) return supported
    }

    return ""
  }

  if (state.assets[trimmed]) return trimmed

  const direct = Object.values(state.assets).find((asset) => normalizeBorrowAssetKey(asset.id) === normalized)
  if (direct) return direct.id

  const fallback = Object.values(state.assets).find((asset) => {
    return (
      normalizeBorrowAssetKey(asset.baseAssetId) === normalized ||
      normalizeBorrowAssetKey(asset.symbol) === normalized ||
      asset.id.toLowerCase().endsWith(`:${normalized}`)
    )
  })

  return fallback?.id ?? (state.assets[trimmed] ? trimmed : "")
}

type BorrowContextSession = {
  state: BorrowSystemState
  marketSummaries: Array<{
    id: string
    name: string
    venue: string
    feeTier: string
  }>
  collateralPools: Array<{ id: string }>
  getBorrowableAssetsForMarket: (marketId?: string) => Array<BorrowContextAsset>
  borrowableAssets: Array<BorrowContextAsset>
}

/** A borrowable as the picker reads it: its rate with the premium fields the Borrow list reads (`BorrowableAsset`). */
type BorrowContextAsset = {
  id: string
  name: string
  symbol: string
  borrowApr: number
  riskPremiumAprPct?: number
  riskPremiumRange?: PremiumApyRange | null
}

/** A borrow asset's available market liquidity in USD: the picker's "liquidity" figure and the cap on Max borrow. */
export function assetAvailableUsd(state: BorrowSystemState, assetId: string) {
  const asset = state.assets[assetId]
  if (!asset) return null
  return Number.parseFloat(formatFixed(asset.snapshot.availableLiquidityUsd6, 6))
}

function borrowMarketCandidates(session: BorrowContextSession, preferredMarketId?: string) {
  return [
    preferredMarketId,
    ...session.collateralPools.map((pool) => pool.id),
    ...session.marketSummaries.map((market) => market.id),
  ].filter((marketId, index, entries): marketId is string => Boolean(marketId) && entries.indexOf(marketId) === index)
}

function resolveBorrowSelectionInMarket(session: BorrowContextSession, tokenId: string, marketId: string) {
  const assetId = resolveBorrowAssetId(session.state, tokenId, marketId)
  if (!assetId) return null

  const market = session.state.markets[marketId]
  if (!market?.relations.supportedBorrowAssetIds.includes(assetId)) return null

  return {
    assetId,
    marketId,
  }
}

export function resolveBorrowMarketForAsset(
  session: BorrowContextSession,
  assetId: string,
  preferredMarketId?: string,
) {
  const scopedAsset = session.state.assets[assetId]
  // The base token (`usdc`) re-scopes cleanly into any market's spoke; the full
  // scoped id (`uni-v3-stable:usdc`) does not, so match the explicit choice on it.
  const baseToken = scopedAsset?.baseAssetId ?? assetId

  // Honor an explicit, valid market choice first (e.g. the user picked a
  // collateral pool). Re-scoping the debt to that market's spoke is intentional
  // when the user changes venue.
  if (preferredMarketId && resolveBorrowSelectionInMarket(session, baseToken, preferredMarketId)) {
    return preferredMarketId
  }

  // Otherwise keep a venue-scoped asset on its OWN venue. Borrowing
  // `uni-v3-stable:usdt` must default to a uni-v3-stable collateral market — not
  // whatever `:usdt` pool happens to sort first (which would silently re-scope
  // the debt to e.g. `curve-stable:usdt` and surface it on the wrong asset page).
  if (scopedAsset) {
    for (const marketId of borrowMarketCandidates(session, preferredMarketId)) {
      const market = session.state.markets[marketId]
      if (
        market &&
        market.spokeId === scopedAsset.spokeId &&
        market.relations.supportedBorrowAssetIds.includes(assetId)
      ) {
        return marketId
      }
    }
  }

  for (const marketId of borrowMarketCandidates(session, preferredMarketId)) {
    if (resolveBorrowSelectionInMarket(session, assetId, marketId)) {
      return marketId
    }
  }

  const resolvedAssetId = resolveBorrowAssetId(session.state, assetId)
  if (resolvedAssetId) {
    const market = Object.values(session.state.markets).find((entry) =>
      entry.relations.supportedBorrowAssetIds.includes(resolvedAssetId),
    )
    if (market) return market.id
  }

  return preferredMarketId ?? session.collateralPools[0]?.id ?? ""
}

export function resolveBorrowTokenSelection(
  session: BorrowContextSession,
  tokenId: string,
  preferredMarketId?: string,
) {
  for (const marketId of borrowMarketCandidates(session, preferredMarketId)) {
    const selection = resolveBorrowSelectionInMarket(session, tokenId, marketId)
    if (selection) return selection
  }

  return null
}

const sameLabel = (a: string | undefined, b: string | undefined) =>
  (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase()

/** Whether two markets list the same pair ("USDC / USDT"), whatever Spoke they sit on. */
function samePair(state: BorrowSystemState, a: string, b: string) {
  return sameLabel(state.markets[a]?.display.name, state.markets[b]?.display.name)
}

/**
 * Whether the wallet's LP in `candidateId` can be pledged on the pinned market's page: same chain and venue (a v4
 * market never offers v3 or Slipstream LP), and either the same integration (the CDP Spoke) or the pinned market's own
 * pair. A Stable USDC/USDT page offered a USDC/DAI LP and said "No LP yet" while the wallet held USDC/USDT LP of the
 * Smart Loop Spoke (Sepolia run S3).
 */
function matchesPinnedMarket(state: BorrowSystemState, pinnedMarketId: string, candidateId: string) {
  const pinned = state.markets[pinnedMarketId]
  const candidate = state.markets[candidateId]
  if (!pinned || !candidate) return false
  return (
    (sameLabel(candidate.spokeId, pinned.spokeId) || samePair(state, pinnedMarketId, candidateId)) &&
    sameLabel(candidate.display.chain, pinned.display.chain) &&
    sameLabel(candidate.display.venue, pinned.display.venue)
  )
}

/**
 * The markets the wallet holds LP in, one item per market. With `pinnedMarketId` (a page opened on one market), only
 * markets of the same integration and venue are kept.
 */
export function supplySelectItemsForWallet(session: BorrowContextSession, walletId: string, pinnedMarketId?: string) {
  return session.marketSummaries
    .filter((pool) => !pinnedMarketId || matchesPinnedMarket(session.state, pinnedMarketId, pool.id))
    .map((pool) => {
      const market = session.state.markets[pool.id]
      const walletLpUsd = getWalletLpBalanceUsd(session.state, walletId, pool.id)
      const visuals = market?.display.visuals ?? []
      return {
        id: pool.id,
        name: pool.name,
        symbol: visuals[0]?.symbol ?? pool.name.split("/")[0]?.trim() ?? "LP",
        pairSymbols: visuals.length >= 2 ? ([visuals[0]!.symbol, visuals[1]!.symbol] as [string, string]) : undefined,
        sublabel: formatBorrowMarketContext({ venue: pool.venue, feeTier: pool.feeTier }),
        trailingLabel: formatActionUsd(walletLpUsd),
        walletLpUsd,
      }
    })
    .filter((item) => item.walletLpUsd > 0)
    // The pinned market's own pair leads.
    .sort((a, b) =>
      pinnedMarketId
        ? Number(samePair(session.state, pinnedMarketId, b.id)) - Number(samePair(session.state, pinnedMarketId, a.id))
        : 0,
    )
    .map(({ walletLpUsd: _walletLpUsd, ...item }) => item)
}

export function removeSelectItemsForWallet(session: BorrowContextSession, walletId: string) {
  const account = session.state.accounts[walletId]
  if (!account) return []

  return account.collateralPositions
    .map((position) => {
      const market = session.state.markets[position.marketId]
      if (!market) return null
      const visuals = market.display.visuals ?? []
      const collateralUsd = Number.parseFloat(formatFixed(currentCollateralValueUsd6(position, market), 6))
      return {
        id: position.positionKey ? position.id : market.id,
        name: market.display.name,
        symbol: visuals[0]?.symbol ?? market.display.name.split("/")[0]?.trim() ?? "LP",
        pairSymbols: visuals.length >= 2 ? ([visuals[0]!.symbol, visuals[1]!.symbol] as [string, string]) : undefined,
        sublabel: [
          formatBorrowMarketContext({ venue: market.display.venue, feeTier: market.display.feeTier }),
          position.positionKey ? `Position …${position.positionKey.slice(-6)}` : "",
        ].filter(Boolean).join(" · "),
        trailingLabel: formatActionUsd(collateralUsd),
        collateralUsd,
      }
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item && item.collateralUsd > 0))
    // C15: the largest pledge first, as every collateral picker lists them.
    .sort((a, b) => b.collateralUsd - a.collateralUsd)
    .map(({ collateralUsd: _collateralUsd, ...item }) => item)
}

export function borrowSelectItemsForMarket(
  session: BorrowContextSession,
  marketId: string | undefined,
  walletId: string,
  t: (key: string) => string = (key) => key,
) {
  const assets = marketId ? session.getBorrowableAssetsForMarket(marketId) : session.borrowableAssets
  // What this position can still borrow (#33): the market's liquidity alone read as the wallet's limit ("$10.0M" on
  // a position good for $1,620). With an account on the market, each row shows the smaller of the two.
  const positionRoomUsd =
    marketId && session.state.accounts[walletId] && session.state.markets[marketId]
      ? Number(calculateMarketCreditMetrics(session.state, walletId, marketId).availableCreditUsd6) / 1e6
      : null
  // A symbol listed more than once (the same asset in two Spokes) names its Spoke so the rows tell apart.
  const symbolCount = new Map<string, number>()
  for (const asset of assets) symbolCount.set(asset.symbol, (symbolCount.get(asset.symbol) ?? 0) + 1)
  return assets.map((asset) => {
    // The asset's OWN available liquidity, capped by what this position can still borrow when one is open: a
    // per-asset figure. Shown under the rate: every row read the same "Available to borrow $45.8K" (Josue, 21 Dec).
    const marketLiquidityUsd = assetAvailableUsd(session.state, asset.id)
    const liquidityUsd =
      positionRoomUsd == null ? marketLiquidityUsd : Math.min(positionRoomUsd, marketLiquidityUsd ?? Number.POSITIVE_INFINITY)
    const spokeId = session.state.assets[asset.id]?.spokeId ?? asset.id.split(":")[0]
    const spokeName =
      spokeNameOf(session, spokeId) ||
      (/^[a-z0-9-]+$/.test(session.state.assets[asset.id]?.contextLabel ?? "") ? "" : session.state.assets[asset.id]?.contextLabel) ||
      (spokeId ? networkLabel(spokeId) : "")
    return {
      id: asset.id,
      name: asset.name,
      symbol: asset.symbol,
      // Laid out as Withdraw: the asset's kind under its name ("Stable · Core"), the cost in bold on the right, what
      // can be borrowed under it. The Spoke's long name cut off mid-word ("GHO on Uniswap v3 Blue-…").
      sublabel:
        (symbolCount.get(asset.symbol) ?? 0) > 1 && spokeName
          ? // "Uniswap v2 LPs", not "GHO on Uniswap v2 LPs" under "GHO".
            [asset.symbol, asset.name].reduce(
              (label, word) => (label.toLowerCase().startsWith(`${word.toLowerCase()} on `) ? label.slice(word.length + 4) : label),
              spokeName,
            )
          : formatLendMarketDropdownSublabel(asset.symbol) || spokeName || undefined,
      // The base Borrow APY and the green "+X%" beside it, as the Borrow list, the pool page and the action's own
      // summary quote them (`borrowApyFigures`, `borrowablePremiumLabel`): the collateral's exact premium once a
      // market is picked, else the range across the Spoke's collaterals. One figure with the wallet's weighted premium
      // folded in ("5.13% APY" for 4.80% +1.48%) matched no other page (R2#2, 23 Dec).
      trailingLabel: `${fixedDigits(borrowApyFigures(asset.borrowApr, asset.riskPremiumAprPct).baseApyPct, 2)}% APY`,
      ...(borrowablePremiumLabel(asset) ? { trailingAccent: borrowablePremiumLabel(asset)! } : {}),
      // These are the market's own figures: a guest sees them too.
      marketFigures: true,
      // With a position on the market: what it can still borrow. Without one, the asset's liquidity on its Spoke, under
      // that name, so it never reads as the pool page's or the action's "Available to borrow" (B11).
      ...(liquidityUsd != null
        ? {
            trailingSublabel: t(positionRoomUsd == null ? "{amount} liquidity" : "{amount} available").replace(
              "{amount}",
              formatActionUsd(liquidityUsd, { compact: true }),
            ),
          }
        : {}),
    }
  })
}

/** The listing name of a Spoke, from any of its markets; empty when none names it. */
function spokeNameOf(session: BorrowContextSession, spokeId: string | undefined): string {
  if (!spokeId) return ""
  return Object.values(session.state.markets).find((market) => market.spokeId === spokeId && market.spokeName)?.spokeName?.trim() ?? ""
}

export function claimSelectItemsForWallet(session: BorrowContextSession, walletId: string) {
  const account = session.state.accounts[walletId]
  if (!account) return []

  const claimableById = selectRewardClaimableTotals(session.state, walletId)

  return account.rewardPositions
    .map((position) => {
      const market = session.state.markets[position.marketId]
      const claimableUsd = claimableById[position.id] ?? 0
      const visuals = market?.display.visuals ?? []

      return {
        id: position.id,
        name: market?.display.name ?? position.marketId,
        symbol: visuals[0]?.symbol ?? "Fees",
        // Both tokens and the venue, as every other LP list: one token's logo and name read as a single-token position.
        sublabel: market?.display.venue,
        pairSymbols: visuals.length >= 2 ? ([visuals[0]!.symbol, visuals[1]!.symbol] as [string, string]) : undefined,
        trailingLabel: `${formatActionUsd(claimableUsd)} claimable`,
        claimableUsd,
        marketId: position.marketId,
      }
    })
    .filter((item) => item.claimableUsd > 0)
    .sort((a, b) => b.claimableUsd - a.claimableUsd)
}

export function resolveClaimMarketId(marketOrPoolId: string) {
  return marketOrPoolId
}

export function repaySelectItemsForWallet(session: BorrowContextSession, walletId: string, _now = Date.now()) {
  // Owed = principal plus interest accrued since the last write, the figure the dashboard shows.
  const account = session.state.accounts[walletId]
  if (!account) return []

  // C15: only the debts still owed, the largest first.
  return account.debtPositions
    .map((position) => {
      const asset = session.state.assets[position.assetId]
      const debtUsd = Number.parseFloat(formatFixed(currentDebtValueUsd6(position), 6))

      return {
        id: position.id,
        name: asset?.display?.name ?? asset?.symbol ?? "Debt position",
        symbol: asset?.symbol ?? "Asset",
        trailingLabel: `${formatActionUsd(debtUsd)} owed`,
        debtUsd,
      }
    })
    // Interest dust left by a full repay reads "$0.00 owed": it is not a debt to offer (B1z12).
    .filter((item) => item.debtUsd >= 0.005)
    .sort((a, b) => b.debtUsd - a.debtUsd)
    .map(({ debtUsd: _debtUsd, ...item }) => item)
}

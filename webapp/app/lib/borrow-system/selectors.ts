import {
  calculateCreditMetrics,
  calculateMarketCreditMetrics,
  currentCollateralValueUsd6,
  currentDebtValueUsd6,
  formatFixed,
  totalDebtValueUsd6,
  type BorrowSystemState,
} from "@/app/lib/borrow-system/model"
import { premiumApyRange, type BorrowAssetVisual, type BorrowPoolRow, type BorrowableAsset } from "@/app/lib/borrow-market-rows"
import { normalizeWeights } from "@/app/lib/prices/lp-token-price"
import type { HomeCollateralPool } from "@/app/lib/borrow-system/home-contracts"
import { localAssetIconOrUndefined } from "@/app/lib/local-asset-icons"

function fixedToNumber(value: bigint, decimals: number) {
  return Number.parseFloat(formatFixed(value, decimals))
}

/**
 * A Borrow section's title: its Spoke's listing name as an LP group ("Uniswap v3 Stable" → "Uniswap v3 Stable LPs").
 * Not the market's own venue label, which carries one pool's fee tier ("Uniswap v3 · 0.05 %").
 */
export function spokeSectionLabel(spokeName: string | undefined): string {
  const name = spokeName?.trim() ?? ""
  if (!name) return ""
  return /\bLPs?$/i.test(name) ? name : `${name} LPs`
}

/**
 * Single source of truth for a borrowable asset's displayed/paid borrow APR:
 * the base borrow rate PLUS the risk premium. The borrow list, the dashboard debt
 * rows, and the action page all resolve the headline rate through this one helper so
 * they can never drift to base-only on one surface and base+premium on another (C2).
 */
export function resolveBorrowAprPct(baseBorrowAprWad: bigint, riskPremiumWad: bigint): number {
  return fixedToNumber(baseBorrowAprWad + riskPremiumWad, 18) * 100
}

/**
 * The borrow APR a market's borrowers pay on chain: the base rate × (1 + the market's collateral risk). Each market has
 * one collateral reserve, so Aave V4's risk premium of every account in it is that reserve's `collateralRisk`
 * (the Spoke's risk premium), before and after any borrow.
 */
export function marketBorrowAprPct(baseBorrowAprWad: bigint, premiumBps: number): number {
  return fixedToNumber(baseBorrowAprWad, 18) * 100 * (1 + premiumBps / 10_000)
}

/**
 * The APR a debt of `market` pays: from the market's on-chain collateral risk when services/convex reports it, else the
 * local credit model's premium for the Spoke.
 */
export function debtBorrowAprPct(
  baseBorrowAprWad: bigint,
  market: { listPremiumBps?: number } | null | undefined,
  modelRiskPremiumWad: () => bigint,
): number {
  const premiumBps = market?.listPremiumBps
  return premiumBps != null && Number.isFinite(premiumBps)
    ? marketBorrowAprPct(baseBorrowAprWad, premiumBps)
    : resolveBorrowAprPct(baseBorrowAprWad, modelRiskPremiumWad())
}

function visualToUi(visual: BorrowSystemState["markets"][string]["display"]["visuals"][number]): BorrowAssetVisual {
  return {
    symbol: visual.symbol,
    shortLabel: visual.shortLabel,
    // Convex may retain an old `.svg` URL after the bundled catalog moved to
    // PNG. Resolve by symbol at the rendering boundary so stale seed metadata
    // cannot turn every Borrow row into a 404 request. A symbol with no icon draws its initials.
    iconUrl: localAssetIconOrUndefined(visual.symbol),
    bgClass: visual.bgClassName,
    textClass: visual.textClassName,
  }
}

const FALLBACK_VISUAL: BorrowAssetVisual = {
  symbol: "—",
  shortLabel: "—",
  iconUrl: undefined,
  bgClass: "bg-muted",
  textClass: "text-muted-foreground",
}

// Market rows are rendered as a two-token pair (visuals[0]/visuals[1]). A market
// that arrives with fewer than two visuals (single-token or malformed data from
// hydration) would otherwise crash the entire client-rendered workspace on an
// unguarded `visuals[1].symbol` access. Always return a well-formed 2-tuple.
export function toPairVisuals(visuals: BorrowAssetVisual[]): [BorrowAssetVisual, BorrowAssetVisual] {
  return [visuals[0] ?? FALLBACK_VISUAL, visuals[1] ?? visuals[0] ?? FALLBACK_VISUAL]
}

function venueChipLabel(venue: string) {
  if (venue.toLowerCase().includes("uniswap")) return "Uniswap"
  if (venue.toLowerCase().includes("aerodrome")) return "Aerodrome"
  if (venue.toLowerCase().includes("raydium")) return "Raydium"
  if (venue.toLowerCase().includes("meteora")) return "Meteora"
  if (venue.toLowerCase().includes("orca")) return "Orca"
  if (venue.toLowerCase().includes("pumpswap")) return "PumpSwap"
  return venue || "—"
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
}

/** The debt of the wallet's account on this market; other markets of its Spoke are other accounts. */
function marketDebtUsd6(state: BorrowSystemState, walletId: string, marketId: string) {
  const account = state.accounts[walletId]
  if (!account) return 0n
  return account.debtPositions
    .filter((position) => position.marketId === marketId)
    .reduce((sum, position) => sum + currentDebtValueUsd6(position), 0n)
}

export function selectBorrowMarketSummaries(state: BorrowSystemState, walletId: string): BorrowPoolRow[] {
  const account = state.accounts[walletId]

  return Object.values(state.markets).map((market) => {
    const positionUsd = fixedToNumber(account?.collateralPositions.reduce((sum, position) =>
      position.marketId === market.id ? sum + currentCollateralValueUsd6(position, market) : sum, 0n) ?? 0n, 6)
    const feeApyPct = fixedToNumber(market.snapshot.feeApyWad, 18) * 100
    // The market's collateral risk (borrow-rate premium) as services/convex reports it.
    const riskPremiumBps = market.listPremiumBps ?? Number.NaN
    const dexLabel = venueChipLabel(market.display.venue)

    return {
      id: market.id,
      name: market.display.name,
      venue: market.display.venue,
      feeTier: market.display.feeTier,
      tvlUsd: fixedToNumber(market.snapshot.totalLiquidityUsd6, 6),
      change24hPct:
        market.snapshot.totalLiquidityUsd6 > 0n
          ? fixedToNumber((market.snapshot.fees24hUsd6 * 10_000n) / market.snapshot.totalLiquidityUsd6, 2)
          : 0,
      spoke: market.spokeId,
      ...(market.hubId ? { hubId: market.hubId, hubLabel: market.hubLabel ?? market.hubId } : {}),
      ...(market.spokeName ? { spokeName: market.spokeName } : {}),
      spokeLabel: spokeSectionLabel(market.spokeName) || market.display.venue || market.spokeId,
      dexId: slugify(dexLabel) || "dex",
      dexLabel,
      chain: market.display.chain,
      ltv: Math.round(fixedToNumber(market.riskConfig.collateralFactorWad, 18) * 1000) / 10,
      dexes: [{ id: slugify(dexLabel) || "dex", label: dexLabel }],
      borrowableTokens: market.relations.supportedBorrowAssetIds
        .map((assetId) => state.assets[assetId])
        .filter((asset): asset is NonNullable<typeof asset> => Boolean(asset))
        .slice(0, 5)
        .map((asset) => visualToUi(asset.display.visual)),
      ...(market.fixture ? { fixture: true } : {}),
      aprMin: feeApyPct,
      aprMax: feeApyPct,
      availableUsd: fixedToNumber(market.snapshot.availableUsd6, 6),
      capacityFilledPct:
        market.snapshot.totalLiquidityUsd6 > 0n
          ? (fixedToNumber(market.snapshot.totalBorrowedUsd6, 6) /
              fixedToNumber(market.snapshot.totalLiquidityUsd6, 6)) *
            100
          : 0,
      riskPremiumBps,
      visuals: toPairVisuals(market.display.visuals.map(visualToUi)),
      // Equal-weight display pair: collateral value comes from the market's LPOracle price, not this.
      constituents: normalizeWeights(
        toPairVisuals(market.display.visuals.map(visualToUi)).map((vis) => ({ symbol: vis.symbol, weight: 1 })),
      ),
      collateralExampleUsd: positionUsd,
      trendUp: true,
      trendValues: undefined,
      events:
        positionUsd > 0 && marketDebtUsd6(state, walletId, market.id) > 0n
          ? [{ label: "Borrow active", tone: "warning" }]
          : positionUsd > 0
            ? [{ label: "Collateral supplied", tone: "positive" }]
            : undefined,
    }
  })
}

export function selectBorrowableAssets(
  state: BorrowSystemState,
  walletId: string,
  marketId?: string,
): BorrowableAsset[] {
  const account = state.accounts[walletId]
  const market = marketId ? state.markets[marketId] : null
  const supported = market ? new Set(market.relations.supportedBorrowAssetIds) : null

  return Object.values(state.assets)
    .filter((asset) => !supported || supported.has(asset.id))
    .map((asset) => {
      const totalLiquidityUsd = fixedToNumber(
        asset.snapshot.availableLiquidityUsd6 + asset.snapshot.totalBorrowedUsd6,
        6,
      )
      const utilization =
        asset.snapshot.utilizationPct ?? (totalLiquidityUsd > 0 ? (fixedToNumber(asset.snapshot.totalBorrowedUsd6, 6) / totalLiquidityUsd) * 100 : 0)
      // The premium the row's "+X%" names: in a market, that market's collateral risk; otherwise the range across its
      // Spoke's collaterals (`premiumApyRange`), as Aave V4 charges each borrower their own collateral's. A weighted
      // mean (+1.37%) was a premium nobody pays beside the action's +1.48% (22 Dec QA).
      const baseAprPct = fixedToNumber(asset.borrowConfig.baseBorrowAprWad, 18) * 100
      const spokeRange = market
        ? null
        : premiumApyRange(
            baseAprPct,
            asset.marketIds.map((id) => state.markets[id]?.listPremiumBps),
          )
      // In a market, the rate the borrow will pay: that market's premium, not another position's. With no market
      // picked, the base rate alone: the wallet's own weighted premium made the picker read 5.13% for the 4.80% every
      // other page shows, with no green "+X%" (R2#2, 23 Dec).
      const borrowApr = market
        ? debtBorrowAprPct(
            asset.borrowConfig.baseBorrowAprWad,
            market,
            // That market's own account.
            () => calculateMarketCreditMetrics(state, walletId, market.id).riskPremiumWad,
          )
        : baseAprPct
      const marketPremiumAprPct = market ? borrowApr - baseAprPct : Number.NaN

      return {
        id: asset.id,
        spokeId: asset.spokeId,
        symbol: asset.symbol,
        name: asset.display.name,
        subtitle: asset.display.subtitle,
        borrowApr,
        totalBorrowedUsd: fixedToNumber(asset.snapshot.totalBorrowedUsd6, 6),
        utilization,
        availableUsd: fixedToNumber(asset.snapshot.availableLiquidityUsd6, 6),
        hasWalletBalance: Boolean(account && account.walletBalanceUsd6 > 0n),
        visual: visualToUi(asset.display.visual),
        trendUp: asset.snapshot.priceChange24hWad >= 0n,
        trendValues: undefined,
        category: asset.display.category,
        chain: asset.display.chain,
        contextLabel: asset.contextLabel,
        ...(asset.fixture ? { fixture: true } : {}),
        ...(Number.isFinite(marketPremiumAprPct) && marketPremiumAprPct >= 0 ? { riskPremiumAprPct: marketPremiumAprPct } : {}),
        // With no market picked the range is always stated, null when no collateral adds a premium: a row without the
        // field is one whose range is not known (`borrowableListPremiumLabel`).
        ...(market ? {} : { riskPremiumRange: spokeRange }),
      }
    })
}

/** One pool per account: the markets the wallet pledged in, each with its own account's collateral, limit and debt. */
export function selectBorrowCollateralPools(state: BorrowSystemState, walletId: string): HomeCollateralPool[] {
  const account = state.accounts[walletId]
  if (!account) return []

  // A market's pledged NFTs all sit in its one account, so they make one row.
  const collateralByMarket = new Map<string, bigint>()
  for (const position of account.collateralPositions) {
    const market = state.markets[position.marketId]
    if (!market) continue
    collateralByMarket.set(
      market.id,
      (collateralByMarket.get(market.id) ?? 0n) + currentCollateralValueUsd6(position, market),
    )
  }

  return [...collateralByMarket].map(([marketId, collateralUsd6]) => {
    const market = state.markets[marketId]!
    const metrics = metricsForPosition(state, walletId, marketId)
    return {
      id: market.id,
      name: market.display.name,
      venue: market.display.venue,
      category: `${market.display.venue} ${market.display.feeTier}`,
      feeTier: market.display.feeTier,
      collateralUsd: fixedToNumber(collateralUsd6, 6),
      maxLtv: Math.round(fixedToNumber(market.riskConfig.collateralFactorWad, 18) * 1000) / 10,
      borrowPowerUsd: fixedToNumber(metrics.creditLimitUsd6, 6),
      liquidationUsd: fixedToNumber(metrics.liquidationValueUsd6, 6),
      pairApr: fixedToNumber(market.snapshot.feeApyWad, 18) * 100,
      visuals: market.display.visuals.map((visual) => ({
        symbol: visual.symbol,
        shortLabel: visual.shortLabel,
        bgClassName: visual.bgClassName,
        textClassName: visual.textClassName,
      })) as HomeCollateralPool["visuals"],
    }
  })
}

/**
 * Every listed market as a collateral pool — pledged or not. Pools the
 * wallet already holds carry their real collateral/borrow-power; the rest report
 * zero until the user pledges. The home borrow card uses this so its pool
 * picker is always pre-loaded (a fresh wallet with no positions still sees the
 * full market list), mirroring the dashboard's borrow view.
 */
export function selectAllAvailableCollateralPools(state: BorrowSystemState, walletId: string): HomeCollateralPool[] {
  const account = state.accounts[walletId]

  return Object.values(state.markets).map((market) => {
    // The market's own account: a borrow here draws only on this market's collateral, so another market's pledge on
    // the same Spoke never counts toward this pool (anvil-qa F-051).
    const metrics = account ? metricsForPosition(state, walletId, market.id) : null
    const collateralUsd = metrics ? fixedToNumber(metrics.poolCollateralValueUsd6, 6) : 0
    const ownCollateralUsd = (account?.collateralPositions ?? [])
      .filter((position) => position.marketId === market.id)
      .reduce((sum, position) => sum + fixedToNumber(currentCollateralValueUsd6(position, market), 6), 0)
    return {
      id: market.id,
      name: market.display.name,
      venue: market.display.venue,
      category: `${market.display.venue} ${market.display.feeTier}`,
      feeTier: market.display.feeTier,
      collateralUsd,
      ownCollateralUsd,
      maxLtv: Math.round(fixedToNumber(market.riskConfig.collateralFactorWad, 18) * 1000) / 10,
      borrowPowerUsd: metrics ? fixedToNumber(metrics.creditLimitUsd6, 6) : 0,
      liquidationUsd: metrics ? fixedToNumber(metrics.liquidationValueUsd6, 6) : 0,
      pairApr: fixedToNumber(market.snapshot.feeApyWad, 18) * 100,
      visuals: market.display.visuals.map((visual) => ({
        symbol: visual.symbol,
        shortLabel: visual.shortLabel,
        bgClassName: visual.bgClassName,
        textClassName: visual.textClassName,
      })) as HomeCollateralPool["visuals"],
    }
  })
}

/**
 * The wallet's account on this market (its own proxy): its health factor and limit. Other markets on the same Spoke
 * are separate accounts with their own.
 */
function metricsForPosition(state: BorrowSystemState, walletId: string, marketId: string) {
  if (!state.accounts[walletId]) throw new Error(`Unknown wallet ${walletId}`)
  if (!state.markets[marketId]) throw new Error(`Unknown market ${marketId}`)
  return calculateMarketCreditMetrics(state, walletId, marketId)
}

export function selectInitialBorrowDebts(state: BorrowSystemState, walletId: string) {
  const account = state.accounts[walletId]
  if (!account) return {} as Record<string, number>

  const byMarket: Record<string, number> = {}
  for (const position of account.debtPositions) {
    if (!position.marketId) continue
    byMarket[position.marketId] = (byMarket[position.marketId] ?? 0) + fixedToNumber(currentDebtValueUsd6(position), 6)
  }
  return byMarket
}

export function selectWalletBorrowSnapshot(state: BorrowSystemState, walletId: string) {
  const account = state.accounts[walletId]
  if (!account) throw new Error(`Unknown wallet ${walletId}`)
  const metrics = calculateCreditMetrics(state, walletId)
  return {
    totalBorrowedUsd: fixedToNumber(totalDebtValueUsd6(account), 6),
    availableCreditUsd: fixedToNumber(metrics.availableCreditUsd6, 6),
    totalCollateralUsd: fixedToNumber(metrics.poolCollateralValueUsd6, 6),
    liquidationValueUsd: fixedToNumber(metrics.liquidationValueUsd6, 6),
    healthFactor: metrics.healthFactorWad > 0n ? fixedToNumber(metrics.healthFactorWad, 18) : null,
  }
}

"use client"

import Link from "next/link"
import { memo, useMemo, type ReactNode } from "react"
import { isAddress } from "viem"
import { HIGHLIGHT_CARD_CLASS, PANEL_SURFACE_CLASS, PANEL_TILE_CLASS } from "@/app/components/card-surface-tokens"
import { CarouselArrowButtons, useOverflowCarousel } from "@/app/components/carousel-arrow-buttons"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { HOT_MARKET_MIN_TVL_USD, pairName, type HotMarketProduct } from "@/app/components/hot-markets/hot-markets-model"
import { useHotMarkets } from "@/app/components/hot-markets/use-hot-markets"
import { TokenIcon } from "@/app/components/token-icon"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import {
  useBorrowSessionContextOptional,
  useLendSessionContextOptional,
} from "@/app/lib/avana-session/avana-sessions-context"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { borrowApyFigures, riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { formatApy, formatPointsValue, formatTokenAmount } from "@/app/lib/format"
import { depositApyFigures } from "@/app/lib/lend-system/earn-apy"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode, useNetworkModeUndeployed } from "@/app/lib/network-mode/client"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"
import { useWalletRewards } from "@/app/lib/rewards/use-wallet-rewards"
import { getTokenIconMeta } from "@/app/lib/token-icons"
import { STAT_VALUE_CLASS } from "@/app/lib/ui/stat-value-size"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { Skeleton } from "@/components/ui/skeleton"
import { FitText } from "@/app/lib/ui/fit-text"
import { cn } from "@/lib/utils"
import {
  FOR_YOU_CARD_COUNT,
  FOR_YOU_PRODUCTS,
  FOR_YOU_SWAP_DEFAULT,
  fillForYouCards,
  forYouCardTopic,
  forYouFallbacks,
  heldSymbolKey,
  pairKey,
  pickForYouOffer,
  type ForYouAction,
  type ForYouCard,
  type ForYouHeld,
  type ForYouOffer,
  type ForYouProduct,
  type ForYouWallet,
} from "./for-you-model"
import { useDepositableTokens } from "./use-depositable-tokens"
import { usePricesLive } from "./use-live-prices"
import { useSteadyFigures } from "./use-steady-figures"

const RETURN_HREF = "/portfolio"

/** The Hot markets products whose numbers Lend's and Loop's cards show; every market of them, the floor applied here. */
const HOT_PRODUCTS: readonly HotMarketProduct[] = ["lend", "loop", "umbrella"]
const HOT_MARKET_COUNT = 100

/** A market is offered only when every token of its icon has a real icon (never the letter fallback). */
function hasTokenIcon(symbol: string): boolean {
  return Boolean(getTokenIconMeta(symbol).iconUrl)
}

/**
 * Every market For you can offer, with what the wallet holds for it. Lend and Loop: the Hot markets rail's markets and
 * numbers. Borrow: each pool's borrowable assets at the APR the Borrow action page quotes there, held when the wallet
 * holds or has pledged that pool's LP.
 */
function useForYouOffers(): { offers: ForYouOffer[]; loading: boolean; wallet: ForYouWallet } {
  const { walletId } = useAvanaIdentity()
  const { tokens: depositable, holdings, loaded } = useDepositableTokens(walletId)
  const rewards = useWalletRewards(walletId)
  const mode = useNetworkMode()
  const hot = useHotMarkets(HOT_PRODUCTS, HOT_MARKET_COUNT, 0, false)
  const borrow = useBorrowSessionContextOptional()
  const lend = useLendSessionContextOptional()
  const undeployed = useNetworkModeUndeployed()

  // One ready signal (21 Dec, Josue: generic cards, then the wallet's own): the cards wait for the markets, the wallet's
  // balances, its Lend and Borrow positions and its points, so they are drawn once, for this wallet. A guest has no
  // positions or points to wait for.
  const ownWallet = mode === "sandbox" || isAddress(walletId ?? "", { strict: false })
  const positionsLoading = ownWallet && !undeployed && Boolean((borrow && !borrow.positionsLoaded) || (lend && !lend.positionsLoaded))
  // And the live prices, as the hero waits for them: a card is drawn once, from the wallet's real figures.
  const pricesLive = usePricesLive()
  const loading = hot.loading || !loaded || positionsLoading || rewards === undefined || (ownWallet && !pricesLive)

  const offers = useMemo(() => {
    const out: ForYouOffer[] = []
    // Not shown yet: every asset of every pool (thousands) would be listed again for each part that arrives.
    if (loading) return out
    const tokens = new Map(holdings.map((holding) => [heldSymbolKey(holding.symbol), holding]))
    const lpPairs = new Map<string, { pair: string; symbols: string[] }>()

    if (borrow) {
      const account = borrow.state.accounts[walletId]
      for (const pool of borrow.marketSummaries) {
        const symbols = pool.visuals.map((visual) => visual.symbol)
        const pair = pairName(symbols)
        const lpHeld =
          (account?.walletLpBalancesUsd6[pool.id] ?? 0n) > 0n ||
          (account?.collateralPositions.some((position) => position.marketId === pool.id) ?? false)
        if (lpHeld) lpPairs.set(pairKey(symbols), { pair, symbols })
        const held: ForYouHeld | undefined = lpHeld ? { kind: "lp", pair } : undefined
        let assets: ReturnType<typeof borrow.getBorrowableAssetsForMarket> = []
        try {
          assets = borrow.getBorrowableAssetsForMarket(pool.id)
        } catch {
          // A market the wallet's account cannot be read for offers nothing.
        }
        for (const asset of assets) {
          // The asset's base Borrow APY, as the Borrow list shows it (22 Dec review: the card read WETH "2.21% Borrow
          // APR" beside Borrow's 1.94% APY), and the green "+X%" this pool's collateral adds, as its Borrow action
          // quotes them. Read from the pool's own row: the list's row for the asset carries a range over its Spoke's
          // pools and no premium of its own, so a card built from it never had a "+X%" (re-check 23 Dec, P2).
          const rate = borrowApyFigures(asset.borrowApr, poolPremiumAprPct(asset, pool.riskPremiumBps))
          out.push({
            product: "borrow",
            marketId: pool.id,
            assetId: asset.id,
            name: asset.symbol,
            iconSymbols: [asset.symbol],
            ratePct: rate.baseApyPct,
            ...(rate.premiumApyPct > 0 ? { premiumPct: rate.premiumApyPct } : {}),
            tvlUsd: pool.tvlUsd,
            ...(held ? { held } : {}),
          })
        }
      }
    }

    // Lend: each token the wallet holds at the rate Earn's "Available to deposit" quotes for it, so the card offers the
    // best deposit for a held token (it promoted EURC 2.61% over the wallet's GHO 5.18% and USDC 4.80%: the rail's
    // market for a symbol is not always the one Earn deposits into).
    const heldLend = new Set<string>()
    for (const token of depositable) {
      heldLend.add(heldSymbolKey(token.symbol))
      const hotMarket = hot.markets.find((market) => market.product === "lend" && market.id === token.marketId)
      // The base Deposit APY with its green "+X%", as Earn and the Earn tab's "Available to deposit" quote it, from the
      // same function: the card read "5.05% Deposit APY", the premium folded in, beside Earn's 4.06% +0.99% (QA 23 Dec).
      const rate = depositApyFigures(lend?.state.markets[token.marketId], token.apyPct)
      out.push({
        product: "lend",
        marketId: token.marketId,
        name: token.symbol,
        iconSymbols: [token.symbol],
        ratePct: rate.baseApyPct,
        ...(rate.premiumApyPct > 0 ? { premiumPct: rate.premiumApyPct } : {}),
        tvlUsd: hotMarket?.tvlUsd ?? 0,
        held: { kind: "token", symbol: token.symbol, balance: token.balance },
      })
    }

    for (const market of hot.markets) {
      if (market.product === "umbrella") {
        out.push({
          product: "umbrella",
          marketId: market.id,
          name: market.name,
          iconSymbols: market.iconSymbols?.length ? market.iconSymbols : [market.name],
          ratePct: market.apyPct,
          tvlUsd: market.tvlUsd,
          href: market.href,
        })
        continue
      }
      if (market.product !== "lend" && market.product !== "loop") continue
      const product: ForYouProduct = market.product
      const symbols = market.iconSymbols?.length ? market.iconSymbols : [market.name]
      let held: ForYouHeld | undefined
      if (product === "lend") {
        // A token the wallet holds is offered above, at Earn's own market and rate.
        if (heldLend.has(heldSymbolKey(market.name))) continue
        const token = tokens.get(heldSymbolKey(market.name))
        if (token) held = { kind: "token", symbol: token.symbol, balance: token.balance }
      } else {
        // Loop: the pair's LP, held or pledged, else the larger of the pair's tokens the wallet holds.
        const lp = lpPairs.get(pairKey(symbols))
        const token = symbols
          .flatMap((symbol) => {
            const holding = tokens.get(heldSymbolKey(symbol))
            return holding ? [holding] : []
          })
          .sort((left, right) => right.valueUsd - left.valueUsd)[0]
        // The card keeps the market's own name ("ETH/USDT", as Hot markets, Loop and Ask AI name it), and its reason
        // line names that same pair ("Your ETH/USDT LP"): "Your WETH/USDT LP" under an "ETH/USDT" card read as another
        // pool (re-check 23 Dec, P2).
        if (lp) held = { kind: "lp", pair: market.name }
        else if (token) held = { kind: "token", symbol: token.symbol, balance: token.balance }
      }
      out.push({
        product,
        marketId: market.id,
        name: market.name,
        iconSymbols: symbols,
        ratePct: market.apyPct,
        // Lend: the rail's base Deposit APY and the green "+X%" from the same row.
        ...(market.premiumPct != null && market.premiumPct > 0 ? { premiumPct: market.premiumPct } : {}),
        tvlUsd: market.tvlUsd,
        ...(held ? { held } : {}),
      })
    }
    return out
  }, [borrow, depositable, holdings, hot.markets, lend, loading, walletId])

  const wallet = useMemo<ForYouWallet>(
    () => ({
      holdings: loaded ? holdings : null,
      availablePoints: rewards?.availablePoints,
      faucet: isFaucetNetwork(mode),
    }),
    [holdings, loaded, mode, rewards?.availablePoints],
  )

  return { offers, loading, wallet }
}

/**
 * The part of a pool's borrow APR its collateral risk premium adds: the row's own figure where it carries one, else
 * from the pool's premium (bps of the base rate, the "Premium: 30.00%" of the Borrow list), as the Borrow action reads
 * it (`borrow-preview-mapper`): the rate is the base × (1 + premium), so the premium is rate × bps / (10,000 + bps).
 */
function poolPremiumAprPct(asset: { borrowApr: number; riskPremiumAprPct?: number }, premiumBps: number | undefined): number {
  if (asset.riskPremiumAprPct != null && Number.isFinite(asset.riskPremiumAprPct)) return asset.riskPremiumAprPct
  if (premiumBps == null || !Number.isFinite(premiumBps) || !(premiumBps > 0)) return 0
  return (asset.borrowApr * premiumBps) / (10_000 + premiumBps)
}

/** The networks whose wallets the faucet funds: Sandbox and the testnets (onboarding opens Sandbox on Sepolia). */
function isFaucetNetwork(mode: NetworkModeId | null): boolean {
  return mode !== null
}

// P33: wireframe 4's For you, with the card's key figure large in brand cyan. C40 (Josue, 8 Dec 2026): always three
// cards, for every wallet: one per product where it has a market worth offering, then filled from the fallbacks
// (`forYouFallbacks`). Phones swipe them as Learn's cards; from md, three across.
// Memoised, as the rail and Learn are: the page renders for every part of its figures that loads.
export const ForYouSection = memo(function ForYouSection({ ready = true }: { ready?: boolean }) {
  const { t } = useTranslation()
  const { offers, loading, wallet } = useForYouOffers()
  const live = useMemo(() => {
    const personal: ForYouCard[] = FOR_YOU_PRODUCTS.flatMap((product) => {
      const offer = pickForYouOffer(offers, product, hasTokenIcon, HOT_MARKET_MIN_TVL_USD)
      return offer ? [{ kind: "offer" as const, offer }] : []
    })
    return fillForYouCards(personal, forYouFallbacks(offers, wallet, hasTokenIcon, HOT_MARKET_MIN_TVL_USD))
  }, [offers, wallet])
  // S7-96: the cards waited 6.9 s for the slowest read on every visit. This wallet's last cards stand in until the
  // live ones are in, as the hero's figures do; only a first visit on a device shows the loading frame.
  const mode = useNetworkMode()
  const { walletId } = useAvanaIdentity()
  const latest = useMemo(() => ({ cards: live }), [live])
  // `ready`: the hero's own signal (usePortfolioFigures). The cards drew from their reads while the hero still waited,
  // so a refresh showed one set, then another ("Lowest borrow rate", then "Your cbETH/ETH LP"; Josue, 23 Dec): they
  // now draw once, with the hero, from the same settled figures.
  const shown = useSteadyFigures(`for-you:${mode ?? "none"}:${walletId}`, latest, !loading && ready, {
    // The Sandbox's wallet is the tab's own: another tab's cards would name balances this one does not hold.
    keepCopy: mode !== null && mode !== "sandbox",
  })
  // No stand-in cards: the Sandbox's starter picks were drawn first and then swapped for the wallet's own (7.56% AAVE,
  // then 5.05% GHO; Josue, 23 Dec: "it just keeps changing"). The grey frame holds until the real three are in.
  const cards = Array.isArray(shown?.cards) && shown.cards.length > 0 ? shown.cards : null
  const carousel = useOverflowCarousel()

  return (
    // 21 Dec (Josue): no "Show more"; the three cards sit in one gray panel, loading or not, so first paint keeps the
    // panel's size. 23 Dec (Josue): on a phone the panel shows one card at a time under a small "For you" title with
    // Loop Featured's arrows, so it reads as a row to swipe; from md the title and arrows go and the three sit across.
    <section aria-label={t("For you")} data-testid="portfolio2-for-you">
      <div className="mb-5 flex items-center justify-between gap-3 md:hidden" data-testid="portfolio2-for-you-header">
        <h2 className={SECTION_TITLE_CLASS}>{t("For you")}</h2>
        <CarouselArrowButtons
          canPrev={carousel.canPrev}
          canNext={carousel.canNext}
          onPrev={() => carousel.scrollByCard(-1)}
          onNext={() => carousel.scrollByCard(1)}
          prevLabel={t("Previous card")}
          nextLabel={t("Next card")}
        />
      </div>
      <div className={PANEL_SURFACE_CLASS} data-testid="portfolio2-for-you-panel">
        <div ref={carousel.scrollerRef} className={SCROLLER_CLASS} data-testid="portfolio2-for-you-scroller">
          <ul className={STRIP_CLASS}>
            {!cards
              ? Array.from({ length: FOR_YOU_CARD_COUNT }, (_, index) => (
                  <li key={index} className={SLOT_CLASS}>
                    <ForYouCardSkeleton />
                  </li>
                ))
              : cards.map((card) => (
                  <li key={forYouCardTopic(card)} className={SLOT_CLASS}>
                    <ForYouCardView card={card} />
                  </li>
                ))}
          </ul>
        </div>
      </div>
    </section>
  )
})

/**
 * Phones: one card fills the panel and a swipe (or an arrow) moves one card, stopping on each; the panel's edge hides
 * the next card. From md the scroller does nothing and the strip is three across, as before.
 */
const SCROLLER_CLASS =
  "max-md:snap-x max-md:snap-mandatory max-md:overflow-x-auto max-md:overscroll-x-contain max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden"
const STRIP_CLASS = "flex gap-3 md:grid md:grid-cols-3"
const SLOT_CLASS = "w-full shrink-0 snap-start snap-always md:w-auto md:min-w-0"

/**
 * The card (V26, option A, rate first): Loop Featured's highlight surface (the card fill, no border) at a 12px corner
 * and 14px in, its parts in one column: the rate at the top, the market at the foot. The whole card is one link.
 */
const CARD_CLASS = cn(
  HIGHLIGHT_CARD_CLASS,
  "group relative isolate flex h-full flex-col overflow-hidden rounded-[12px] p-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40",
  // Style 2, Corner halo (Josue, 5 Dec): a white card lifted by a faint shadow; in dark, a tile a step above the panel.
  PANEL_TILE_CLASS,
  "shadow-[0_1px_2px_rgba(0,0,0,0.04),0_2px_8px_rgba(0,0,0,0.05)] dark:shadow-none",
)

/**
 * UX7: the card's token, 96px, set into its top-right corner and cut by the card's edge, so the corner carries the
 * token's colours instead of standing empty, sharp and at full colour (Josue, 5 Dec: no blur on it). Decorative: the
 * name and logo at the foot say which it is.
 */
function CornerMark({ symbol }: { symbol: string | undefined }) {
  if (!symbol) return null
  // UX27 (Josue, 5 Dec, after tokens.xyz's variant cards): under the corner token, the same token blurred into a soft
  // halo of its colours. Style 2, Corner halo: the halo stays in the corner, the rest of the card white. Both sit behind
  // the card's words (the card isolates, they are -z). Eager: on a first visit they are the page's largest picture.
  return (
    <span aria-hidden data-for-you-corner-mark="" className="pointer-events-none absolute inset-0 -z-10">
      <span data-for-you-wash="" className="absolute -right-16 -top-16 opacity-45 blur-[32px]">
        <TokenIcon symbol={symbol} pixelSize={150} eager />
      </span>
      <span data-for-you-corner-token="" className="absolute -right-5 -top-5">
        <TokenIcon symbol={symbol} pixelSize={96} eager />
      </span>
    </span>
  )
}

/** The rate: 26px in brand cyan at the page title's normal weight, on a line of its own height. */
const RATE_CLASS = cn(STAT_VALUE_CLASS, "text-[26px] leading-none text-brand")

/** The token, or the pair overlapped by 10px, at 32px: the icon itself, no tile. */
function OfferIcon({ symbols }: { symbols: readonly string[] }) {
  const [first, second] = symbols
  if (!first) return null
  if (!second) return <TokenIcon symbol={first} size="md" className="shrink-0" />
  return (
    <span className="flex shrink-0 items-center" aria-hidden>
      <TokenIcon symbol={first} size="md" className="relative z-10" />
      <TokenIcon symbol={second} size="md" className="-ml-2.5" />
    </span>
  )
}

/**
 * The card's words: the reason it suits the wallet (and its short form, read where the reason would wrap: "59.73 AAVE"
 * for "You hold 59.73 AAVE"), the rate's label, the action it opens and where it goes.
 */
type OfferCopy = { reason: string; shortReason?: string; label: string; action: string; href: string }

function heldAmount(symbol: string, balance: number, showAmounts: boolean): string {
  return `${showAmounts ? formatTokenAmount(balance, undefined, { display: true }) : "••••"} ${symbol}`
}

function holdsText(t: (key: string) => string, symbol: string, balance: number, showAmounts: boolean): string {
  return t("You hold {amount} {symbol}")
    .replace("{amount}", showAmounts ? formatTokenAmount(balance, undefined, { display: true }) : "••••")
    .replace("{symbol}", symbol)
}

function offerCopy(offer: ForYouOffer, t: (key: string) => string, showAmounts: boolean): OfferCopy {
  const held = offer.held
  const reason =
    held?.kind === "token"
      ? holdsText(t, held.symbol, held.balance, showAmounts)
      : held?.kind === "lp"
        ? t("Your {pair} LP").replace("{pair}", held.pair)
        : offer.product === "borrow"
          ? t("Lowest borrow rate")
          : t("Highest APY")
  // T14: one line at every width; where the sentence would wrap, the card reads the amount or the pair alone.
  const shortReason =
    held?.kind === "token"
      ? heldAmount(held.symbol, held.balance, showAmounts)
      : held?.kind === "lp"
        ? `${held.pair} LP`
        : undefined
  const copy: Record<ForYouProduct, () => Omit<OfferCopy, "reason">> = {
    lend: () => ({
      label: t("Deposit APY"),
      action: t("Deposit"),
      href: actionPagePath("lend", "deposit", { market: offer.marketId, return: RETURN_HREF }),
    }),
    borrow: () => ({
      label: t("Borrow APY"),
      action: t("Borrow"),
      href: actionPagePath("borrow", "borrow", {
        market: offer.marketId,
        ...(offer.assetId ? { asset: offer.assetId } : {}),
        return: RETURN_HREF,
      }),
    }),
    loop: () => ({
      label: t("Net APY"),
      action: t("Loop"),
      href: actionPagePath("loop", "loop", { market: offer.marketId, return: RETURN_HREF }),
    }),
    umbrella: () => ({
      // The staking reward, never GHO's market rate (B3).
      label: t("Staking reward"),
      action: t("Stake"),
      href: offer.href ?? "/umbrella",
    }),
  }
  return { ...copy[offer.product](), reason, ...(shortReason ? { shortReason } : {}) }
}

/** What a card shows: its figure (a rate, or the action's name) over its label, then the market or token at the foot. */
type CardView = OfferCopy & {
  topic: string
  figure: string
  /** The green "+X%" beside the rate's label: what the collateral risk premium adds to a borrow or a deposit rate. */
  premium?: string | null
  name: string
  iconSymbols: readonly string[]
}

/** The words of a card without a rate (C40): the action's name in the rate's place, and what it is for. */
function actionView(action: ForYouAction, t: (key: string) => string, showAmounts: boolean): CardView {
  switch (action.kind) {
    case "faucet":
      return {
        topic: "faucet",
        figure: t("Test tokens"),
        label: t("Enter the testnet"),
        name: t("Faucet"),
        iconSymbols: [FOR_YOU_SWAP_DEFAULT],
        reason: t("Empty wallet"),
        action: t("Test tokens"),
        href: "/onboarding",
      }
    case "loop":
      return {
        topic: "loop",
        figure: t("Loop"),
        label: t("Leverage"),
        name: action.name ?? t("Loop"),
        iconSymbols: action.iconSymbols,
        reason: t("Deepest market"),
        action: t("Loop"),
        href: action.marketId
          ? actionPagePath("loop", "loop", { market: action.marketId, return: RETURN_HREF })
          : "/loop",
      }
    case "umbrella":
      return {
        topic: "umbrella",
        figure: t("Stake"),
        label: "Umbrella",
        name: action.name ?? "Umbrella",
        iconSymbols: action.iconSymbols,
        reason: t("Protect the Hub"),
        action: t("Stake"),
        href: action.href ?? "/umbrella",
      }
    case "rewards":
      return {
        topic: "rewards",
        figure: formatPointsValue(action.points),
        label: t("AVA ready"),
        name: t("Rewards"),
        iconSymbols: ["AVA"],
        reason: t("Redeem"),
        action: t("Redeem"),
        href: "/rewards",
      }
    case "swap":
      return {
        topic: "swap",
        figure: t("Swap"),
        label: t("Any token"),
        name: action.symbol,
        iconSymbols: [action.symbol],
        reason: action.held
          ? holdsText(t, action.held.symbol, action.held.balance, showAmounts)
          : t("MEV protected"),
        ...(action.held ? { shortReason: heldAmount(action.held.symbol, action.held.balance, showAmounts) } : {}),
        action: t("Swap"),
        href: "/swap",
      }
  }
}

function cardView(card: ForYouCard, t: (key: string) => string, showAmounts: boolean): CardView {
  if (card.kind === "action") return actionView(card.action, t, showAmounts)
  const { offer } = card
  return {
    ...offerCopy(offer, t, showAmounts),
    topic: offer.product,
    figure: formatApy(offer.ratePct),
    premium: riskPremiumLabel(offer.premiumPct),
    name: offer.name,
    iconSymbols: offer.iconSymbols,
  }
}

/**
 * One card, figure first: the rate (or, with none to quote, the action's name) in brand cyan over its label, the token
 * faded into the top-right corner, then at the foot the market's 32px logo beside its name over why it suits the
 * wallet, whole (they wrap, never cut: S7-75). The whole card opens the action, and its link says which ("Deposit AAVE, 7.60% Supply APY").
 */
function ForYouCardView({ card }: { card: ForYouCard }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const view = cardView(card, t, showDollarAmounts)
  const reason: ReactNode = view.shortReason ? <FitText text={view.reason} short={view.shortReason} /> : view.reason
  const ariaLabel =
    card.kind === "offer"
      ? `${view.action} ${view.name}, ${view.figure} ${view.label}${view.premium ? ` ${view.premium}` : ""}`
      : `${view.figure} ${view.name}, ${view.label}`
  return (
    <article className="h-full" data-product={view.topic}>
      <Link href={view.href} aria-label={ariaLabel} className={CARD_CLASS}>
        <CornerMark symbol={view.iconSymbols[0]} />
        <div className={RATE_CLASS} data-for-you-rate="">
          {view.figure}
        </div>
        <div className="mt-1.5 whitespace-nowrap text-[12px] leading-4 text-muted-foreground">
          {view.label}
          {view.premium ? (
            <span className="ms-1.5 tabular-nums text-success" data-testid="risk-premium-label">
              {view.premium}
            </span>
          ) : null}
        </div>
        <div className="mt-auto flex min-w-0 items-center gap-2.5 pt-5">
          <OfferIcon symbols={view.iconSymbols} />
          <div className="min-w-0 flex-1">
            <h3 className="mb-0 break-words text-[14px] font-normal leading-5 text-foreground">{view.name}</h3>
            <p className="mb-0 break-words text-[12px] leading-4 text-muted-foreground">{reason}</p>
          </div>
        </div>
      </Link>
    </article>
  )
}

/** A card's placeholder while the markets load: the rate over its label, then the logo, the name and reason. */
function ForYouCardSkeleton() {
  return (
    <div className={CARD_CLASS} aria-hidden data-testid="for-you-card-skeleton">
      <Skeleton className="h-[26px] w-24 rounded-xs" />
      <Skeleton className="mt-1.5 h-4 w-20 rounded-xs" />
      <div className="mt-auto flex items-center gap-2.5 pt-5">
        <Skeleton className="size-8 shrink-0 rounded-full" />
        <div className="min-w-0 flex-1">
          <Skeleton className="h-5 w-3/5 rounded-xs" />
          <Skeleton className="h-4 w-4/5 rounded-xs" />
        </div>
      </div>
    </div>
  )
}

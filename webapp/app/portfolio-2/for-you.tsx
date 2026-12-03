"use client"

import Link from "next/link"
import { useMemo } from "react"
import { HIGHLIGHT_CARD_CLASS } from "@/app/components/card-surface-tokens"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { HOT_MARKET_MIN_TVL_USD, pairName, type HotMarketProduct } from "@/app/components/hot-markets/hot-markets-model"
import { useHotMarkets } from "@/app/components/hot-markets/use-hot-markets"
import { TokenIcon } from "@/app/components/token-icon"
import type { DashboardLoopRow } from "@/app/dashboard/loop-collateral-table"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { useBorrowSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { formatApy, formatTokenAmount } from "@/app/lib/format"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { WalletRewards } from "@/app/lib/rewards/use-wallet-rewards"
import { getTokenIconMeta } from "@/app/lib/token-icons"
import { STAT_VALUE_CLASS, statValueSizeClass } from "@/app/lib/ui/stat-value-size"
import { ROW_BUTTON_CLASS, SECTION_TITLE_CLASS, STAT_LABEL_CLASS } from "@/app/lib/ui/type-scale"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import type { BorrowSpokeGroup } from "./borrow-groups"
import {
  FOR_YOU_PRODUCTS,
  heldSymbolKey,
  pairKey,
  pickForYouOffer,
  type ForYouHeld,
  type ForYouOffer,
  type ForYouProduct,
} from "./for-you-model"
import { useDepositableTokens } from "./use-depositable-tokens"

const RETURN_HREF = "/portfolio"

/** The Hot markets products whose numbers Lend's and Loop's cards show; every market of them, the floor applied here. */
const HOT_PRODUCTS: readonly HotMarketProduct[] = ["lend", "loop"]
const HOT_MARKET_COUNT = 100

/** Opens the header's notifications panel through its trigger, as the drawer's gear opens Settings; an open panel stays open. */
function openNotificationsPanel() {
  const trigger = document.querySelector<HTMLElement>('[data-header-trigger="notifications"]')
  if (trigger && trigger.getAttribute("aria-expanded") !== "true") trigger.click()
}

/** A market is offered only when every token of its icon has a real icon (never the letter fallback). */
function hasTokenIcon(symbol: string): boolean {
  return Boolean(getTokenIconMeta(symbol).iconUrl)
}

/**
 * Every market For you can offer, with what the wallet holds for it. Lend and Loop: the Hot markets rail's markets and
 * numbers. Borrow: each pool's borrowable assets at the APR the Borrow action page quotes there, held when the wallet
 * holds or has pledged that pool's LP.
 */
function useForYouOffers(): { offers: ForYouOffer[]; loading: boolean } {
  const { walletId } = useAvanaIdentity()
  const { tokens: depositable, holdings } = useDepositableTokens(walletId)
  const hot = useHotMarkets(HOT_PRODUCTS, HOT_MARKET_COUNT, 0)
  const borrow = useBorrowSessionContextOptional()

  const offers = useMemo(() => {
    const out: ForYouOffer[] = []
    const tokens = new Map(holdings.map((holding) => [heldSymbolKey(holding.symbol), holding]))
    const lpPairs = new Map<string, string>()

    if (borrow) {
      const account = borrow.state.accounts[walletId]
      for (const pool of borrow.marketSummaries) {
        const symbols = pool.visuals.map((visual) => visual.symbol)
        const pair = pairName(symbols)
        const lpHeld =
          (account?.walletLpBalancesUsd6[pool.id] ?? 0n) > 0n ||
          (account?.collateralPositions.some((position) => position.marketId === pool.id) ?? false)
        if (lpHeld) lpPairs.set(pairKey(symbols), pair)
        const held: ForYouHeld | undefined = lpHeld ? { kind: "lp", pair } : undefined
        let assets: ReturnType<typeof borrow.getBorrowableAssetsForMarket> = []
        try {
          assets = borrow.getBorrowableAssetsForMarket(pool.id)
        } catch {
          // A market the wallet's account cannot be read for offers nothing.
        }
        for (const asset of assets) {
          out.push({
            product: "borrow",
            marketId: pool.id,
            assetId: asset.id,
            name: asset.symbol,
            iconSymbols: [asset.symbol],
            ratePct: asset.borrowApr,
            tvlUsd: pool.tvlUsd,
            ...(held ? { held } : {}),
          })
        }
      }
    }

    for (const market of hot.markets) {
      if (market.product !== "lend" && market.product !== "loop") continue
      const product: ForYouProduct = market.product
      const symbols = market.iconSymbols?.length ? market.iconSymbols : [market.name]
      let held: ForYouHeld | undefined
      if (product === "lend") {
        const token =
          depositable.find((entry) => entry.marketId === market.id) ?? tokens.get(heldSymbolKey(market.name))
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
        if (lp) held = { kind: "lp", pair: market.name }
        else if (token) held = { kind: "token", symbol: token.symbol, balance: token.balance }
      }
      out.push({
        product,
        marketId: market.id,
        name: market.name,
        iconSymbols: symbols,
        ratePct: market.apyPct,
        tvlUsd: market.tvlUsd,
        ...(held ? { held } : {}),
        ...(market.preview ? { preview: true } : {}),
      })
    }
    return out
  }, [borrow, depositable, holdings, hot.markets, walletId])

  return { offers, loading: hot.loading }
}

/**
 * The legacy inputs Portfolio 2 still passes (P26's notification cards read them). P33's cards read the markets and
 * the wallet themselves, so none of these is used.
 */
export type ForYouSectionProps = {
  borrowGroups?: readonly BorrowSpokeGroup[] | undefined
  loopRows?: readonly DashboardLoopRow[] | undefined
  rewards?: WalletRewards | undefined
}

// P33: wireframe 4's For you: three cards, one per product, each the wallet's best market there, with the card's
// key figure large in brand cyan and one button. Phones swipe them as Learn's cards; from md, three across.
export function ForYouSection(_props: ForYouSectionProps) {
  const { t } = useTranslation()
  const { offers, loading } = useForYouOffers()
  const slots = useMemo(
    () =>
      FOR_YOU_PRODUCTS.map((product) => ({
        product,
        offer: pickForYouOffer(offers, product, hasTokenIcon, HOT_MARKET_MIN_TVL_USD),
      })).filter((slot) => slot.offer || loading),
    [loading, offers],
  )

  if (slots.length === 0) return null

  return (
    <section aria-labelledby="for-you-title" data-testid="portfolio2-for-you">
      <div className="mb-2 flex h-6 items-center justify-between gap-3">
        <h2 id="for-you-title" className={SECTION_TITLE_CLASS}>
          {t("For you")}
        </h2>
        <button type="button" onClick={openNotificationsPanel} className="text-[13px] text-brand hover:underline">
          {t("Show more")}
        </button>
      </div>
      <ul className={STRIP_CLASS}>
        {slots.map(({ product, offer }) => (
          <li key={product} className={SLOT_CLASS}>
            {offer ? <ForYouCardView offer={offer} /> : <ForYouCardSkeleton />}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Learn's phone row (a swipe row of 260px cards through the page gutter), then three across from md. */
const STRIP_CLASS =
  "-mx-3 flex snap-x snap-mandatory scroll-px-3 gap-3 overflow-x-auto overscroll-x-contain px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:mx-0 md:grid md:snap-none md:grid-cols-3 md:overflow-visible md:px-0"
const SLOT_CLASS = "w-[260px] shrink-0 snap-start md:w-auto md:min-w-0"

/** The card: Loop Featured's highlight surface, its parts in one column, the figure at the foot. */
const CARD_CLASS = cn(HIGHLIGHT_CARD_CLASS, "flex h-full flex-col p-4")

/** The token, or the pair overlapped, as Hot markets draws a market: the icon itself, no tile. */
function OfferIcon({ symbols }: { symbols: readonly string[] }) {
  const [first, second] = symbols
  if (!first) return null
  if (!second) return <TokenIcon symbol={first} size="md" className="shrink-0" />
  return (
    <span className="relative inline-flex h-8 w-12 shrink-0 items-center" aria-hidden>
      <TokenIcon symbol={first} size="md" className="absolute left-0 top-0 z-10" />
      <TokenIcon symbol={second} size="md" className="absolute left-4 top-0" />
    </span>
  )
}

/** The card's words: its headline, the reason it suits the wallet, the figure's label, the button and where it goes. */
type OfferCopy = { headline: string; reason: string; label: string; action: string; href: string }

function offerCopy(offer: ForYouOffer, t: (key: string) => string, showAmounts: boolean): OfferCopy {
  const rate = formatApy(offer.ratePct)
  const held = offer.held
  const reason =
    held?.kind === "token"
      ? t("You hold {amount} {symbol}")
          .replace("{amount}", showAmounts ? formatTokenAmount(held.balance) : "••••")
          .replace("{symbol}", held.symbol)
      : held?.kind === "lp"
        ? t("With your {pair} LP").replace("{pair}", held.pair)
        : offer.product === "borrow"
          ? t("Lowest borrow rate")
          : t("Highest APY")
  const copy: Record<ForYouProduct, () => Omit<OfferCopy, "reason">> = {
    lend: () => ({
      headline: t("Earn {apy} on {symbol}").replace("{apy}", rate).replace("{symbol}", offer.name),
      label: t("Supply APY"),
      action: t("Deposit"),
      href: actionPagePath("lend", "deposit", { market: offer.marketId, return: RETURN_HREF }),
    }),
    borrow: () => ({
      headline: t("Borrow {symbol} at {rate}").replace("{symbol}", offer.name).replace("{rate}", rate),
      label: t("Borrow APR"),
      action: t("Borrow"),
      href: actionPagePath("borrow", "borrow", {
        market: offer.marketId,
        ...(offer.assetId ? { asset: offer.assetId } : {}),
        return: RETURN_HREF,
      }),
    }),
    loop: () => ({
      headline: t("Loop {pair} · {apy} APY").replace("{pair}", offer.name).replace("{apy}", rate),
      label: t("Net APY"),
      action: t("Loop"),
      href: actionPagePath("loop", "loop", { market: offer.marketId, return: RETURN_HREF }),
    }),
  }
  return { ...copy[offer.product](), reason }
}

/**
 * One product's card: the icon with the button beside it, the headline on its own line across the card (two lines at
 * most in the long locales), why it suits the wallet, then the key figure in brand cyan over its label. The button
 * sits by the icon, where a 190px card at 1024 still holds it whole.
 */
function ForYouCardView({ offer }: { offer: ForYouOffer }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const copy = offerCopy(offer, t, showDollarAmounts)
  const figure = formatApy(offer.ratePct)
  return (
    <article className={CARD_CLASS} data-product={offer.product} data-preview={offer.preview ? "true" : undefined}>
      {/* A label too long for the row (Portuguese "Pedir emprestado" in a 190px card) drops under the icon, whole. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <OfferIcon symbols={offer.iconSymbols} />
        <Link href={copy.href} className={cn(buttonVariants({ variant: "brand" }), ROW_BUTTON_CLASS, "ml-auto shrink-0")}>
          {copy.action}
        </Link>
      </div>
      <h3 className="mb-0 mt-3 line-clamp-2 text-[14px] font-medium leading-5 text-foreground">{copy.headline}</h3>
      <p className="mb-0 mt-1 line-clamp-2 text-[13px] leading-[18px] text-muted-foreground">{copy.reason}</p>
      <div className="mt-auto pt-4">
        <div className={cn(STAT_VALUE_CLASS, statValueSizeClass(figure), "text-brand")}>{figure}</div>
        <div className={cn(STAT_LABEL_CLASS, "mt-1 leading-4")}>
          {copy.label}
          {/* Preview (M34): the figure is the market's preview, as the Hot markets rail marks it. */}
          {offer.preview ? <span data-preview-label="">{` · ${t("Preview")}`}</span> : null}
        </div>
      </div>
    </article>
  )
}

/** A card's placeholder while the markets load: the icon and button, the headline and reason, the figure. */
function ForYouCardSkeleton() {
  return (
    <div className={CARD_CLASS} aria-hidden data-testid="for-you-card-skeleton">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="size-8 rounded-full" />
        <Skeleton className="h-8 w-[88px] rounded-radius-sm" />
      </div>
      <Skeleton className="mt-3 h-5 w-4/5 rounded-xs" />
      <Skeleton className="mt-1 h-[18px] w-3/5 rounded-xs" />
      <div className="mt-auto pt-4">
        <Skeleton className="h-5 w-16 rounded-xs" />
        <Skeleton className="mt-1 h-4 w-20 rounded-xs" />
      </div>
    </div>
  )
}

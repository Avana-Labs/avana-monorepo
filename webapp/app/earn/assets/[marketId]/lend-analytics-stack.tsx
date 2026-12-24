"use client"

import { Component, useMemo, type ComponentProps, type ReactNode } from "react"
import { DetailFaqSection } from "@/app/borrow/_detail/ui/DetailFaqSection"
import {
  LEND_KIND_CONFIG,
  DetailMarketTransactions,
} from "@/app/components/detail-transaction-table/detail-market-transactions"
import { DetailPageNotice } from "@/app/components/detail-page-primitives"
import { localizeFaqs } from "@/app/lib/borrow-detail/localize-faqs"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { LendMarketDetail } from "@/app/lib/lend-detail"
import { DetailTopHolders } from "@/app/components/detail-page/detail-market-insights"
import { DetailSpokeDistribution } from "@/app/components/detail-page/spoke-distribution"

type TransactionProps = ComponentProps<typeof DetailMarketTransactions>

/**
 * One optional section that cannot take the page down: a Convex query that errors (or is not deployed yet, as
 * `hubAssets:allocationBySlug` was on 22 Dec) hides that section and leaves the rest of the Earn page in place.
 */
export class OptionalSectionBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    if (process.env.NODE_ENV !== "production") console.warn("[earn] optional section hidden:", error)
  }

  render() {
    return this.state.failed ? null : this.props.children
  }
}

/**
 * The deferred analytics stack, as ONE lazily loaded module with plain imports. Each section used
 * to be its own lazy chunk that popped in at full height above content already on screen; loading
 * the stack whole lets it arrive at once, off screen, behind the shared placeholder.
 */
export function LendAnalyticsStack({
  detail,
  seedRows,
  sessionRows,
  marketId,
  priceUsd,
  walletAddress,
}: {
  detail: LendMarketDetail
  seedRows: TransactionProps["seedRows"]
  sessionRows: TransactionProps["sessionRows"]
  marketId: string
  priceUsd?: number
  walletAddress?: string
}) {
  const { t } = useTranslation()
  const assetSymbol = detail.hero.symbol
  // The wallet's Umbrella stakes of this asset sit in its Activity History beside its supplies (Josue, 22 Dec).
  const umbrella = useMemo(
    () => ({ marketId, assetSymbol, priceUsd, walletAddress }),
    [assetSymbol, marketId, priceUsd, walletAddress],
  )
  return (
    <>
      <DetailTopHolders scope="lend" slug={marketId} symbol={detail.hero.symbol} totalUsd={detail.supplyBorrow.supplied.aggregate ?? detail.supplyBorrow.supplied.points.at(-1)?.v} />
      {/* Where the Hub's borrowed money is: every Spoke drawing this asset, with a link to its page (Josue, 22 Dec). */}
      <OptionalSectionBoundary>
        <DetailSpokeDistribution slug={marketId} symbol={detail.hero.symbol} />
      </OptionalSectionBoundary>
      <DetailMarketTransactions
        scope="lend"
        slug={marketId}
        seedRows={seedRows}
        sessionRows={sessionRows}
        kindConfig={LEND_KIND_CONFIG}
        context={{ assetSymbol: detail.hero.symbol }}
        umbrella={umbrella}
      />
      <DetailFaqSection
        title={t("General FAQs")}
        items={localizeFaqs(detail.faqs, t).map((faq) => ({ question: faq.question, answer: <p>{faq.answer}</p> }))}
      />
      <DetailPageNotice product="lend" />
    </>
  )
}

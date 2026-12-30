"use client"

import type { ComponentProps } from "react"
import { DetailFaqSection } from "@/app/borrow/_detail/ui/DetailFaqSection"
import {
  LOOP_KIND_CONFIG,
  DetailMarketTransactions,
} from "@/app/components/detail-transaction-table/detail-market-transactions"
import { DetailPageNotice } from "@/app/components/detail-page-primitives"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { loopFaqs } from "@/app/lib/loop-system/content"
import { DetailTopHolders } from "@/app/components/detail-page/detail-market-insights"

type TransactionProps = ComponentProps<typeof DetailMarketTransactions>

export function LoopAnalyticsStack({
  detail,
  seedRows,
  sessionRows,
}: {
  detail: LoopMarketDetail
  seedRows: TransactionProps["seedRows"]
  sessionRows: TransactionProps["sessionRows"]
}) {
  const { t } = useTranslation()
  return (
    <>
      <DetailTopHolders scope="loop" slug={detail.market.poolSlug} totalUsd={detail.market.tvlUsd} maxLeverage={detail.market.maxLeverage} />
      <DetailMarketTransactions
        scope="pool"
        slug={detail.market.poolSlug}
        keepSeedRows
        seedRows={seedRows}
        sessionRows={sessionRows}
        kindConfig={LOOP_KIND_CONFIG}
        context={{
          collateralSymbol: detail.row.protocol,
          borrowableSymbol: detail.row.asset,
        }}
      />
      <DetailFaqSection
        title={t("Leverage FAQs")}
        items={loopFaqs(detail.market, t).map((faq) => ({ question: faq.question, answer: <p>{faq.answer}</p> }))}
      />
      <DetailPageNotice product="loop" />
    </>
  )
}

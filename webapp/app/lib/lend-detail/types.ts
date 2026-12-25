import type { HeroContract } from "@/app/lib/detail-page/hero-contract"

import type { ChartFeed } from "@/app/components/charts"
import type { LendMarket } from "@/app/lib/lend-system/model/types"
import type { AboutCard, QuickStat, RiskAssessment, Series, TxHistoryRow } from "@/app/lib/borrow-detail"
import type { FaqContent } from "@/app/lib/borrow-detail/content-model"
import type { ProtocolParameterRow } from "@/app/lib/borrow-detail/protocol-parameters"

export type LendTokenVisual = {
  symbol: string
  shortLabel: string
  bgClass: string
  textClass: string
  iconUrl?: string
}

export type LendMarketHero = {
  visual: LendTokenVisual
  name: string
  symbol: string
  subtitle: string
  chain: string
  category: "stable" | "crypto"
  venue: string
  /** Link to the source contract / external explorer. */
  explorerUrl?: string
  /** The Hub asset's token contract from services/convex; null or absent when there is none. */
  contract?: HeroContract | null
}

export type LendMarketDetail = {
  id: string
  hero: LendMarketHero
  heroFeed?: ChartFeed
  quickStats: QuickStat[]
  utilizationPct: number
  borrowAprPct: number
  protocolParameters: ProtocolParameterRow[]
  supplyBorrow: {
    supplied: Series
    borrowed: Series
    utilization: Series
  }
  risk: RiskAssessment
  about: AboutCard
  faqs: FaqContent[]
  transactions: TxHistoryRow[]
  row: LendMarket
}

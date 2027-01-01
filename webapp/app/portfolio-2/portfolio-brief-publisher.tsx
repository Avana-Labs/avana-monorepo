"use client"

import { useEffect, useMemo } from "react"
import { loopMarketHref } from "@/app/lib/loop-system/read-model"
import { loopEquityUsd } from "./loop-groups"
import { portfolioBrief, publishPortfolioBrief } from "./portfolio-brief"
import { depositMarketId, openDeposits, usePortfolioLendData } from "./tabs/earn-tab"
import { usePortfolioLoops } from "./tabs/loop-tab"
import { usePricesLive } from "./use-live-prices"
import { marketHref } from "@/app/lib/market-address/book"

/** Mounted inside the Sandbox's sessions (through `SandboxNetValuePublisher`): hands the header's notifications drawer the Portfolio's own day of earnings and best performer, from the Earn tab's deposits and the Loop tab's loops, so the drawer and the Portfolio never quote two rates for one position. */
export default function PortfolioBriefPublisher() {
  // Only the Earn tab keeps the copy of its deposits: this reader's prices are not the page's.
  const lend = usePortfolioLendData({ keepCopy: false })
  const loops = usePortfolioLoops()
  const pricesLive = usePricesLive()
  const ready = lend.loaded && lend.lendSession.positionsLoaded && !loops.loading && pricesLive

  const brief = useMemo(() => {
    if (!ready) return null
    const supplies = openDeposits(lend.data.investments).map((inv) => ({
      subject: inv.symbol,
      valueUsd: inv.suppliedUsd,
      apyPct: inv.apyPct,
      href: marketHref("earn", depositMarketId(inv, lend.lendSession.state.markets)),
      earnedUsd: inv.earnedUsd,
    }))
    const loopRows = loops.rows.map((row) => ({
      subject: row.market.pairLabel,
      equityUsd: loopEquityUsd(row),
      netApyPct: row.netApyPct,
      href: loopMarketHref(row.market),
    }))
    return portfolioBrief(supplies, loopRows)
  }, [lend.data.investments, lend.lendSession.state.markets, loops.rows, ready])

  useEffect(() => {
    publishPortfolioBrief(brief ?? "pending")
  }, [brief])
  useEffect(() => () => publishPortfolioBrief(null), [])
  return null
}

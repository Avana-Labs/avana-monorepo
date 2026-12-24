"use client"

import { fixedDigits } from "@/app/lib/format"
import { formatLtvPct } from "@/app/lib/borrow-market-rows"
import { poolSymbolsFromId, readablePoolName } from "@/app/lib/pool-names"
import { feeTierLabel } from "@/app/lib/borrow-system/fee-tier"
import { getTokenIconMeta } from "@/app/lib/token-icons"
import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { TokenBubble } from "@/app/borrow/components/atoms"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { MarketDetailLink } from "@/app/components/market-detail-link"
import { WalletBalanceCell, useDetailWalletBalances } from "@/app/borrow/_detail/ui/detail-wallet-balances"
import { cn } from "@/lib/utils"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import {
  DesktopTableSurface,
  PhoneFigureColumnCell,
  PhoneFigureColumnHeader,
  SortHeaderButton,
} from "@/app/components/market-table-primitives"
import type { AssetDetail } from "@/app/lib/borrow-detail"
import { resolveCollateralForAsset } from "@/app/lib/borrow-detail/cross-market"
import { borrowMarketDetailPath } from "@/app/lib/borrow-routes"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { PHONE_INDEX_HEADER, TABLE_HEADER_ROW, tableAriaSort } from "@/app/lib/ui/table-row-hover"
import {
  DETAIL_CAPTION_CLASS,
  DETAIL_CELL_CLASS,
  DETAIL_FIGURE_CLASS,
  DETAIL_HOVER_CLASS,
  DETAIL_HOVER_LAST_CLASS,
  DETAIL_ICON_CLASS,
  DETAIL_ICON_ROW_CLASS,
  DETAIL_INDEX_CELL_CLASS,
  DETAIL_ROW_CLASS,
  DETAIL_TABLE_CLASS,
  DETAIL_TEXT_CLASS,
} from "@/app/lib/ui/detail-table"

type Props = { detail: AssetDetail; id?: string }
type SortKey = "pool" | "cf" | "allocation"

/**
 * The # shows on phones (C49: `#` · pair · one figure, the list tables' phone look) and from xl: from sm to xl the
 * row has no room to spare beside the sidebar.
 */
const INDEX_XL_ONLY = "sm:max-xl:hidden"

/** The pair's name, a link: the row's 14px text, with a focus ring of its own. */
const NAME_LINK_CLASS = cn(DETAIL_TEXT_CLASS, "rounded-sm focus-visible:outline-2 focus-visible:outline-ring")

/** A pair's token icon: 20px, bare (no ring or plate). */
const PAIR_ICON_CLASS = cn("bg-transparent", DETAIL_ICON_CLASS)

function poolIdFromAllocationRow(assetId: string, rowId: string) {
  const prefix = `${assetId}-`
  return rowId.startsWith(prefix) ? rowId.slice(prefix.length) : rowId
}

function marketHrefForAllocationRow(assetId: string, rowId: string) {
  return borrowMarketDetailPath(poolIdFromAllocationRow(assetId, rowId))
}

/**
 * The pair's two symbols from a pair name ("USDC / GHO") or a manifest id ("univ4-USDC-USDe-100",
 * "uni-loop-cbBTC-WBTC-500"): every id part with a capital letter is a token, so mixed-case symbols (USDe, cbBTC,
 * wstETH) read too, where `poolSymbolsFromId` keeps only all-caps ones and left "univ4-USDC-USDe-100" raw.
 */
export function allocationPairSymbols(name: string): [string, string] | null {
  if (name.includes("/")) return poolSymbolsFromId(name)
  const parts = name
    .split("-")
    .filter((part) => /^[A-Za-z][A-Za-z0-9.+]*$/.test(part) && part !== part.toLowerCase())
  return parts.length >= 2 ? [parts[0]!, parts[1]!] : null
}

/** "Uniswap v4", kept; a label written all in lower case ("ethereum") starts with a capital. */
function displayLabel(label: string | undefined): string {
  const text = label?.trim() ?? ""
  return text && text === text.toLowerCase() ? text.charAt(0).toUpperCase() + text.slice(1) : text
}

type FoldableRow = AssetDetail["allocation"][number]

/**
 * One row per pair (Josue, 22 Dec: 42 rows, "USDC / GHO" six times, raw "univ4-USDC-USDe-100"): a pair's bands and
 * fee tiers on this Spoke fold into one row, as the Borrow list folds them. Its share and value add up; its collateral
 * factor is its best band's, as the list's LTV; it opens its largest pool; its fee tiers read lowest first.
 */
export function foldAllocationRows(rows: readonly FoldableRow[]): Array<FoldableRow & { rowIds: string[] }> {
  const groups = new Map<string, FoldableRow[]>()
  for (const row of rows) {
    const symbols = allocationPairSymbols(row.poolName)
    const key = symbols ? symbols.map((symbol) => symbol.toUpperCase()).sort().join("/") : `row:${row.id}`
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  return [...groups.values()].map((group) => {
    const lead = [...group].sort((a, b) => b.valueUsd - a.valueUsd || b.sharePct - a.sharePct)[0]!
    // A listing name ("GHO / USDC") over one read out of a manifest id.
    const named = group.find((row) => row.poolName.includes("/"))
    const symbols = allocationPairSymbols(named?.poolName ?? lead.poolName)
    const poolName = named
      ? readablePoolName(named.poolName)
      : symbols
        ? `${symbols[0]} / ${symbols[1]}`
        : readablePoolName(lead.poolName)
    const fees = new Map<string, number>()
    for (const row of group) {
      const label = row.feeTier ?? feeTierLabel({ name: row.poolName })
      if (label) fees.set(label, Number.parseFloat(label))
    }
    const feeTier = [...fees.entries()].sort((a, b) => a[1] - b[1]).map(([label]) => label).join(" · ")
    const cfs = group.map((row) => row.collateralFactorPct).filter((cf): cf is number => cf !== undefined)
    return {
      ...lead,
      poolName,
      venueLabel: displayLabel(lead.venueLabel || group.find((row) => row.venueLabel)?.venueLabel),
      ...(symbols ? { visuals: [tokenVisual(symbols[0]), tokenVisual(symbols[1])] as FoldableRow["visuals"] } : {}),
      ...(feeTier ? { feeTier } : {}),
      ...(cfs.length > 0 ? { collateralFactorPct: Math.max(...cfs) } : {}),
      sharePct: group.reduce((sum, row) => sum + row.sharePct, 0),
      valueUsd: group.reduce((sum, row) => sum + row.valueUsd, 0),
      rowIds: group.map((row) => row.id),
    }
  })
}

/** A token's bubble visual with its real icon. */
function tokenVisual(symbol: string) {
  const meta = getTokenIconMeta(symbol)
  return {
    symbol: meta.symbol,
    shortLabel: meta.symbol.slice(0, 4),
    bgClass: meta.bgClass,
    textClass: meta.textClass,
    iconUrl: meta.iconUrl,
  }
}

export function AllocationBreakdownCard({ detail, id }: Props) {
  const { t } = useTranslation()
  const router = useRouter()
  const [sortKey, setSortKey] = useState<SortKey>("allocation")
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc")
  const wallet = useDetailWalletBalances()
  const [phoneFigure, setPhoneFigure] = useState<"allocation" | "cf" | "wallet">("allocation")
  const shownPhoneFigure = phoneFigure === "wallet" && !wallet.connected ? "allocation" : phoneFigure
  const phoneFigures = [
    { id: "allocation" as const, label: t("Allocation") },
    { id: "cf" as const, label: t("Max LTV") },
    ...(wallet.connected ? [{ id: "wallet" as const, label: t("Wallet balance") }] : []),
  ]

  const helpText = t("Assets that can be used as collateral to borrow {symbol} from this market.").replace(
    "{symbol}",
    detail.hero.symbol,
  )

  const collateralFactorByPoolId = useMemo(() => {
    const map = new Map<string, number>()
    for (const market of resolveCollateralForAsset(detail.row)) {
      map.set(market.id, market.collateralFactorPct)
    }
    // Prefer Convex-hydrated CF on allocation rows when present.
    for (const row of detail.allocation) {
      if (row.collateralFactorPct === undefined) continue
      const poolId = poolIdFromAllocationRow(detail.row.id, row.id)
      map.set(poolId, row.collateralFactorPct)
    }
    return map
  }, [detail.allocation, detail.row])

  const rows = useMemo(() => {
    const direction = sortDirection === "asc" ? 1 : -1
    return foldAllocationRows(detail.allocation)
      .map((row) => {
        const poolId = poolIdFromAllocationRow(detail.row.id, row.id)
        const poolIds = row.rowIds.map((rowId) => poolIdFromAllocationRow(detail.row.id, rowId))
        const cfs = poolIds.map((id) => collateralFactorByPoolId.get(id)).filter((cf): cf is number => cf !== undefined)
        return {
          ...row,
          // A row's own visuals without an icon take the token's icon by symbol, so no pair shows bare letters.
          visuals: row.visuals.map((visual) =>
            visual.iconUrl || !visual.symbol ? visual : { ...visual, ...tokenVisual(visual.symbol) },
          ) as typeof row.visuals,
          poolId,
          poolIds,
          href: marketHrefForAllocationRow(detail.row.id, row.id),
          collateralFactorPct: cfs.length > 0 ? Math.max(...cfs) : (row.collateralFactorPct ?? 0),
        }
      })
      .sort((a, b) => {
        switch (sortKey) {
          case "cf":
            return (a.collateralFactorPct - b.collateralFactorPct) * direction
          case "allocation":
            return (a.sharePct - b.sharePct) * direction
          case "pool":
          default:
            return a.poolName.localeCompare(b.poolName) * direction
        }
      })
  }, [collateralFactorByPoolId, detail.allocation, detail.row.id, sortDirection, sortKey])

  const toggleSort = (nextKey: SortKey) => {
    if (sortKey === nextKey) {
      setSortDirection((current) => (current === "asc" ? "desc" : "asc"))
      return
    }
    setSortKey(nextKey)
    setSortDirection(nextKey === "pool" ? "asc" : "desc")
  }

  return (
    <section id={id} aria-label={t("Supported collateral")} className="space-y-5">
      <div className="flex items-center gap-1.5">
        <h2 className={SECTION_TITLE_CLASS}>
          {t("Supported collateral")}
        </h2>
        <ActionMetricHelp text={helpText} topic="Supported collateral" />
      </div>

      {rows.length === 0 ? (
        <p className="text-[13px] text-muted-foreground dark:text-white/44">
          {t("No pools currently expose {symbol} as a borrow asset.").replace("{symbol}", detail.hero.symbol)}
        </p>
      ) : (
        <DesktopTableSurface className="!rounded-none">
          {/* The Activity History's look (lib/ui/detail-table.ts): 13px text in one-line rows, 14px figures, 20px
              icons, no line between rows. Every column is as wide as its content (auto widths, not the fixed ones), so
              a pair's name is never cut and a narrow screen scrolls the table; the row (and the pair's name, a link)
              opens the market. */}
          <div className="overflow-x-auto">
            <table className={cn(DETAIL_TABLE_CLASS, "table-auto")}>
              <thead>
                <tr className={TABLE_HEADER_ROW}>
                  <th className={cn(PHONE_INDEX_HEADER, INDEX_XL_ONLY)}>#</th>
                  <th
                    className="px-2 text-left sm:max-xl:rounded-s-lg sm:max-xl:pl-4"
                    aria-sort={tableAriaSort(sortKey === "pool", sortDirection)}
                  >
                    <SortHeaderButton
                      label={t("Asset")}
                      active={sortKey === "pool"}
                      direction={sortDirection}
                      onClick={() => toggleSort("pool")}
                    />
                  </th>
                  <PhoneFigureColumnHeader options={phoneFigures} value={shownPhoneFigure} onChange={setPhoneFigure} />
                  <th
                    className="px-2 text-right max-sm:hidden"
                    aria-sort={tableAriaSort(sortKey === "cf", sortDirection)}
                  >
                    <SortHeaderButton
                      label={t("Max LTV")}
                      active={sortKey === "cf"}
                      direction={sortDirection}
                      onClick={() => toggleSort("cf")}
                    />
                  </th>
                  <th
                    className={cn("px-2 text-right max-sm:hidden", !wallet.connected && "pr-4")}
                    aria-sort={tableAriaSort(sortKey === "allocation", sortDirection)}
                  >
                    <SortHeaderButton
                      label={t("Allocation")}
                      active={sortKey === "allocation"}
                      direction={sortDirection}
                      onClick={() => toggleSort("allocation")}
                    />
                  </th>
                  {wallet.connected ? <th className="pl-2 pr-4 text-right max-sm:hidden">{t("Wallet balance")}</th> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => {
                  const caption = [row.venueLabel, row.feeTier ? t(row.feeTier) : null].filter(Boolean).join(" · ")
                  return (
                    <tr
                      key={row.id}
                      className={cn(DETAIL_ROW_CLASS, "cursor-pointer")}
                      onClick={() => router.push(row.href)}
                    >
                      <td className={cn(DETAIL_INDEX_CELL_CLASS, INDEX_XL_ONLY)}>{index + 1}</td>
                      {/* From sm to xl the # is hidden: the pair starts the row and its hover. */}
                      <td
                        className={cn(
                          DETAIL_CELL_CLASS,
                          DETAIL_HOVER_CLASS,
                          "px-2 sm:max-xl:pl-4 sm:max-xl:group-hover:rounded-s-radius-lg",
                        )}
                      >
                        {/* One line: the pair's two 20px icons (the second over the first, as the Activity History draws
                            an LP pair), the pool's name, then its protocol and fee tier muted. */}
                        <div className={DETAIL_ICON_ROW_CLASS}>
                          <span className="flex shrink-0 items-center" aria-hidden>
                            <TokenBubble visual={row.visuals[0]} size="sm" ring={false} className={PAIR_ICON_CLASS} />
                            <TokenBubble
                              visual={row.visuals[1]}
                              size="sm"
                              ring={false}
                              className={cn("-ml-1.5", PAIR_ICON_CLASS)}
                            />
                          </span>
                          <MarketDetailLink
                            href={row.href}
                            onClick={(event) => event.stopPropagation()}
                            className={NAME_LINK_CLASS}
                          >
                            {row.poolName}
                          </MarketDetailLink>
                          {/* A phone leaves the protocol out, as the list tables' phone rows: # · pair · one figure. */}
                          {caption ? <span className={cn(DETAIL_CAPTION_CLASS, "max-sm:hidden")}>{caption}</span> : null}
                        </div>
                      </td>
                      <PhoneFigureColumnCell className={DETAIL_CELL_CLASS}>
                        {shownPhoneFigure === "wallet" ? (
                          <WalletBalanceCell usd={wallet.lpUsd(row.poolIds)} />
                        ) : (
                          <span className={DETAIL_FIGURE_CLASS}>
                            {shownPhoneFigure === "cf"
                              ? formatLtvPct(row.collateralFactorPct)
                              : `${fixedDigits(row.sharePct, 2)}%`}
                          </span>
                        )}
                      </PhoneFigureColumnCell>
                      <td
                        className={cn(
                          DETAIL_CELL_CLASS,
                          DETAIL_FIGURE_CLASS,
                          DETAIL_HOVER_CLASS,
                          "px-2 text-right max-sm:hidden",
                        )}
                      >
                        {formatLtvPct(row.collateralFactorPct)}
                      </td>
                      <td
                        className={cn(
                          DETAIL_CELL_CLASS,
                          DETAIL_FIGURE_CLASS,
                          "text-right max-sm:hidden",
                          wallet.connected ? cn("px-2", DETAIL_HOVER_CLASS) : cn("pl-2 pr-4", DETAIL_HOVER_LAST_CLASS),
                        )}
                      >
                        {fixedDigits(row.sharePct, 2)}%
                      </td>
                      {wallet.connected ? (
                        <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_LAST_CLASS, "pl-2 pr-4 text-right max-sm:hidden")}>
                          <WalletBalanceCell usd={wallet.lpUsd(row.poolIds)} />
                        </td>
                      ) : null}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </DesktopTableSurface>
      )}
    </section>
  )
}

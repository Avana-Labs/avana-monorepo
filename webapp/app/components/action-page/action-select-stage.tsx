"use client"

import { useMemo, useState } from "react"
import { searchTokens } from "@/app/lib/token-search"
import { ChevronRight, Search } from "@/app/components/icons"
import { cn } from "@/lib/utils"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { ActionTokenIcon, ActionTokenPairIcon } from "@/app/components/action-page/action-token-icon"
import { ActionMainButton } from "@/app/components/action-page/action-main-button"
import { TRANSACT_ACCESS_HREF, useTransactAccess, useTransactAccessCta } from "@/app/lib/transact-access"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import type { ActionEmptyLink } from "@/app/components/action-page/action-configure-stage"

type ActionSelectItem = {
  id: string
  name: string
  symbol: string
  sublabel?: string
  trailingLabel: string
  trailingSublabel?: string
  /** The trailing figures are the market's own (a rate, its liquidity), not the wallet's: a guest sees them too. */
  marketFigures?: boolean
  pairSymbols?: [string, string]
}

/** One line under the name, never two: a long pool type is cut ("Aerodrome Basic Vola… · 0.30%"), its fee tier is not. */
function SublabelLine({ text }: { text: string }) {
  const cut = text.lastIndexOf(" · ")
  return (
    <div className="flex min-w-0 text-[13px] text-muted-foreground" title={text}>
      <span className="truncate">{cut < 0 ? text : text.slice(0, cut)}</span>
      {cut < 0 ? null : <span className="shrink-0 whitespace-pre">{text.slice(cut)}</span>}
    </div>
  )
}

export function ActionSelectStage({
  items,
  onSelect,
  searchPlaceholder = "Search tokens",
  emptyTitle = STATUS_LINES.noResults,
  emptyDescription = STATUS_LINES.tryAnotherSearch,
  emptyAction,
  loading = false,
}: {
  items: ActionSelectItem[]
  /** The wallet's list is still being read: an empty list then shows nothing, not "No deposits found" for a moment (B1t). */
  loading?: boolean
  onSelect: (id: string) => void
  sectionLabel?: string
  searchPlaceholder?: string
  emptyTitle?: string
  emptyDescription?: string
  /** The next step out of an empty list (e.g. get an LP to pledge), shown when nothing is searched. */
  emptyAction?: ActionEmptyLink
}) {
  const { t } = useTranslation()
  // A guest's empty list (no wallet, so no assets) was a dead end; offer the same CTA as the
  // configure stage and detail pages.
  const access = useTransactAccess()
  const accessCta = useTransactAccessCta()
  const accessLabel = accessCta.label
  const [query, setQuery] = useState("")
  const searching = query.trim() !== ""
  const filtered = useMemo(() => {
    // Best match first, as in the Swap picker: ETH before Tether USD for "eth". A sublabel match (a Spoke name) comes last.
    const needle = query.trim().toLowerCase()
    if (!needle) return items
    const ranked = searchTokens(items, needle, (item) => item)
    const bySublabel = items.filter((item) => !ranked.includes(item) && item.sublabel?.toLowerCase().includes(needle))
    return [...ranked, ...bySublabel]
  }, [items, query])
  // A search that matches nothing is not an empty wallet: its copy ("No assets in your wallet") misled when an amount
  // was typed into the search box (QA F-036).
  const noMatches = filtered.length === 0 && items.length > 0
  // One main button under the list (empty-states spec, states 1, 3 and 7): a guest or a wallet still onboarding gets
  // "Enter the testnet"; a ready wallet with nothing to pick gets the next step. No notice above the list, no link
  // under an empty one.
  const guest = access === "guest"
  const nextStep = accessLabel ? null : filtered.length === 0 && !searching ? emptyAction : null

  // A guest with an empty list (Repay, Withdraw, Remove: the list is the wallet's own positions) sees one clear state,
  // not "No debt yet · Borrow first" over a setup button (B1z9): a line and Connect wallet, no search.
  if (guest && items.length === 0 && !loading) {
    return (
      <div data-testid="action-select-stage">
        <div className="px-4 py-8 text-center" data-testid="action-select-connect">
          <div className="text-[14px] font-medium">{t("Connect your wallet")}</div>
          <div className="mt-1 text-[13px] text-muted-foreground">{t("See your positions here")}</div>
        </div>
        <ActionMainButton
          state={{ kind: "step", label: t("Connect wallet"), href: TRANSACT_ACCESS_HREF, onClick: accessCta.onClick }}
          className="mt-4"
        />
      </div>
    )
  }

  return (
    <div data-testid="action-select-stage">
      <label className="relative block">
        <span className="sr-only">{t(searchPlaceholder)}</span>
        <Search
          className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            // Enter picks the top match, as in the Swap picker.
            if (event.key !== "Enter" || !searching || !filtered[0]) return
            event.preventDefault()
            onSelect(filtered[0].id)
          }}
          placeholder={t(searchPlaceholder)}
          className="h-11 w-full rounded-full border border-[#e6e6e6] bg-[#fafafa] pl-11 pr-4 text-[14px] font-normal tracking-[-0.01em] text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-foreground/20 dark:border-border/60 dark:bg-surface-2 dark:focus:border-brand/30"
        />
      </label>

      <div className="mt-3 flex flex-col gap-0.5">
        {noMatches ? (
          <div className="px-4 py-8 text-center" data-testid="action-select-no-matches">
            <div className="text-[14px] font-medium">{t(STATUS_LINES.noResults)}</div>
          </div>
        ) : filtered.length === 0 && loading ? (
          // The empty line's own box, blank, so nothing moves when the list lands.
          <div className="px-4 py-8" aria-busy="true" data-testid="action-select-loading">
            <div className="h-[41px]" />
          </div>
        ) : filtered.length === 0 && nextStep ? null : filtered.length === 0 ? (
          // With a next step, the button says it: no "No LP pledged · Pledge first" over it (reasons on the button).
          <div className="px-4 py-8 text-center">
            <div className="text-[14px] font-medium">{t(emptyTitle)}</div>
            <div className="mt-1 text-[13px] text-muted-foreground">{t(emptyDescription)}</div>
          </div>
        ) : (
          filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              className={cn(
                "group flex w-full items-center justify-between gap-4 rounded-radius-md px-3 py-3 text-left transition-colors",
                "hover:bg-hover",
              )}
            >
              <div className="flex min-w-0 items-center gap-3">
                {item.pairSymbols ? (
                  <ActionTokenPairIcon
                    collateralSymbol={item.pairSymbols[0]}
                    borrowSymbol={item.pairSymbols[1]}
                    size="md"
                  />
                ) : (
                  <ActionTokenIcon symbol={item.symbol} />
                )}
                <div className="min-w-0">
                  <div className="truncate text-[15px] font-normal leading-6">{item.name}</div>
                  <SublabelLine text={item.sublabel ?? item.symbol} />
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2.5">
                {/* A guest has no wallet: the list shows market values only, never a "$0.00" balance. */}
                {guest && !item.marketFigures ? null : (
                  <div className="text-right">
                    <div className="text-[15px] font-normal leading-6 text-foreground">
                      {item.trailingLabel}
                    </div>
                    {item.trailingSublabel ? (
                      <div className="mt-0.5 text-[13px] text-muted-foreground">{item.trailingSublabel}</div>
                    ) : null}
                  </div>
                )}
                {/* Hover only, so phones drop it: its 26px go to the name and the line under it (M7). */}
                <ChevronRight
                  className="size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 max-sm:hidden"
                  aria-hidden
                />
              </div>
            </button>
          ))
        )}
      </div>
      {accessLabel ? (
        <ActionMainButton
          state={{ kind: "step", label: accessLabel, href: TRANSACT_ACCESS_HREF, onClick: accessCta.onClick }}
          className="mt-4"
        />
      ) : nextStep ? (
        <ActionMainButton
          state={{ kind: "step", label: nextStep.label, href: nextStep.href, external: nextStep.external }}
          className="mt-4"
        />
      ) : null}
    </div>
  )
}

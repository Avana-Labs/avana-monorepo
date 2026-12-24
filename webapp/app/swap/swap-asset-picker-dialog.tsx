"use client"

import { useRef, useState } from "react"
import { canFocusTypingOnOpen } from "@/app/lib/ui/typing-focus"
import { Wallet, X } from "@/app/components/icons"
import { SwapAssetIcon } from "@/app/swap/swap-asset-icon"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import type { SwapAsset, UserAssetBalance } from "@/app/lib/swap-system"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useOptionalDisplayPreferences } from "@/app/components/display-preferences"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { usePickerPrices } from "@/app/components/home/picker-price"
import { formatTokenAmount } from "@/app/lib/format"
import { quickPickAssets } from "@/app/lib/swap-system/quick-picks"
import { swapPickerAssets } from "@/app/lib/swap-system/catalog"
import { useSwapContracts } from "@/app/lib/swap-system/swap-contracts-sync"
import { useIsSandbox } from "@/app/lib/network-mode/client"

export function SwapAssetPickerDialog({
  open,
  onOpenChange,
  title,
  assets,
  balances,
  selectedAssetId,
  excludedAssetId,
  onSelect,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  assets: SwapAsset[]
  balances: UserAssetBalance[]
  selectedAssetId: string
  excludedAssetId: string
  onSelect: (assetId: string) => void
}) {
  const { t } = useTranslation()
  const { exact } = useCurrency()
  // Settings → Hide balances: held tokens still list first, their amounts read as dots.
  const showDollarAmounts = useOptionalDisplayPreferences()?.showDollarAmounts ?? true
  const hidden = (text: string) => (showDollarAmounts ? text : "••••")
  const canonicalPriceFor = useCanonicalPriceFor()
  const valueOf = (asset: SwapAsset) => {
    const amount = balances.find((item) => item.assetId === asset.id && item.sourceType === "wallet")?.amount ?? 0
    const usd = amount * (canonicalPriceFor(asset.symbol) ?? Number.NaN)
    return { amount, usd: Number.isFinite(usd) ? usd : 0 }
  }
  const [query, setQuery] = useState("")
  // The picker stays mounted while it slides out, so each opening starts on an empty search.
  const [shownOpen, setShownOpen] = useState(open)
  if (open !== shownOpen) {
    setShownOpen(open)
    if (open) setQuery("")
  }
  const search = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const needle = query.trim().toLowerCase()
  // A chain lists the tokens its swap contracts can route; the Sandbox swaps every one.
  const contracts = useSwapContracts()
  const routable = swapPickerAssets(assets, useIsSandbox() ? null : contracts?.tokens)
  // Uniswap's order: the tokens you hold first (largest USD value on top), then the rest; a search narrows both.
  const listed = routable.filter(
    (asset) =>
      asset.id !== excludedAssetId &&
      (!needle || asset.symbol.toLowerCase().includes(needle) || asset.name.toLowerCase().includes(needle)),
  )
  const owned = listed.filter((asset) => valueOf(asset).amount > 0).sort((a, b) => valueOf(b).usd - valueOf(a).usd)
  const others = listed.filter((asset) => valueOf(asset).amount <= 0)
  const quickPicks = quickPickAssets(routable, excludedAssetId, 5)

  const choose = (assetId: string) => {
    setQuery("")
    onSelect(assetId)
    onOpenChange(false)
  }

  const pickerPrice = usePickerPrices(open, listed.map((asset) => asset.symbol))

  const row = (asset: SwapAsset) => {
    const { amount } = valueOf(asset)
    // As Aave: the tokens you can sell show what you hold; every other row shows its graph, price and day.
    const showsHolding = title === "Sell" && amount > 0
    return (
      <button
        key={asset.id}
        type="button"
        role="option"
        aria-selected={asset.id === selectedAssetId}
        aria-label={`${asset.name} (${asset.symbol})`}
        onClick={() => choose(asset.id)}
        className="group flex w-full items-center gap-3 rounded-radius-lg px-3 py-2.5 text-left transition-colors hover:bg-hover aria-selected:bg-field-bottom"
      >
        <SwapAssetIcon asset={asset} className="size-10" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-normal leading-6 text-foreground">{asset.name}</span>
          <span className="block whitespace-nowrap text-[13px] leading-5 text-muted-foreground">{asset.symbol}</span>
        </span>
        {showsHolding ? (
          <span className="shrink-0 whitespace-nowrap text-right">
            <span className="block font-data text-[15px] font-normal leading-6 text-foreground">
              {hidden(exact(amount * (canonicalPriceFor(asset.symbol) ?? Number.NaN)))}
            </span>
            <span className="block font-data text-[13px] leading-5 text-muted-foreground">{hidden(formatTokenAmount(amount, asset.symbol, { display: true }))}</span>
          </span>
        ) : (
          pickerPrice(asset.symbol)
        )}
        {asset.id === selectedAssetId ? <span className="sr-only">{t("Selected")}</span> : null}
      </button>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* 420 px: name, graph and price in one row, as Aave's token list; the list fits its rows up to the cap. */}
      <DialogContent
        // With a mouse the search field takes the keyboard on open; on a phone the list stays in view until the field
        // is tapped (typing-focus.ts). Closing gives focus back to the token pill that opened the list.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          opener.current = document.activeElement as HTMLElement | null
          if (canFocusTypingOnOpen()) search.current?.focus()
          else (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true })
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          opener.current?.focus()
        }}
        className="flex max-h-[min(700px,calc(100dvh-64px))] w-[calc(100vw-24px)] max-w-[420px] flex-col gap-0 overflow-hidden rounded-radius-xl border-border bg-background p-0 shadow-[0_24px_80px_rgba(15,23,42,0.22)] sm:rounded-radius-xl">
        <div className="flex items-center justify-between px-4 pb-3 pt-4">
          <DialogTitle className="text-[17px] font-medium leading-6 text-foreground">{t("Select a token")}</DialogTitle>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label={t("Close")}
            className="-mr-1 grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
          >
            <X className="size-6" />
          </button>
        </div>
        <DialogDescription className="sr-only">{t(title)}</DialogDescription>
        <div className="px-4 pb-2">
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Search tokens")}
            aria-label={t("Search tokens")}
            className="h-10 w-full rounded-radius-lg border border-border bg-transparent px-3 text-[14px] outline-none placeholder:text-muted-foreground focus:border-foreground/40"
          />
        </div>

        <div role="listbox" aria-label={t("Tokens")} className="min-h-0 overflow-y-auto px-2 pb-2 pt-1">
          {quickPicks.length > 0 && !needle ? (
            // Josue (17 Dec, 21 Dec): five bare token icons, bigger, spread evenly across the width; no gray card.
            <div className="flex justify-evenly px-1 pb-3">
              {quickPicks.map((asset) => (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() => choose(asset.id)}
                  aria-label={t("Pick {symbol}").replace("{symbol}", asset.symbol)}
                  title={asset.symbol}
                  className="rounded-full transition-transform hover:scale-110"
                >
                  <SwapAssetIcon asset={asset} className="size-12" />
                </button>
              ))}
            </div>
          ) : null}
          {owned.length > 0 ? (
            <>
              <div className="flex items-center gap-2 px-3 pb-1 pt-1 text-[14px] text-muted-foreground">
                <Wallet aria-hidden className="size-4" />
                {t("Your tokens")}
              </div>
              {owned.map(row)}
            </>
          ) : null}
          {others.length > 0 ? (
            <>
              <div className="px-3 pb-1 pt-3 text-[14px] text-muted-foreground">{t("All tokens")}</div>
              {others.map(row)}
            </>
          ) : null}
          {owned.length === 0 && others.length === 0 ? (
            // A search that finds nothing says so, rather than leaving the list blank.
            <p className="px-3 py-8 text-center text-[14px] text-muted-foreground">{t("No tokens found.")}</p>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

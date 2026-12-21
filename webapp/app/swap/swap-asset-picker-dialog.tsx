"use client"

import { useMemo, useState } from "react"
import { Search, Wallet, X } from "@/app/components/icons"
import { SwapAssetIcon } from "@/app/swap/swap-asset-icon"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import type { SwapAsset, UserAssetBalance } from "@/app/lib/swap-system"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useOptionalDisplayPreferences } from "@/app/components/display-preferences"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { formatTokenAmount } from "@/app/lib/format"
import { quickPickAssets } from "@/app/lib/swap-system/quick-picks"
import { searchTokens } from "@/app/lib/token-search"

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
  const [query, setQuery] = useState("")
  const valueOf = (asset: SwapAsset) => {
    const amount = balances.find((item) => item.assetId === asset.id && item.sourceType === "wallet")?.amount ?? 0
    const usd = amount * (canonicalPriceFor(asset.symbol) ?? Number.NaN)
    return { amount, usd: Number.isFinite(usd) ? usd : 0 }
  }
  const filteredAssets = useMemo(() => {
    // Best match first (ETH before Tether USD for "eth").
    return searchTokens(
      assets.filter((asset) => asset.id !== excludedAssetId),
      query,
      (asset) => asset,
    )
  }, [assets, excludedAssetId, query])
  // Uniswap's picker: the tokens you hold first (largest USD value on top), then the rest.
  // While searching, the best match stays on top; otherwise the largest holding is.
  const searching = Boolean(query.trim())
  const owned = filteredAssets
    .filter((asset) => valueOf(asset).amount > 0)
    .sort((a, b) => (searching ? 0 : valueOf(b).usd - valueOf(a).usd))
  const others = filteredAssets.filter((asset) => valueOf(asset).amount <= 0)
  const quickPicks = quickPickAssets(assets, excludedAssetId, 5)

  const choose = (assetId: string) => {
    onSelect(assetId)
    onOpenChange(false)
    setQuery("")
  }

  const row = (asset: SwapAsset) => {
    const { amount } = valueOf(asset)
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
          <span className="block truncate text-[16px] font-medium leading-6 text-foreground">{asset.name}</span>
          <span className="block truncate text-[13px] leading-5 text-muted-foreground">{asset.symbol}</span>
        </span>
        {amount > 0 ? (
          <span className="text-right">
            <span className="block font-data text-[16px] font-medium leading-6 text-foreground">
              {hidden(exact(amount * (canonicalPriceFor(asset.symbol) ?? Number.NaN)))}
            </span>
            <span className="block font-data text-[13px] leading-5 text-muted-foreground">{hidden(formatTokenAmount(amount, asset.symbol))}</span>
          </span>
        ) : null}
        {asset.id === selectedAssetId ? <span className="sr-only">{t("Selected")}</span> : null}
      </button>
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        onOpenChange(nextOpen)
        if (!nextOpen) setQuery("")
      }}
    >
      <DialogContent className="max-h-[min(700px,calc(100dvh-64px))] w-[calc(100vw-24px)] max-w-[420px] gap-0 overflow-hidden rounded-radius-xl border-border bg-background p-0 shadow-[0_24px_80px_rgba(15,23,42,0.22)] sm:rounded-radius-xl">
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

        <div className="px-4">
          <div className="flex h-12 items-center gap-2.5 rounded-radius-lg bg-field-bottom px-3.5">
            <Search className="size-5 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                // Enter picks the top match, as Uniswap's search does.
                if (event.key !== "Enter" || !query.trim()) return
                const top = filteredAssets[0]
                if (!top) return
                event.preventDefault()
                choose(top.id)
              }}
              placeholder={t("Search tokens")}
              aria-label={t("Search tokens")}
              className="h-8 min-w-0 flex-1 bg-transparent text-[16px] font-normal text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
        </div>

        <div role="listbox" aria-label={t("Tokens")} className="h-[min(500px,calc(100dvh-220px))] overflow-y-auto px-2 pb-2 pt-3">
          {!query && quickPicks.length > 0 ? (
            // Josue (17 Dec): five bare token icons, bigger, no symbol text and no gray card behind them.
            <div className="flex flex-wrap gap-3 px-3 pb-3">
              {quickPicks.map((asset) => (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() => choose(asset.id)}
                  aria-label={t("Pick {symbol}").replace("{symbol}", asset.symbol)}
                  title={asset.symbol}
                  className="rounded-full transition-transform hover:scale-110"
                >
                  <SwapAssetIcon asset={asset} className="size-10" />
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
          {filteredAssets.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-muted-foreground">{t("No tokens found.")}</div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

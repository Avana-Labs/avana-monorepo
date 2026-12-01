"use client"

import { useMemo, useState } from "react"
import { Check } from "@/app/components/icons"
import { TokenIcon } from "@/app/components/token-icon"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { formatTokenDisplaySymbol } from "@/app/lib/token-icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { LOOP_DEFAULT_SLIPPAGE_BPS } from "@/app/lib/loop-system/quote"
import type { LoopMarket } from "@/app/lib/loop-system/types"
import { cn } from "@/lib/utils"

const pct = (fraction: number) => `${(fraction * 100).toFixed(2)}%`
const ROW_CLASS = "flex items-center justify-between gap-3 text-[14px]"

/**
 * The Debt asset row and its picker: the pool's two tokens only (the contract borrows one of them), each with its
 * borrow APY, an asset the account already owes marked.
 */
export function LoopDebtAssetSelector({
  markets,
  selectedId,
  existingReserveIds,
  onSelect,
}: {
  markets: readonly LoopMarket[]
  selectedId: string | undefined
  existingReserveIds: readonly string[]
  onSelect: (marketId: string) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const selected = markets.find((market) => market.id === selectedId) ?? markets[0]
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return markets.filter((market) => !needle || market.debt.symbol.toLowerCase().includes(needle))
  }, [markets, query])
  if (!selected) return null

  return (
    <>
      <div className={ROW_CLASS}>
        <span className="text-muted-foreground">{t("Debt asset")}</span>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1.5 text-foreground transition-colors hover:bg-hover"
          data-testid="loop-debt-asset"
        >
          <TokenIcon symbol={selected.debt.symbol} size="sm" />
          <span>{formatTokenDisplaySymbol(selected.debt.symbol)}</span>
          <span className="font-data text-muted-foreground">{pct(selected.debt.borrowApy)}</span>
        </button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex w-full max-w-[440px] flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="border-b border-border px-5 pb-3 pt-4 text-left">
            <DialogTitle className="text-[14px] font-normal leading-5">{t("Select debt asset")}</DialogTitle>
          </DialogHeader>
          <div className="border-b border-border px-5 py-3">
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("Search assets")}
              aria-label={t("Search assets")}
              className="w-full bg-transparent text-[14px] outline-none placeholder:text-muted-foreground"
            />
          </div>
          <ul className="max-h-[360px] overflow-y-auto py-1">
            <li className="flex justify-between px-5 py-2 text-[12px] text-muted-foreground">
              <span>{t("Asset")}</span>
              <span>{t("Borrow APY")}</span>
            </li>
            {visible.map((market) => {
              const active = market.id === selected.id
              const existing = existingReserveIds.includes(market.debt.reserveId)
              return (
                <li key={market.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(market.id)
                      setOpen(false)
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-3 px-5 py-3 text-left transition-colors hover:bg-hover",
                      active && "bg-surface-inset",
                    )}
                  >
                    <span className="flex items-center gap-3">
                      <TokenIcon symbol={market.debt.symbol} size="md" />
                      <span className="text-[14px] text-foreground">
                        {formatTokenDisplaySymbol(market.debt.symbol)}
                      </span>
                      {existing ? (
                        <span className="rounded-full bg-surface-inset px-2 py-0.5 text-[11px] text-muted-foreground">
                          {t("Existing debt")}
                        </span>
                      ) : null}
                    </span>
                    <span className="flex items-center gap-2 font-data text-[14px] text-foreground">
                      {pct(market.debt.borrowApy)}
                      {active ? <Check className="size-4" aria-hidden="true" /> : null}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  )
}

const SLIPPAGE_PRESETS = [10, 50, 100] as const
/** An existing key whose form is "Auto" in several locales by design; looked up as is. */
const AUTO_LABEL = "Auto"

/** Max slippage: Auto (the default) or a value; it bounds the swap output, the liquidity and the health factor. */
export function LoopSlippageControl({
  valueBps,
  onChange,
}: {
  valueBps: number | null
  onChange: (bps: number | null) => void
}) {
  const { t } = useTranslation()
  const [custom, setCustom] = useState("")
  const chip = (active: boolean) =>
    cn(
      "shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[12px] transition-colors",
      active ? "border-foreground text-foreground" : "border-border text-muted-foreground hover:text-foreground",
    )
  return (
    // The chips wrap under the label in a narrow sidebar; each chip stays on one line.
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-[14px]">
      <span className="whitespace-nowrap text-muted-foreground">{t("Max slippage")}</span>
      <span className="flex flex-wrap items-center justify-end gap-1.5">
        <button type="button" className={chip(valueBps == null)} onClick={() => onChange(null)}>
          {t(AUTO_LABEL)} · {(LOOP_DEFAULT_SLIPPAGE_BPS / 100).toFixed(1)}%
        </button>
        {SLIPPAGE_PRESETS.map((bps) => (
          <button key={bps} type="button" className={chip(valueBps === bps)} onClick={() => onChange(bps)}>
            {(bps / 100).toFixed(1)}%
          </button>
        ))}
        <input
          inputMode="decimal"
          value={custom}
          placeholder="%"
          aria-label={t("Custom slippage")}
          onChange={(event) => {
            setCustom(event.target.value)
            const value = Number.parseFloat(event.target.value)
            if (Number.isFinite(value) && value > 0 && value <= 5) onChange(Math.round(value * 100))
          }}
          className="w-14 shrink-0 rounded-full border border-border bg-transparent px-2 py-1 text-right text-[12px] outline-none"
        />
      </span>
    </div>
  )
}

/** A large price difference must be acknowledged before the loop can be reviewed or signed. */
export function LoopPriceDifferenceNotice({
  differencePct,
  checked,
  onCheckedChange,
}: {
  differencePct: number
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  const { t } = useTranslation()
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-radius-xl border border-danger/30 bg-danger/10 p-3 text-[13px] leading-relaxed text-foreground">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onCheckedChange(event.target.checked)}
        className="mt-0.5"
        data-testid="loop-price-difference-ack"
      />
      <span>
        {t("The swap is {pct}% below the pool's mid price. I understand the large price impact.").replace(
          "{pct}",
          differencePct.toFixed(2),
        )}
      </span>
    </label>
  )
}

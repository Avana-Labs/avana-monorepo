"use client"

import { useMemo, useState } from "react"
import { Check, Search, Wallet, X } from "@/app/components/icons"
import type { HomeBorrowToken } from "@/app/lib/home-view-model"
import { TokenBubble } from "@/app/components/home-workspace-primitives"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { useTranslation } from "@/app/lib/i18n/use-translation"

// The same box as the swap token picker (swap-asset-picker-dialog.tsx).
const PICKER_CONTENT_CLASS =
  "flex max-h-[min(700px,calc(100dvh-64px))] w-[calc(100vw-24px)] max-w-[420px] flex-col gap-0 overflow-hidden rounded-radius-xl border-border bg-background p-0 shadow-[0_24px_80px_rgba(15,23,42,0.22)] sm:rounded-radius-xl"

export function TokenPickerDialog({
  open,
  onOpenChange,
  selectedTokenId,
  onSelect,
  tokens = [],
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  selectedTokenId: string | null
  onSelect: (tokenId: string) => void
  tokens?: HomeBorrowToken[]
}) {
  const { t } = useTranslation()
  const emptyLabel = t(STATUS_LINES.nothingToBorrow)
  const [query, setQuery] = useState("")
  // The Swap picker's search: by symbol or name, and Enter picks the top match.
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return tokens
    return tokens.filter((token) => token.symbol.toLowerCase().includes(needle) || token.name.toLowerCase().includes(needle))
  }, [query, tokens])
  const setOpen = (next: boolean) => {
    onOpenChange(next)
    if (!next) setQuery("")
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className={PICKER_CONTENT_CLASS}>
        <div className="flex items-center justify-between px-4 pb-2 pt-4">
          <DialogTitle className="text-[17px] font-medium leading-6 text-foreground">{t("Select a token")}</DialogTitle>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={t("Close")}
            className="-mr-1 grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
          >
            <X className="size-6" />
          </button>
        </div>

        <div className="px-4 pb-1">
          <div className="flex h-12 items-center gap-2.5 rounded-radius-lg bg-field-bottom px-3.5">
            <Search className="size-5 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !query.trim() || !shown[0]) return
                event.preventDefault()
                setQuery("")
                onSelect(shown[0].id)
              }}
              placeholder={t("Search tokens")}
              aria-label={t("Search tokens")}
              className="h-8 min-w-0 flex-1 bg-transparent text-[16px] font-normal text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
        </div>

        <div className="h-[min(500px,calc(100dvh-220px))] overflow-y-auto px-2 pb-2 pt-3">
          {shown.length > 0 && shown.some((token) => token.balanceLabel) ? (
            <div className="flex items-center gap-2 px-3 pb-1 pt-1 text-[14px] text-muted-foreground">
              <Wallet aria-hidden className="size-4" />
              {t("Your tokens")}
            </div>
          ) : null}
          {shown.map((token) => {
            const isSelected = token.id === selectedTokenId

            return (
              <button
                key={token.id}
                type="button"
                onClick={() => onSelect(token.id)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-radius-lg px-3 py-2.5 text-left transition-colors hover:bg-hover",
                  isSelected && "bg-field-bottom",
                )}
              >
                <TokenBubble visual={token.visual} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[16px] font-medium leading-6 text-foreground">{token.name}</span>
                  <span className="text-[13px] leading-5 text-muted-foreground">{token.symbol}</span>
                </div>
                {token.balanceLabel ? (
                  <span className="text-right">
                    {token.balanceUsdLabel ? (
                      <span className="block font-data text-[16px] font-medium leading-6 text-foreground">{token.balanceUsdLabel}</span>
                    ) : null}
                    <span className="block font-data text-[13px] leading-5 text-muted-foreground">{token.balanceLabel}</span>
                  </span>
                ) : isSelected ? (
                  <Check className="h-3.5 w-3.5 text-foreground" />
                ) : null}
              </button>
            )
          })}

          {tokens.length > 0 && shown.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-muted-foreground">{t("No tokens found.")}</div>
          ) : null}
          {tokens.length === 0 ? (
            <div className="mx-4 my-3 rounded-radius-sm border border-dashed border-border px-4 py-6 text-center text-[12px] text-muted-foreground">
              {emptyLabel}
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

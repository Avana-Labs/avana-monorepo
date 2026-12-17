"use client"

import { Check, X } from "@/app/components/icons"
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={PICKER_CONTENT_CLASS}>
        <div className="flex items-center justify-between px-4 pb-2 pt-4">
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

        <div className="flex-1 overflow-y-auto px-2 pb-2 pt-1">
          {tokens.map((token) => {
            const isSelected = token.id === selectedTokenId

            return (
              <button
                key={token.id}
                type="button"
                onClick={() => onSelect(token.id)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-radius-lg px-3 py-2.5 text-left transition-colors hover:bg-hover",
                  isSelected && "bg-surface-inset",
                )}
              >
                <TokenBubble visual={token.visual} />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[16px] font-medium leading-6 text-foreground">{token.name}</span>
                  <span className="text-[13px] leading-5 text-muted-foreground">{token.symbol}</span>
                </div>
                {isSelected ? <Check className="h-3.5 w-3.5 text-foreground" /> : null}
              </button>
            )
          })}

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

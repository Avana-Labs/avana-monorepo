"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { TokenIcon } from "@/app/components/token-icon"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/** The width of the Trade picker (Select a token, Choose collateral), so every small pop-up is one size (S7-66). */
const POPUP_WIDTH = "w-[calc(100vw-24px)] max-w-[380px]"

const rewardsPrimaryButtonClass =
  "bg-brand font-normal text-white shadow-none hover:bg-brand/90 disabled:bg-muted/60 disabled:text-muted-foreground"

/** The risk primer of the "Read the LP risk primer" quest; finishing it records the quest. */
export function RewardsEducationDialog({
  open,
  onOpenChange,
  onComplete,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onComplete: () => Promise<void>
}) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(false)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={POPUP_WIDTH}>
        <DialogHeader>
          <DialogTitle>{t("Risk primer")}</DialogTitle>
          <DialogDescription>{t("60-second briefing before you pledge an LP position.")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm text-muted-foreground">
          <p>{t("LP collateral can lose value if the pool diverges, fees drop, or leverage gets too tight.")}</p>
          <p>{t("If the health factor falls below 1, the position can be liquidated.")}</p>
          <p>{t("Keep some headroom: check the health factor before and after every borrow or withdrawal.")}</p>
        </div>
        <DialogFooter>
          <Button
            className={rewardsPrimaryButtonClass}
            disabled={loading}
            onClick={() => {
              setLoading(true)
              void onComplete().finally(() => {
                setLoading(false)
                onOpenChange(false)
              })
            }}
          >
            {t("I read it")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Picks one of the given markets to pin to the wallet's watchlist; the pin completes the quest of its kind. */
export function RewardsPinMarketDialog({
  open,
  onOpenChange,
  markets,
  onPin,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** `symbols` draw the row's token icons (a pool's two); `detail` tells same-pair pools apart (venue, fee tier). */
  markets: ReadonlyArray<{ id: string; label: string; symbols?: readonly string[]; detail?: string }>
  onPin: (marketId: string) => Promise<void>
}) {
  const { t } = useTranslation()
  const [loadingId, setLoadingId] = useState<string | null>(null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={POPUP_WIDTH}>
        <DialogHeader>
          <DialogTitle>{t("Pin a market")}</DialogTitle>
          <DialogDescription>{t("Choose one market to add to your watchlist.")}</DialogDescription>
        </DialogHeader>
        {markets.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("No markets to pin yet.")}</p>
        ) : (
          <div className="grid max-h-80 gap-1 overflow-y-auto max-md:max-h-none">
            {markets.map((market) => (
              // The pool picker's row: the pair's icons, its name, then what tells it from its namesakes.
              <button
                key={market.id}
                type="button"
                data-testid="pin-market-row"
                disabled={loadingId != null}
                onClick={() => {
                  setLoadingId(market.id)
                  void onPin(market.id).finally(() => {
                    setLoadingId(null)
                    onOpenChange(false)
                  })
                }}
                className="flex w-full items-center gap-3 rounded-radius-lg px-3 py-2.5 text-left transition-colors hover:bg-hover disabled:opacity-50"
              >
                {market.symbols?.length ? (
                  <span className="flex shrink-0 -space-x-2" aria-hidden>
                    {market.symbols.slice(0, 2).map((symbol) => (
                      <TokenIcon key={symbol} symbol={symbol} size="md" className="rounded-full" />
                    ))}
                  </span>
                ) : null}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="break-words text-[15px] font-medium leading-5 text-foreground">{market.label}</span>
                  {market.detail ? (
                    <span className="break-words text-[13px] leading-5 text-muted-foreground">{market.detail}</span>
                  ) : null}
                </span>
              </button>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** The wallet's invite link with a Copy button, and how many friends joined and opened a position. */
export function RewardsReferralDialog({
  open,
  onOpenChange,
  link,
  invited,
  active,
  onCopy,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The link to share; null while it is being fetched or when the wallet is not signed in. */
  link: string | null
  invited: number
  active: number
  onCopy: () => Promise<void>
}) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setCopied(false)
        onOpenChange(next)
      }}
    >
      <DialogContent className={POPUP_WIDTH}>
        <DialogHeader>
          <DialogTitle>{t("Invite friends")}</DialogTitle>
          <DialogDescription>
            {t("Share your link. You earn AVA when a friend connects and when three friends open a position.")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <p className="break-all rounded-radius-sm border border-border/60 bg-muted/40 px-3 py-2 font-data text-sm text-foreground">
            {link ?? t("Getting your link…")}
          </p>
          <p className="text-sm text-muted-foreground">
            {t("{invited} invited · {active} active")
              .replace("{invited}", String(invited))
              .replace("{active}", String(active))}
          </p>
        </div>
        <DialogFooter>
          <Button
            className={rewardsPrimaryButtonClass}
            disabled={!link}
            onClick={() => {
              if (!link) return
              void (async () => {
                try {
                  await navigator.clipboard.writeText(link)
                  setCopied(true)
                  await onCopy()
                } catch {
                  // Clipboard access can be refused; the link stays on screen to copy by hand.
                }
              })()
            }}
          >
            {copied ? t("Copied") : t("Copy link")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

"use client"

import { createContext, useContext, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { ActionPageClient } from "@/app/components/action-page/action-page-client"
import { SwapPageClient } from "@/app/swap/swap-page-client"
import type { ActionKind, ActionProduct } from "@/app/lib/action-system/contracts"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Close as DialogClose } from "@radix-ui/react-dialog"
import { X } from "lucide-react"
import { SEARCH_MODAL_CLASS } from "@/app/components/search-modal-class"
import { cn } from "@/lib/utils"
import { parseUmbrellaAsset, umbrellaProposalHref, umbrellaProposalTarget } from "@/app/lib/umbrella/tab-param"
import { UmbrellaStakeCard, umbrellaCardAvailable } from "@/app/umbrella/umbrella-stake-card"
import { ASK_AI_PENDING_PROPOSAL, ASK_AI_VOICE_CANCEL_EVENT, ASK_AI_VOICE_CONFIRM_EVENT } from "./ask-ai-voice"

/** What Ask AI's propose_action / propose_swap tools return: intent only, never calldata. */
export type AskAIProposal =
  | {
      proposed: true
      type: "action"
      product: "lend" | "borrow" | "loop" | "umbrella"
      kind: string
      assetId?: string
      marketId?: string
      amount?: string
      leverage?: string
    }
  | { proposed: true; type: "swap"; from: string; to: string; amount?: string }

export function asProposal(payload: unknown): AskAIProposal | null {
  const p = payload as Partial<AskAIProposal> | null
  if (!p || p.proposed !== true) return null
  if (p.type === "swap" && typeof p.from === "string" && typeof p.to === "string") return p as AskAIProposal
  if (p.type === "action" && typeof p.product === "string" && typeof p.kind === "string") return p as AskAIProposal
  return null
}

/**
 * Set by the Ask AI page from lg up: a proposal opens in the right panel, sliding over its settings, instead of a
 * dialog. Phones (no provider, or under lg) keep the dialog, shown as a sheet.
 */
export const AskAIProposalPanelContext = createContext<((proposal: AskAIProposal) => void) | null>(null)

/** Closes the panel's action preview (a spoken or typed "no" or "cancel"). */
export const AskAIProposalPanelCloseContext = createContext<(() => void) | null>(null)

function panelShown() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1024px)").matches
}

/** The prefilled action card (or Swap form) for a proposal: in the dialog and in the panel. */
export function AskAIProposalPreview({ proposal }: { proposal: AskAIProposal }) {
  if (proposal.type === "action" && proposal.product === "umbrella") {
    const { tab, asset } = umbrellaProposalTarget(proposal)
    return <UmbrellaStakeCard tab={tab} asset={parseUmbrellaAsset(asset)} amount={proposal.amount} />
  }
  return proposal.type === "swap" ? (
    <SwapPageClient embedded initialFrom={proposal.from} initialTo={proposal.to} initialAmount={proposal.amount} returnHref="/ask" />
  ) : (
    <ActionPageClient
      product={proposal.product as ActionProduct}
      kind={proposal.kind as ActionKind}
      closeHref="/ask"
      initialAssetId={proposal.assetId}
      initialMarketId={proposal.marketId}
      initialAmount={proposal.amount}
      initialLeverage={proposal.leverage}
    />
  )
}

const KIND_TITLES: Record<string, string> = {
  supply: "Supply", deposit: "Supply", borrow: "Borrow", repay: "Repay", withdraw: "Withdraw",
}

/** The sheet header: the action's name, e.g. "Stake", "Swap", "Borrow". */
export function proposalTitle(proposal: AskAIProposal, t: (key: string) => string) {
  if (proposal.type === "swap") return t("Swap")
  if (proposal.product === "umbrella") return t("Stake")
  return t(KIND_TITLES[proposal.kind] ?? proposal.kind.charAt(0).toUpperCase() + proposal.kind.slice(1))
}

/** Opens the action's own wallet prompt: the card's main button, once the card has rendered. */
function pressPrimary(root: HTMLElement | null, tries = 20) {
  const button = root?.querySelector<HTMLButtonElement>('[data-testid="action-footer-primary"]')
  if (button && !button.disabled) button.click()
  else if (tries > 0) setTimeout(() => pressPrimary(document.querySelector("[data-ask-ai-proposal-dialog]"), tries - 1), 250)
}

/**
 * An Ask AI proposal shown with the app's own action card (or Swap form) prefilled, in a dialog. The user reviews it
 * there and confirms in their wallet: one prompt through the card's own batch flow, simulated in Sandbox. The latest
 * proposal also answers a spoken "yes" or "confirm".
 */
export function AskAIActionProposal({ proposal }: { proposal: AskAIProposal }) {
  const { t } = useTranslation()
  const [dialogOpen, setDialogOpen] = useState(false)
  const openInPanel = useContext(AskAIProposalPanelContext)
  const setOpen = (value: boolean) => {
    if (value && openInPanel && panelShown()) openInPanel(proposal)
    else setDialogOpen(value)
  }
  const anchorRef = useRef<HTMLSpanElement>(null)
  // Umbrella runs as a card where it is configured (always in Sandbox); elsewhere it stays a link to /umbrella.
  const linkOnly = proposal.type === "action" && proposal.product === "umbrella" && !umbrellaCardAvailable()

  // A card answers one yes or no: once run or dropped, a later "yes" belongs to the next proposal.
  const [answered, setAnswered] = useState(false)
  const closePanel = useContext(AskAIProposalPanelCloseContext)
  useEffect(() => {
    if (answered || linkOnly) return
    const w = window as unknown as Record<string, unknown>
    const isNewest = () => {
      const cards = document.querySelectorAll("[data-ask-ai-proposal-anchor]")
      return cards[cards.length - 1] === anchorRef.current
    }
    if (isNewest()) w[ASK_AI_PENDING_PROPOSAL] = true
    const onConfirm = () => {
      if (!isNewest()) return
      setAnswered(true)
      delete w[ASK_AI_PENDING_PROPOSAL]
      setOpen(true)
      setTimeout(() => pressPrimary(document.querySelector("[data-ask-ai-proposal-dialog]")), 300)
    }
    const onCancel = () => {
      if (!isNewest()) return
      setAnswered(true)
      delete w[ASK_AI_PENDING_PROPOSAL]
      setDialogOpen(false)
      closePanel?.()
    }
    window.addEventListener(ASK_AI_VOICE_CONFIRM_EVENT, onConfirm)
    window.addEventListener(ASK_AI_VOICE_CANCEL_EVENT, onCancel)
    return () => {
      window.removeEventListener(ASK_AI_VOICE_CONFIRM_EVENT, onConfirm)
      window.removeEventListener(ASK_AI_VOICE_CANCEL_EVENT, onCancel)
      if (isNewest() || !document.contains(anchorRef.current)) delete w[ASK_AI_PENDING_PROPOSAL]
    }
  }, [answered, proposal])

  const buttonClass =
    "inline-flex h-10 items-center justify-center rounded-full bg-brand px-5 text-[14px] font-medium text-white transition hover:opacity-90"

  if (linkOnly && proposal.type === "action") {
    return (
      <Link href={umbrellaProposalHref(proposal)} className={buttonClass} data-testid="ask-ai-proposal">
        {t("Open Umbrella")}
      </Link>
    )
  }

  const label = proposal.type === "swap" ? t("Review swap") : t("Review action")
  const title = proposalTitle(proposal, t)
  return (
    <>
      <span ref={anchorRef} data-ask-ai-proposal-anchor="" hidden />
      <button type="button" className={buttonClass} onClick={() => setOpen(true)} data-testid="ask-ai-proposal">
        {label}
      </button>
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent
          // The header Search modal's surface from md; below md a floating bottom sheet: inset from the edges,
          // rounded on every corner, above the safe area. A header names the action; the card scrolls under it.
          // Compact: the page shell drops its full-height and top padding, and its own Close (the header has one).
          className={cn(
            SEARCH_MODAL_CLASS,
            "flex flex-col",
            "max-md:inset-x-2 max-md:bottom-[calc(env(safe-area-inset-bottom)+8px)] max-md:w-auto max-md:max-h-[calc(100dvh-env(safe-area-inset-bottom)-24px)] max-md:rounded-radius-xl max-md:border",
            "[&_[data-testid=action-page-close-row]]:hidden [&_[data-testid=action-page-shell]]:!min-h-0 [&_[data-testid=action-page-shell]]:!pt-0 [&_[data-testid=action-page-shell]]:bg-transparent",
          )}
          aria-describedby={undefined} data-ask-ai-proposal-dialog="">
          <div className="flex shrink-0 items-center justify-between gap-3 px-4 pb-2 pt-7 sm:pt-4" data-testid="ask-ai-proposal-header">
            <DialogTitle className="text-[15px] font-medium">{title}</DialogTitle>
            <DialogClose
              className="inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground"
              aria-label={t("Close")}>
              <X className="size-4" />
            </DialogClose>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 pb-4 sm:px-4">
            <AskAIProposalPreview proposal={proposal} />
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

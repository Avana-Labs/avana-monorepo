"use client"

import { Check } from "lucide-react"
import { useMediaQuery } from "@/app/lib/use-media-query"
import { createContext, useContext, useEffect, useRef, useState } from "react"
import Link from "next/link"
import type { ActionKind, ActionProduct } from "@/app/lib/action-system/contracts"
import { AvanaIdentityContext } from "@/app/lib/avana-session/avana-sessions-context"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { Dialog } from "@/components/ui/dialog"
import { SheetContent } from "@/components/ui/sheet"
import { ActionInSheetContext } from "@/app/components/action-page/action-page-shell"
import { primaryCtaClass } from "@/app/components/action-page/action-cta"
import { useTransactAccessCta } from "@/app/lib/transact-access"
import { parseUmbrellaAsset, umbrellaProposalHref, umbrellaProposalTarget } from "@/app/lib/umbrella/tab-param"
import { umbrellaCardAvailable } from "@/app/umbrella/umbrella-card-available"
import { api } from "@/convex/_generated/api"
import { askAIBackendClient } from "../ask-ai-convex-boundary"
import {
  ASK_AI_PENDING_PROPOSAL,
  ASK_AI_PROPOSAL_PENDING_EVENT,
  ASK_AI_VOICE_CANCEL_EVENT,
  ASK_AI_VOICE_CONFIRM_EVENT,
} from "./ask-ai-voice"
import { LazyActionPageClient, LazySwapPageClient, LazyUmbrellaStakeCard, preloadAskAIActionForms } from "./ask-ai-lazy"
import { cn } from "@/lib/utils"

/**
 * What became of a card, saved with its answer (askAI.recordProposalOutcome): every device shows the same. "pending"
 * is a card waiting again: its yes could not run it, or it was opened again after a no. "replaced" is a card shown
 * again further down the chat: this copy is gone, so one action never has two live buttons.
 */
export type AskAIProposalOutcome = { status: "running" | "done" | "cancelled" | "pending" | "replaced"; at?: number; label?: string; fee?: string }

/** A saved answer's card: where its outcome is kept (the answer and the card's place in it) and that outcome. */
export type AskAISavedCard = { messageId: string; index: number; outcome?: AskAIProposalOutcome }

/** What Ask AI's propose_action / propose_swap tools return: intent only, never calldata. */
export type AskAIProposal = (
  | {
      proposed: true
      type: "action"
      product: "lend" | "borrow" | "loop" | "umbrella"
      kind: string
      assetId?: string
      marketId?: string
      amount?: string
      leverage?: string
      /** The LP a Pledge card opens on ("USDC / USDT"), for its button. */
      label?: string
    }
  | { proposed: true; type: "swap"; from: string; to: string; amount?: string }
) & { saved?: AskAISavedCard }

/**
 * Saves what became of a saved answer's card. A "running" claim the server refuses (`ok: false`) means the card already
 * ran (here or on another device) or is running: it is not run again. Null when nothing was saved (a card still
 * streaming, no backend, or a backend without this call): the card then works as before.
 */
export async function saveProposalOutcome(
  saved: AskAISavedCard | undefined,
  status: Exclude<AskAIProposalOutcome["status"], "replaced">,
  label?: string,
  fee?: string,
): Promise<{ ok: boolean; outcome?: AskAIProposalOutcome } | null> {
  if (!saved) return null
  const client = askAIBackendClient()
  if (!client) return null
  try {
    return await client.mutation(api.askAI.recordProposalOutcome, {
      messageId: saved.messageId,
      index: saved.index,
      status,
      ...(label ? { label } : {}),
      ...(fee ? { fee } : {}),
    })
  } catch {
    return null
  }
}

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

/**
 * The prefilled action card (or Swap form) for a proposal: in the dialog and in the panel. Each card reads the
 * wallet's sessions, which a chain visitor without a wallet session does not have mounted: there it asks for a wallet
 * instead of taking the page down (an earlier conversation reopened with a Borrow card, 22 Dec live Sepolia check).
 */
export function AskAIProposalPreview({ proposal }: { proposal: AskAIProposal }) {
  const { t } = useTranslation()
  if (useContext(AvanaIdentityContext) === null) {
    return (
      <div className="flex flex-col items-start gap-3 px-2 py-2" data-testid="ask-ai-proposal-connect">
        <p className="mb-0 text-[13px] leading-5 text-muted-foreground">{t("Connect a wallet first.")}</p>
        <ConnectWalletButton />
      </div>
    )
  }
  if (proposal.type === "action" && proposal.product === "umbrella") {
    const { tab, asset } = umbrellaProposalTarget(proposal)
    return <LazyUmbrellaStakeCard tab={tab} asset={parseUmbrellaAsset(asset)} amount={proposal.amount} />
  }
  return proposal.type === "swap" ? (
    <LazySwapPageClient embedded initialFrom={proposal.from} initialTo={proposal.to} initialAmount={proposal.amount} returnHref="/ask" />
  ) : (
    <LazyActionPageClient
      embedded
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

/**
 * The app's own connect step under "Connect a wallet first.", as the Activity page shows it: the reply had no way to
 * connect (23 Dec review).
 */
function ConnectWalletButton() {
  const { t } = useTranslation()
  const cta = useTransactAccessCta()
  return (
    <Link href={cta.href} onClick={cta.onClick} className={primaryCtaClass({ size: "compact", className: "px-5" })}>
      {t(cta.label ?? "Get Started")}
    </Link>
  )
}

const KIND_TITLES: Record<string, string> = {
  // Borrow's "supply" pledges an LP: the card, the pages and the wallet all say Pledge.
  supply: "Pledge", deposit: "Deposit", borrow: "Borrow", repay: "Repay", withdraw: "Withdraw", claim: "Collect",
}

/** The sheet header: the action's name, e.g. "Stake", "Swap", "Borrow". */
export function proposalTitle(proposal: AskAIProposal, t: (key: string) => string) {
  if (proposal.type === "swap") return t("Swap")
  if (proposal.product === "umbrella") return t("Stake")
  return t(KIND_TITLES[proposal.kind] ?? proposal.kind.charAt(0).toUpperCase() + proposal.kind.slice(1))
}

/** The proposal button's words: the action, then the amount and token when the proposal names them. */
export function proposalButtonLabel(proposal: AskAIProposal, title: string) {
  if (proposal.type === "swap") return [title, proposal.amount, proposal.from.toUpperCase()].filter(Boolean).join(" ")
  if (proposal.product === "borrow" && proposal.kind === "supply" && proposal.label) return `${title} ${proposal.label}`
  // A Loop's amount is the dollar value it puts in (the card's Collateral field): "Loop $500".
  if (proposal.product === "loop" && proposal.amount && Number.isFinite(Number(proposal.amount)))
    return `${title} $${Number(proposal.amount).toLocaleString("en-US")}`
  const symbol = proposal.assetId ? (proposal.assetId.split(/[-:]/).pop() ?? "").toUpperCase() : ""
  return [title, proposal.amount, symbol].filter(Boolean).join(" ")
}

const SENT = '[data-testid="action-processing-stage"], [data-testid="action-success-stage"]'

/**
 * A spoken or typed "yes" runs the card to its ONE wallet prompt: it presses the form's main button (form → review)
 * and then the review's (review → wallet), each once, as soon as it is ready. Only this card's own buttons, and only a
 * real action button (`ready`, or `warning` for an action with a stated risk): never a link, a "Get gas" step or a
 * receipt's "View in portfolio". Stops once the action is sent, or after `tries` looks (~20 s) with nothing to press.
 *
 * A yes answers the card as it stood. A card that cannot run ("Insufficient EURC", "Enter amount") gives the yes up after
 * BLOCKED_LOOKS, and the user touching the card gives it up at once: it stayed armed for 20 s, and typing a smaller
 * amount ran the action with no button pressed. `onGivenUp` gets the blocked button's words, or null for the rest.
 * Returns a function that stops it.
 */
const BLOCKED_LOOKS = 12

export function confirmThroughCard(
  scope: () => Element | null,
  {
    tries = 80,
    everyMs = 250,
    // Off, a `warning` button (an action with a stated risk) is left for the user to press.
    allowWarning = true,
    onGivenUp,
  }: { tries?: number; everyMs?: number; allowWarning?: boolean; onGivenUp?: (reason: string | null) => void } = {},
) {
  let pressedForm = false
  let pressedReview = false
  let blockedLooks = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const touched = (event: Event) => {
    if (event.target instanceof Node && scope()?.contains(event.target)) giveUp(null)
  }
  const stop = () => {
    clearTimeout(timer)
    document.removeEventListener("input", touched, true)
    document.removeEventListener("pointerdown", touched, true)
  }
  const giveUp = (reason: string | null) => {
    stop()
    if (!pressedReview) onGivenUp?.(reason)
  }
  const tick = () => {
    const root = scope()
    if (root?.querySelector(SENT)) return stop()
    const review = root?.querySelector('[data-testid="action-review-stage"]')
    const button = root?.querySelector<HTMLButtonElement>('button[data-testid="action-footer-primary"]')
    const look = button?.dataset.look
    const ready = Boolean(button) && !button!.disabled && button!.getAttribute("aria-busy") !== "true" && (look === "ready" || (allowWarning && look === "warning"))
    if (ready && review && !pressedReview) {
      pressedReview = true
      stop()
      button!.click()
      return
    }
    if (ready && !review && !pressedForm) {
      pressedForm = true
      button!.click()
    }
    blockedLooks = look === "blocked" || look === "step" || look === "input" ? blockedLooks + 1 : 0
    if (blockedLooks >= BLOCKED_LOOKS) return giveUp(button?.textContent?.trim() || null)
    if (--tries > 0) timer = setTimeout(tick, everyMs)
    else giveUp(null)
  }
  document.addEventListener("input", touched, true)
  document.addEventListener("pointerdown", touched, true)
  tick()
  return stop
}

/**
 * An Ask AI proposal shown with the app's own action card (or Swap form) prefilled, in a dialog. The user reviews it
 * there and confirms in their wallet: one prompt through the card's own batch flow, simulated in Sandbox. The latest
 * proposal also answers a spoken "yes" or "confirm".
 */
export function AskAIActionProposal({
  proposal,
  live = true,
}: {
  proposal: AskAIProposal
  /** False for a card in an older answer (not the thread's latest, or from an earlier visit): "yes" never runs it. */
  live?: boolean
}) {
  const { t } = useTranslation()
  const [dialogOpen, setDialogOpen] = useState(false)
  // A phone's card opens on a tap: its form is here by then.
  useEffect(() => void preloadAskAIActionForms(), [])
  // Desktop shows the card inline under the reply (B1z15, 15 Dec 2026); phones keep the bottom sheet.
  const inline = useMediaQuery("(min-width: 768px)")
  const [inlineOpen, setInlineOpen] = useState(true)
  const title = proposalTitle(proposal, t)
  // The button names the action ("Deposit 2 GHO", "Swap 10 USDC"), never a bare "Review action" (B1z15).
  const label = proposalButtonLabel(proposal, title)
  // Ran before (this answer's saved outcome, from any device): its receipt line stands in for the card, never a live
  // button that could run it twice (QA: a reopened chat showed "Borrow 100.00 USDC" again).
  const savedOutcome = proposal.saved?.outcome
  const savedDone = savedOutcome?.status === "done"
  // "Done" line once the action's receipt shows, as a finished task ends with a summary (B1z15).
  const [doneHere, setDoneHere] = useState(false)
  // What the receipt says ran: the amount can be changed on the card, and the line kept the one it opened with.
  const [ranLabel, setRanLabel] = useState<string | null>(null)
  const done = doneHere || savedDone
  // Dropped with a no before this visit: it stays dropped (a reload brought the card back, and a yes ran it). Its
  // button opens it again.
  const [reopened, setReopened] = useState(false)
  const dropped = savedOutcome?.status === "cancelled" && !reopened
  /** Dropped with a no in this visit, before the saved outcome is read back. */
  const [droppedHere, setDroppedHere] = useState(false)
  const showInline = inlineOpen && !dropped
  const replaced = savedOutcome?.status === "replaced" && !doneHere
  /** Why a yes could not run the card: its button's words. */
  const [blockedBy, setBlockedBy] = useState<string | null>(null)
  const inlineRef = useRef<HTMLDivElement>(null)
  // The reason goes once the user changes the card: it stayed under a card that was ready again.
  useEffect(() => {
    if (!blockedBy) return
    const touched = (event: Event) => {
      const card = inline ? inlineRef.current : document.querySelector("[data-ask-ai-proposal-dialog]")
      if (event.target instanceof Node && card?.contains(event.target)) setBlockedBy(null)
    }
    document.addEventListener("input", touched, true)
    document.addEventListener("click", touched, true)
    return () => {
      document.removeEventListener("input", touched, true)
      document.removeEventListener("click", touched, true)
    }
  }, [blockedBy, inline])
  useEffect(() => {
    if (done) return
    const root = inline ? inlineRef.current : dialogOpen ? document.body : null
    if (!root) return
    const check = () => {
      const scope = inline ? root : document.querySelector("[data-ask-ai-proposal-dialog]")
      const receipt = scope?.querySelector<HTMLElement>("[data-testid=action-success-stage]")
      if (!receipt) return
      const ran = receipt.dataset.receipt || label
      setRanLabel(ran)
      setDoneHere(true)
      void saveProposalOutcome(proposal.saved, "done", ran, receipt.dataset.receiptFee)
    }
    check()
    const observer = new MutationObserver(check)
    observer.observe(root, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [inline, showInline, dialogOpen, done])
  // Its receipt's Done leaves an empty form behind: the card is finished, so it closes and only the "Done" line stays.
  useEffect(() => {
    if (!doneHere) return
    const root = inline ? inlineRef.current : document.body
    if (!root) return
    const observer = new MutationObserver(() => {
      const scope = inline ? root : document.querySelector("[data-ask-ai-proposal-dialog]")
      if (!scope || scope.querySelector("[data-testid=action-success-stage]")) return
      setInlineOpen(false)
      setDialogOpen(false)
    })
    observer.observe(root, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [doneHere, inline])
  // The inline card grows as it moves form → review → receipt: bring its bottom (the buttons) back above the composer.
  useEffect(() => {
    const box = inlineRef.current
    if (!inline || !showInline || !box || typeof ResizeObserver === "undefined") return
    let last = box.offsetHeight
    const observer = new ResizeObserver(() => {
      const height = box.offsetHeight
      if (height > last && typeof box.scrollIntoView === "function") box.scrollIntoView({ block: "end", behavior: "smooth" })
      last = height
    })
    observer.observe(box)
    return () => observer.disconnect()
  }, [inline, showInline])
  const setOpen = (open: boolean) => (inline ? setInlineOpen(open) : setDialogOpen(open))
  const anchorRef = useRef<HTMLSpanElement>(null)
  // Umbrella runs as a card where it is configured (always in Sandbox); elsewhere it stays a link to /umbrella.
  const linkOnly = proposal.type === "action" && proposal.product === "umbrella" && !umbrellaCardAvailable()

  // A card answers one yes or no: once run or dropped, a later "yes" belongs to the next proposal.
  const [answered, setAnswered] = useState(false)
  /** The card's button: a card dropped with a no is opened again, and waits for its yes again. */
  const openAgain = () => {
    if (dropped || answered) {
      setReopened(true)
      setAnswered(false)
      setDroppedHere(false)
      void saveProposalOutcome(proposal.saved, "pending")
    }
    setOpen(true)
  }
  const closePanel = useContext(AskAIProposalPanelCloseContext)
  useEffect(() => {
    // A finished card (its receipt shows) has had its answer: "ok thanks" after it is a message, not a second run.
    if (answered || linkOnly || !live || done || dropped || replaced) return
    const w = window as unknown as Record<string, unknown>
    const isNewest = () => {
      const cards = document.querySelectorAll("[data-ask-ai-proposal-anchor]")
      return cards[cards.length - 1] === anchorRef.current
    }
    if (isNewest()) {
      w[ASK_AI_PENDING_PROPOSAL] = true
      window.dispatchEvent(new Event(ASK_AI_PROPOSAL_PENDING_EVENT))
    }
    const onConfirm = () => {
      if (!isNewest()) return
      setAnswered(true)
      setBlockedBy(null)
      delete w[ASK_AI_PENDING_PROPOSAL]
      const run = () => {
        setOpen(true)
        // This card only: inline it is this card's own box (an older card's receipt is never touched); on phones the
        // one open sheet.
        confirmThroughCard(() => (inline ? inlineRef.current : document.querySelector("[data-ask-ai-proposal-dialog]")), {
          // The yes ran nothing: the card says why, and waits for the next one.
          onGivenUp: (reason) => {
            setBlockedBy(reason)
            setAnswered(false)
            void saveProposalOutcome(proposal.saved, "pending")
          },
        })
      }
      // A card not saved yet (its answer still streaming) has nothing to claim.
      if (!proposal.saved) return run()
      // The server holds the run first: a card that already ran, or runs on another device, is never run again.
      void saveProposalOutcome(proposal.saved, "running").then((claim) => {
        if (!claim || claim.ok) run()
      })
    }
    const onCancel = () => {
      if (!isNewest()) return
      setAnswered(true)
      setReopened(false)
      setDroppedHere(true)
      setBlockedBy(null)
      delete w[ASK_AI_PENDING_PROPOSAL]
      setDialogOpen(false)
      setInlineOpen(false)
      closePanel?.()
      void saveProposalOutcome(proposal.saved, "cancelled")
    }
    window.addEventListener(ASK_AI_VOICE_CONFIRM_EVENT, onConfirm)
    window.addEventListener(ASK_AI_VOICE_CANCEL_EVENT, onCancel)
    return () => {
      window.removeEventListener(ASK_AI_VOICE_CONFIRM_EVENT, onConfirm)
      window.removeEventListener(ASK_AI_VOICE_CANCEL_EVENT, onCancel)
      if (isNewest() || !document.contains(anchorRef.current)) delete w[ASK_AI_PENDING_PROPOSAL]
    }
  }, [answered, proposal, inline, live, done, dropped, replaced])

  const cancelled = (dropped || droppedHere) && !done
  const buttonClass = cn(
    "inline-flex h-10 items-center justify-center rounded-full px-5 text-[14px] font-medium transition",
    // Dropped with a no, the button is quiet: on a phone nothing showed that the no was heard.
    cancelled ? "border border-border bg-background text-foreground hover:bg-hover" : "bg-brand text-white hover:opacity-90",
  )

  if (linkOnly && proposal.type === "action") {
    return (
      <Link href={umbrellaProposalHref(proposal)} className={buttonClass} data-testid="ask-ai-proposal">
        {t("Open Umbrella")}
      </Link>
    )
  }

  const doneLine = done ? (
    <p className="mt-2 flex items-center gap-1.5 text-[14px] text-foreground" data-testid="ask-ai-proposal-done">
      <Check aria-hidden className="size-4 text-brand" />
      {t("Done")}: {ranLabel ?? savedOutcome?.label ?? label}
    </p>
  ) : cancelled ? (
    <p className="mt-2 text-[14px] text-muted-foreground" role="status" data-testid="ask-ai-proposal-cancelled">
      {t("Cancelled")}
    </p>
  ) : blockedBy ? (
    <p className="mt-2 text-[14px] text-muted-foreground" role="status" data-testid="ask-ai-proposal-blocked">
      {t("Action unavailable")}: {blockedBy}
    </p>
  ) : null
  // A card that ran has no button: on phones it stayed live above its own "Done" line and opened the filled form again.
  const openButton = done ? null : (
    <button type="button" className={buttonClass} onClick={openAgain} data-testid="ask-ai-proposal">
      {label}
    </button>
  )

  // Shown again further down: the newer copy is the card.
  if (replaced) return <span ref={anchorRef} data-ask-ai-proposal-anchor="" hidden />
  // A card that ran before this visit: its receipt line alone. The anchor stays, so an older card never takes the "yes".
  if (savedDone && !doneHere) {
    return (
      <>
        <span ref={anchorRef} data-ask-ai-proposal-anchor="" hidden />
        <p className="mt-2 flex items-center gap-1.5 text-[14px] text-foreground" data-testid="ask-ai-proposal-done">
          <Check aria-hidden className="size-4 text-brand" />
          {t("Done")}: {savedOutcome?.label ?? label}
        </p>
      </>
    )
  }
  if (inline) {
    return (
      <>
        <span ref={anchorRef} data-ask-ai-proposal-anchor="" hidden />
        {showInline ? (
          <div
            ref={inlineRef}
            className="w-full max-w-[480px] scroll-mb-56 rounded-radius-xl border border-border bg-background p-3 [&_[data-testid=action-page-close-row]]:hidden [&_[data-testid=action-page-shell]]:!min-h-0 [&_[data-testid=action-page-shell]]:!px-0 [&_[data-testid=action-page-shell]]:!pt-0 [&_[data-testid=action-page-shell]]:bg-transparent"
            data-ask-ai-proposal-dialog=""
            data-testid="ask-ai-proposal-inline"
          >
            <ActionInSheetContext.Provider value>
              <AskAIProposalPreview proposal={proposal} />
            </ActionInSheetContext.Provider>
          </div>
        ) : (
          openButton
        )}
        {doneLine}
      </>
    )
  }
  return (
    <>
      <span ref={anchorRef} data-ask-ai-proposal-anchor="" hidden />
      {openButton}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <SheetContent
          title={title}
          // The shared sheet; the card is compact inside it: the page shell drops its full height, top padding and Close.
          // From md, the header Search pop-up's surface: centred, 600 wide, same radius, border and shadow.
          className="md:max-h-[min(620px,calc(100dvh-96px))] md:max-w-[600px] md:rounded-radius-xl md:border md:border-border md:shadow-[0_24px_80px_rgba(15,23,42,0.22)]"
          data-ask-ai-proposal-dialog="">
          <ActionInSheetContext.Provider value>
            <AskAIProposalPreview proposal={proposal} />
          </ActionInSheetContext.Provider>
        </SheetContent>
      </Dialog>
      {doneLine}
    </>
  )
}

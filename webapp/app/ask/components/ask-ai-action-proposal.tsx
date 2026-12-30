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
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { parseUmbrellaAsset, umbrellaProposalHref, umbrellaProposalTarget } from "@/app/lib/umbrella/tab-param"
import { umbrellaCardAvailable } from "@/app/umbrella/umbrella-card-available"
import { api } from "@/convex/_generated/api"
import { sellsGasEth } from "@/convex/lib/askAI/cardPolicy"
import { cardActionOf } from "@/convex/lib/askAI/yesNo"
import { heldSend } from "@/app/lib/routers/held-send"
import { actionFailure, actionFailurePending, reportActionFailure } from "@/app/lib/routers/wallet-steps"
import { askAIBackendClient } from "../ask-ai-convex-boundary"
import {
  ASK_AI_PENDING_PROPOSAL,
  ASK_AI_PROPOSAL_PENDING_EVENT,
  ASK_AI_RUN_WHEN_SHOWN_EVENT,
  ASK_AI_VOICE_CANCEL_EVENT,
  ASK_AI_VOICE_CONFIRM_EVENT,
  takeQueuedAnswer,
  useKnownPendingCard,
} from "./ask-ai-voice"
import { LazyActionPageClient, LazySwapPageClient, LazyUmbrellaStakeCard, preloadAskAIActionForms } from "./ask-ai-lazy"
import { cn } from "@/lib/utils"
import { AskCard } from "./ask-ai-card"

/** "replaced" is a card shown again further down the chat: this copy is gone, so one action never has two live buttons. */
export type AskAIProposalOutcome = { status: "running" | "done" | "cancelled" | "pending" | "replaced"; at?: number; label?: string; fee?: string }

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
      label?: string
    }
  | { proposed: true; type: "swap"; from: string; to: string; amount?: string }
) & {
  /** The names that fit what was asked, when more than one did: a tap picks one. */
  choices?: string[]
  saved?: AskAISavedCard
  /** Shown again because a yes for it reached the server: the page that sent that yes runs it at once. */
  confirmed?: boolean
  /** The network it was made on: a yes on the other network never runs it. */
  network?: "sandbox" | "sepolia"
}

/** A saved card's own name in the chat (`messageId:index`): which card a yes is for. */
export function proposalKey(proposal: Pick<AskAIProposal, "saved">): string | null {
  return proposal.saved ? `${proposal.saved.messageId}:${proposal.saved.index}` : null
}

/** Saves what became of a saved answer's card. A "running" claim the server refuses (`ok: false`) means the card already ran (here or on another device) or is running: it is not run again. */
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

/** A saved card its network's form cannot run as written: Ethereum Sepolia keeps ETH for gas and would sell another token. One that ran keeps its receipt line. */
export function cardCannotRun(proposal: AskAIProposal, outcome?: Pick<AskAIProposalOutcome, "status">): boolean {
  return proposal.network === "sepolia" && outcome?.status !== "done" && sellsGasEth(proposal, false)
}

/** A card older than this no longer answers a yes: the request it came from is stale. */
export const PENDING_CARD_MS = 15 * 60 * 1000

type ChatMessageLike = {
  id: string
  role: string
  createdAt?: Date
  status?: { type: string }
  content: readonly unknown[]
}

/**
 * The card a yes runs, read from the chat's messages, not from the page: the last answer's last action card while it
 * still waits. Known as soon as the answer arrives, before its words reach the card and it shows.
 */
export function pendingCardOf(
  messages: readonly ChatMessageLike[],
  now: number,
  network?: "sandbox" | "sepolia",
): { key: string; messageId: string; confirmed: boolean; action: string | null } | null {
  const last = messages.at(-1)
  if (!last || last.role !== "assistant" || last.status?.type === "incomplete") return null
  const created = last.createdAt?.getTime()
  if (created === undefined || !Number.isFinite(created) || now - created >= PENDING_CARD_MS) return null
  const part = [...last.content]
    .reverse()
    .find((entry): entry is { data: unknown } => {
      const p = entry as { type?: unknown; name?: unknown } | null
      return p?.type === "data" && p.name === "action-proposal"
    })
  const proposal = part ? asProposal(part.data) : null
  const key = proposal ? proposalKey(proposal) : null
  const status = proposal?.saved?.outcome?.status
  if (!proposal || !key || status === "done" || status === "cancelled" || status === "replaced" || status === "running") return null
  if (network && proposal.network && proposal.network !== network) return null
  if (proposal.type === "action" && proposal.product === "umbrella" && !umbrellaCardAvailable()) return null
  return { key, messageId: last.id, confirmed: proposal.confirmed === true, action: cardActionOf(proposal) }
}

/** The question an answer replies to was sent from this page. */
export function askedHere(messages: readonly { id: string; role: string }[], answerId: string, sentHere: ReadonlySet<string>): boolean {
  const at = messages.findIndex((message) => message.id === answerId)
  const asked = at > 0 ? messages.slice(0, at).findLast((message) => message.role === "user") : undefined
  return Boolean(asked && sentHere.has(asked.id))
}

export const AskAIProposalPanelContext = createContext<((proposal: AskAIProposal) => void) | null>(null)

export const AskAIProposalPanelCloseContext = createContext<(() => void) | null>(null)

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
  supply: "Pledge", deposit: "Deposit", borrow: "Borrow", repay: "Repay", withdraw: "Withdraw", claim: "Collect",
}

export function proposalTitle(proposal: AskAIProposal, t: (key: string) => string) {
  if (proposal.type === "swap") return t("Swap")
  if (proposal.product === "umbrella") return t("Stake")
  return t(KIND_TITLES[proposal.kind] ?? proposal.kind.charAt(0).toUpperCase() + proposal.kind.slice(1))
}

export function proposalButtonLabel(proposal: AskAIProposal, title: string) {
  if (proposal.type === "swap") return [title, proposal.amount, proposal.from.toUpperCase()].filter(Boolean).join(" ")
  if (proposal.product === "borrow" && proposal.kind === "supply" && proposal.label) return `${title} ${proposal.label}`
  // On a chain the loop takes the whole pledged LP: the button names no dollars.
  if (proposal.product === "loop" && proposal.network === "sepolia") return title
  if (proposal.product === "loop" && proposal.amount && Number.isFinite(Number(proposal.amount)))
    return `${title} $${Number(proposal.amount).toLocaleString("en-US")}`
  const symbol = proposal.assetId ? (proposal.assetId.split(/[-:]/).pop() ?? "").toUpperCase() : ""
  return [title, proposal.amount, symbol].filter(Boolean).join(" ")
}

const SENT = '[data-testid="action-processing-stage"], [data-testid="action-success-stage"]'

/** Only this card's own buttons, and only a real action button (`ready`, or `warning` for an action with a stated risk): never a link, a "Connect wallet" step or a receipt's "View in portfolio". */
const BLOCKED_LOOKS = 12

export function confirmThroughCard(
  scope: () => Element | null,
  {
    tries = 80,
    everyMs = 250,
    allowWarning = true,
    onGivenUp,
    onSent,
  }: { tries?: number; everyMs?: number; allowWarning?: boolean; onGivenUp?: (reason: string | null) => void; onSent?: () => void } = {},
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
    if (root?.querySelector(SENT)) {
      stop()
      onSent?.()
      return
    }
    const review = root?.querySelector('[data-testid="action-review-stage"]')
    const button = root?.querySelector<HTMLButtonElement>('button[data-testid="action-footer-primary"]')
    const look = button?.dataset.look
    const ready = Boolean(button) && !button!.disabled && button!.getAttribute("aria-busy") !== "true" && (look === "ready" || (allowWarning && look === "warning"))
    if (ready && review && !pressedReview) {
      pressedReview = true
      stop()
      // An earlier try's failure is not this one's.
      reportActionFailure(null)
      button!.click()
      onSent?.()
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
 * Follows a run after its last button is pressed: `onEnded` once it is back on the form or the review with nothing in
 * flight (turned down in the wallet, failed, or its quote ran out). A send still pending is not over.
 */
export function followRun(scope: () => Element | null, onEnded: () => void, everyMs = 250) {
  let seen = false
  let backFor = 0
  const timer = setInterval(() => {
    const root = scope()
    if (root?.querySelector('[data-testid="action-success-stage"]')) return clearInterval(timer)
    if (root?.querySelector(SENT)) {
      seen = true
      backFor = 0
      return
    }
    const back = Boolean(root) && (seen || actionFailure() !== null) && !actionFailurePending() && heldSend() === null
    backFor = back ? backFor + 1 : 0
    if (backFor < 2) return
    clearInterval(timer)
    onEnded()
  }, everyMs)
  return () => clearInterval(timer)
}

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
  useEffect(() => void preloadAskAIActionForms(), [])
  const inline = useMediaQuery("(min-width: 768px)")
  const [inlineOpen, setInlineOpen] = useState(true)
  const title = proposalTitle(proposal, t)
  // The button names the action ("Deposit 2 GHO", "Swap 10 USDC"), never a bare "Review action" (B1z15).
  const label = proposalButtonLabel(proposal, title)
  // Ran before (this answer's saved outcome, from any device): its receipt line stands in for the card, never a live button that could run it twice (a reopened chat showed "Borrow 100.00 USDC" again).
  const savedOutcome = proposal.saved?.outcome
  const savedDone = savedOutcome?.status === "done"
  const [doneHere, setDoneHere] = useState(false)
  const [ranLabel, setRanLabel] = useState<string | null>(null)
  const done = doneHere || savedDone
  const [reopened, setReopened] = useState(false)
  const dropped = savedOutcome?.status === "cancelled" && !reopened
  const [droppedHere, setDroppedHere] = useState(false)
  const showInline = inlineOpen && !dropped
  const replaced = savedOutcome?.status === "replaced" && !doneHere
  const [blockedBy, setBlockedBy] = useState<string | null>(null)
  const inlineRef = useRef<HTMLDivElement>(null)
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
  const linkOnly = proposal.type === "action" && proposal.product === "umbrella" && !umbrellaCardAvailable()

  const [answered, setAnswered] = useState(false)
  const stopFollowing = useRef<(() => void) | null>(null)
  useEffect(() => () => stopFollowing.current?.(), [])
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
  const cardKey = proposalKey(proposal)
  // The chat's own messages name the waiting card; without them (a card shown on its own), the last one on the page is.
  const pendingKey = useKnownPendingCard()
  const network = useIsSandbox() ? "sandbox" : "sepolia"
  const elsewhere = Boolean(proposal.network && proposal.network !== network)
  const active = !elsewhere && (pendingKey ? pendingKey === cardKey : live)
  useEffect(() => {
    if (answered || linkOnly || !active || done || dropped || replaced) return
    const w = window as unknown as Record<string, unknown>
    const isNewest = () => {
      if (pendingKey) return pendingKey === cardKey && document.contains(anchorRef.current)
      const cards = document.querySelectorAll("[data-ask-ai-proposal-anchor]")
      return cards[cards.length - 1] === anchorRef.current
    }
    const onConfirm = () => {
      if (!isNewest()) return
      takeQueuedAnswer(cardKey)
      setAnswered(true)
      setBlockedBy(null)
      delete w[ASK_AI_PENDING_PROPOSAL]
      const run = () => {
        setOpen(true)
        // This card only: inline it is this card's own box (an older card's receipt is never touched); on phones the one open sheet.
        const card = () => (inline ? inlineRef.current : document.querySelector("[data-ask-ai-proposal-dialog]"))
        stopFollowing.current?.()
        confirmThroughCard(card, {
          onSent: () => {
            // Turned down in the wallet: the card waits again at once, so the next yes runs it.
            stopFollowing.current = followRun(card, () => {
              setAnswered(false)
              void saveProposalOutcome(proposal.saved, "pending")
            })
          },
          onGivenUp: (reason) => {
            setBlockedBy(reason)
            setAnswered(false)
            void saveProposalOutcome(proposal.saved, "pending")
          },
        })
      }
      if (!proposal.saved) return run()
      // The server holds the run first: a card that already ran, or runs on another device, is never run again.
      void saveProposalOutcome(proposal.saved, "running").then((claim) => {
        if (!claim || claim.ok) run()
      })
    }
    const onCancel = () => {
      if (!isNewest()) return
      takeQueuedAnswer(cardKey)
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
    // Confirmed on the server after this card showed: it runs now, whichever of the two came first.
    const onConfirmedThere = (event: Event) => {
      if ((event as CustomEvent<unknown>).detail !== cardKey || !isNewest()) return
      if (takeQueuedAnswer(cardKey) === "confirm") onConfirm()
    }
    window.addEventListener(ASK_AI_VOICE_CONFIRM_EVENT, onConfirm)
    window.addEventListener(ASK_AI_VOICE_CANCEL_EVENT, onCancel)
    window.addEventListener(ASK_AI_RUN_WHEN_SHOWN_EVENT, onConfirmedThere)
    if (isNewest()) {
      // The card's action: a yes that names another action is no yes for it.
      w[ASK_AI_PENDING_PROPOSAL] = cardActionOf(proposal) ?? true
      // A yes said while the reply was still being written waited for this card: it runs now.
      const waiting = takeQueuedAnswer(cardKey)
      if (waiting === "confirm") onConfirm()
      else if (waiting === "cancel") onCancel()
      else window.dispatchEvent(new Event(ASK_AI_PROPOSAL_PENDING_EVENT))
    }
    return () => {
      window.removeEventListener(ASK_AI_VOICE_CONFIRM_EVENT, onConfirm)
      window.removeEventListener(ASK_AI_VOICE_CANCEL_EVENT, onCancel)
      window.removeEventListener(ASK_AI_RUN_WHEN_SHOWN_EVENT, onConfirmedThere)
      if (isNewest() || !document.contains(anchorRef.current)) delete w[ASK_AI_PENDING_PROPOSAL]
    }
  }, [answered, proposal, inline, active, pendingKey, cardKey, done, dropped, replaced])

  const cancelled = (dropped || droppedHere) && !done
  const buttonClass = cn(
    "inline-flex h-10 items-center justify-center rounded-full px-5 text-[14px] font-medium transition",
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
  const openButton = done ? null : (
    <button type="button" className={buttonClass} onClick={openAgain} data-testid="ask-ai-proposal">
      {label}
    </button>
  )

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
            className="w-full min-w-0 scroll-mb-56 [&_[data-testid=action-page-close-row]]:hidden [&_[data-testid=action-page-shell]]:!min-h-0 [&_[data-testid=action-page-shell]]:!px-0 [&_[data-testid=action-page-shell]]:!pt-0 [&_[data-testid=action-page-shell]]:bg-transparent"
            data-ask-ai-proposal-dialog=""
            data-testid="ask-ai-proposal-inline"
          >
            {/* The same frame and width as every other card in a reply. */}
            <AskCard label={title}>
              <ActionInSheetContext.Provider value>
                <AskAIProposalPreview proposal={proposal} />
              </ActionInSheetContext.Provider>
            </AskCard>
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

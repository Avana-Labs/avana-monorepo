// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

const SHOW_HOLDINGS =
  /\b(?:show|list|display|see|view)\b[^.?!]{0,40}\b(?:portfolio|positions?|holdings?|balances?|everything|all)\b/i
const BREAKDOWN = /\b(?:breakdown|break\s+(?:it\s+)?down|overview|table|itemi[sz]e|per[-\s]product|by\s+product)\b/i
const WHATS_IN =
  /\bwhat(?:'s|\s+is|\s+are)?\s+(?:in\s+my\s+(?:portfolio|wallet|account)|my\s+(?:positions|holdings))\b/i
const WHAT_DO_I_HOLD = /\bwhat\s+do\s+i\s+(?:hold|own|have)\b/i
const ANALYZE = /\b(?:analy[sz]e|review|assess|go\s+(?:over|through))\b[^.?!]{0,30}\bmy\s+(?:positions?|portfolio|holdings?)\b/i
const ALL_POSITIONS = /\ball\s+(?:of\s+)?my\s+(?:positions|holdings|assets|balances)\b/i

export type PortfolioCardDecision = {
  show: boolean
}

/** "replaced" is a card shown again further down: the newer copy is the one that runs, so one yes never leaves two live cards. */
export type ProposalOutcome = { status: "running" | "done" | "cancelled" | "pending" | "replaced"; at: number; label?: string; fee?: string }

/** A "yes" holds its card this long: a second device's "yes" meanwhile is refused, not run beside it. */
export const PROPOSAL_RUN_HOLD_MS = 120_000

/** The card's next outcome, or a refusal that returns the one it keeps. */
export function nextProposalOutcome(
  current: ProposalOutcome | undefined,
  next: { status: ProposalOutcome["status"]; label?: string; fee?: string },
  now: number,
): { ok: true; outcome: ProposalOutcome } | { ok: false; outcome: ProposalOutcome } {
  if (current?.status === "done" || (current?.status === "replaced" && next.status !== "done")) return { ok: false, outcome: current }
  // A run in its hold is never claimed again, nor retired for a copy that would run a second time.
  if ((next.status === "running" || next.status === "replaced") && current?.status === "running" && now - current.at < PROPOSAL_RUN_HOLD_MS)
    return { ok: false, outcome: current }
  return { ok: true, outcome: { status: next.status, at: now, ...(next.label ? { label: next.label } : {}), ...(next.fee ? { fee: next.fee } : {}) } }
}

export function portfolioCardFor(question: string | undefined): PortfolioCardDecision {
  const text = (question ?? "").trim()
  if (!text) return { show: false }
  const show =
    SHOW_HOLDINGS.test(text) ||
    BREAKDOWN.test(text) ||
    WHATS_IN.test(text) ||
    WHAT_DO_I_HOLD.test(text) ||
    ANALYZE.test(text) ||
    ALL_POSITIONS.test(text)
  return { show }
}

/** An action card shown earlier in the chat, with what became of it. Nothing saved for it is "waiting": it never ran. */
export type RecentCard = {
  kind: "action" | "swap"
  payload: Record<string, unknown>
  status: "waiting" | "running" | "done" | "cancelled"
  ageMs: number
  index?: number
  messageId?: string
  ran?: string
  fee?: string
}

export function cardsOfParts(parts: unknown, createdAt: number, now: number): RecentCard[] {
  const record = (parts && typeof parts === "object" ? parts : {}) as {
    financialResults?: unknown
    proposalOutcomes?: Record<string, ProposalOutcome>
  }
  const entries = (Array.isArray(record.financialResults) ? record.financialResults : []) as Array<{ kind?: unknown; payload?: unknown }>
  return entries
    .filter((entry) => entry && typeof entry === "object" && (entry.kind === "action" || entry.kind === "swap"))
    .flatMap((entry, index) => {
      if (!entry.payload || typeof entry.payload !== "object") return []
      const outcome = record.proposalOutcomes?.[String(index)]
      if (outcome?.status === "replaced") return []
      const status = (): RecentCard["status"] => {
        if (outcome?.status === "done" || outcome?.status === "cancelled") return outcome.status
        // A run that never came back within its hold did not finish: the card is waiting again.
        return outcome?.status === "running" && now - outcome.at < PROPOSAL_RUN_HOLD_MS ? "running" : "waiting"
      }
      // "confirmed" belongs to the one copy that ran on a yes: a card built from it again waits for its own.
      const { confirmed: _confirmed, ...payload } = entry.payload as Record<string, unknown>
      return [{ kind: entry.kind as RecentCard["kind"], payload, status: status(), ageMs: Math.max(0, now - createdAt), index, ...(outcome?.status === "done" && outcome.label ? { ran: outcome.label } : {}), ...(outcome?.status === "done" && outcome.fee ? { fee: outcome.fee } : {}) }]
    })
}

/** Action and swap cards carry the network they were made on: a yes on the other network never runs one. */
export function withCardNetwork<T extends { kind: string; payload?: unknown }>(results: T[], network: "sandbox" | "sepolia"): T[] {
  return results.map((result) =>
    (result.kind === "action" || result.kind === "swap") && result.payload && typeof result.payload === "object" && !Array.isArray(result.payload)
      ? { ...result, payload: { ...(result.payload as Record<string, unknown>), network } }
      : result,
  )
}

export function asksSomething(reply: string): boolean {
  const body = `\n${reply}`.replace(/(?:\n|(?<=[.!?\u3002\uff01\uff1f)*])[ \t]*)[ \t]*(?:\u2192|->)[^\n]*\s*$/, "")
  return /[?\uff1f\u061f]\s*$/.test(body)
}

/** A yes this long after a card is still about it; later it is a new subject. */
export const CARD_REPLY_MS = 30 * 60 * 1000

/**
 * A yes that reached the server while its card still waits: the same card comes back marked `confirmed`, and the page
 * that sent the yes runs it at once, so one yes is always enough. A card that cannot run as it stands (no amount, a
 * blocker, no wallet) comes back waiting instead.
 */
export function confirmedAgain(
  payload: Record<string, unknown>,
  { needsAmount, blocked, canSign }: { needsAmount: boolean; blocked: boolean; canSign: boolean },
): Record<string, unknown> {
  return needsAmount || blocked || !canSign ? payload : { ...payload, confirmed: true }
}

export function cardInWords({ payload }: Pick<RecentCard, "payload">): string {
  const text = (key: string) => (typeof payload[key] === "string" ? (payload[key] as string).slice(0, 60) : "")
  const token = (key: string) => (text(key).split(/[:/_-]/).pop() ?? "").toUpperCase()
  if (payload.type === "swap") return ["swap", text("amount"), token("from"), "to", token("to")].filter(Boolean).join(" ")
  const pledges = text("product") === "borrow" && text("kind") === "supply"
  const action = pledges ? "pledge" : text("product") === "umbrella" ? `Umbrella ${text("kind")}` : text("kind")
  const amount = text("amount") ? (token("assetId") ? `${text("amount")} ${token("assetId")}` : `$${text("amount")}`) : token("assetId")
  const leverage = text("leverage") ? `at ${text("leverage")}x` : ""
  const where = text("label") ? `(${text("label")})` : ""
  return [action, amount, leverage, where].filter(Boolean).join(" ")
}

export function cardAsRun(card: RecentCard): string {
  const loop = card.payload.product === "loop"
  if (card.status !== "done" || !card.ran) return cardInWords(card)
  const opened = cardInWords(card)
  return `${card.ran}${card.fee ? `, Avana fee paid ${card.fee}` : ""}${loop ? ` (${[card.payload.kind, card.payload.label].filter((part) => typeof part === "string").join(" ")}; a token amount here is the debt it moved)` : ""} (the card first read "${opened}"; its amount can be changed before it runs, and what ran is the figure before this)`
}

const STATUS_WORDS: Record<RecentCard["status"], string> = {
  waiting: "NOT run: it is still waiting, and nothing was sent",
  running: "confirmed and running now, not finished",
  done: "done: it ran",
  cancelled: "dropped with a no: it did not run",
}

export function cardOutcomesNote(cards: readonly RecentCard[]): string | undefined {
  if (!cards.length) return undefined
  const rows = cards.slice(0, 5).map((card) => `- ${cardAsRun(card)}: ${STATUS_WORDS[card.status]}.`)
  return [
    "The action cards shown earlier in this chat, newest first, and what became of each (this is the truth, whatever earlier replies say):",
    ...rows,
    "Never say an action ran, was sent, confirmed or completed unless it is listed here as done.",
    "Never say an action was cancelled or dropped unless it is listed here as dropped: a waiting card stays open. When they want to drop it, say that it is still open and that saying \"cancel\" drops it.",
  ].join("\n")
}

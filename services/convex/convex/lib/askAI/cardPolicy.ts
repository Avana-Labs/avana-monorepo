// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { withPlainAmounts } from "./amounts"
import { ASK_AI_PRICE_SYMBOLS } from "./symbols"

/**
 * When Ask AI shows the portfolio table under an answer.
 *
 * Reading the portfolio is how the assistant answers almost any "my" question, so attaching the
 * table to every such answer buried short answers under a card nobody asked for. The table is a
 * way to SEE holdings, so it appears only when the question asks to see them: a list, breakdown,
 * overview, table, or "show / what's in my portfolio". Everything else ("what is my net value",
 * "how much do I have in Lend") is answered in the text alone.
 */

const SHOW_HOLDINGS =
  /\b(?:show|list|display|see|view)\b[^.?!]{0,40}\b(?:portfolio|positions?|holdings?|balances?|everything|all)\b/i
const BREAKDOWN = /\b(?:breakdown|break\s+(?:it\s+)?down|overview|table|itemi[sz]e|per[-\s]product|by\s+product)\b/i
const WHATS_IN =
  /\bwhat(?:'s|\s+is|\s+are)?\s+(?:in\s+my\s+(?:portfolio|wallet|account)|my\s+(?:positions|holdings))\b/i
const WHAT_DO_I_HOLD = /\bwhat\s+do\s+i\s+(?:hold|own|have)\b/i
// The "Positions" starter chip ("Analyze my positions") is a request to look at them, so it gets the table too.
const ANALYZE = /\b(?:analy[sz]e|review|assess|go\s+(?:over|through))\b[^.?!]{0,30}\bmy\s+(?:positions?|portfolio|holdings?)\b/i
const ALL_POSITIONS = /\ball\s+(?:of\s+)?my\s+(?:positions|holdings|assets|balances)\b/i

export type PortfolioCardDecision = {
  show: boolean
}

/**
 * What became of an answer's action card (askAI.recordProposalOutcome), kept with the answer's rich parts. "pending" is
 * a card waiting again: its yes could not run it, or it was opened again after a no. "replaced" is a card shown again
 * further down: the newer copy is the one that runs, so one yes never leaves two live cards.
 */
export type ProposalOutcome = { status: "running" | "done" | "cancelled" | "pending" | "replaced"; at: number; label?: string; fee?: string }

/** A "yes" holds its card this long: a second device's "yes" meanwhile is refused, not run beside it. */
export const PROPOSAL_RUN_HOLD_MS = 120_000

/**
 * The card's next outcome, or a refusal that returns the one it keeps. A done card never runs again and its receipt is
 * never overwritten; a run claimed under PROPOSAL_RUN_HOLD_MS ago refuses another claim.
 */
export function nextProposalOutcome(
  current: ProposalOutcome | undefined,
  next: { status: ProposalOutcome["status"]; label?: string; fee?: string },
  now: number,
): { ok: true; outcome: ProposalOutcome } | { ok: false; outcome: ProposalOutcome } {
  if (current?.status === "done" || (current?.status === "replaced" && next.status !== "done")) return { ok: false, outcome: current }
  if (next.status === "running" && current?.status === "running" && now - current.at < PROPOSAL_RUN_HOLD_MS) return { ok: false, outcome: current }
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
  /** Its place among its answer's cards, which its outcome is saved under. */
  index?: number
  messageId?: string
  /** What a card that ran did, from its receipt: the amount can be changed on the card before it runs. */
  ran?: string
  /** The Avana fee its receipt states. */
  fee?: string
}

/**
 * "Yes, but make it 5", "no, I meant 5 USDC", "mejor 5", "改成5": the last card with the new amount (or multiple, on a
 * loop). Read by its figure, so it holds in every language: one figure in a few words, no question, no other token.
 * Null when it says anything else ("Can't change the amount from here" was the answer, 24 Dec).
 */
export function amendedCard(payload: Record<string, unknown>, message: string): Record<string, unknown> | null {
  if (/[?？؟]/.test(message)) return null
  const { text, unclear } = withPlainAmounts(message)
  const words = text.trim().split(/\s+/)
  const figures = [...text.matchAll(/(?<![\p{Script=Latin}\d.])(\d+(?:\.\d+)?)\s*(%|x(?![a-z]))?/giu)]
  if (unclear || words.length > 9 || figures.length !== 1 || !(Number(figures[0]![1]) > 0) || figures[0]![2] === "%") return null
  const tokens = text.toLowerCase().split(/[^a-z0-9.]+/).filter((word) => ASK_AI_PRICE_SYMBOLS.has(word))
  const own = [payload.assetId, payload.from].flatMap((value) => (typeof value === "string" ? [value.toLowerCase()] : []))
  if (payload.product === "loop" ? tokens.some((token) => !/^(?:usdc|usdt|gho|dai|usds)$/.test(token)) : tokens.some((token) => !own.includes(token))) return null
  // An LP is pledged whole, and a close or a claim has no amount.
  if (payload.kind === "close" || payload.kind === "claim" || payload.kind === "supply") return null
  if (figures[0]![2]) return payload.product === "loop" ? { ...payload, leverage: figures[0]![1]! } : null
  return { ...payload, amount: figures[0]![1]! }
}

/** The action cards of an answer's rich parts, with their saved outcomes, in the order shown. */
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
      return [{ kind: entry.kind as RecentCard["kind"], payload: entry.payload as Record<string, unknown>, status: status(), ageMs: Math.max(0, now - createdAt), index, ...(outcome?.status === "done" && outcome.label ? { ran: outcome.label } : {}), ...(outcome?.status === "done" && outcome.fee ? { fee: outcome.fee } : {}) }]
    })
}

/**
 * Whether a reply ends by asking something, which a "yes" then answers. The suggested next question on its last line
 * ("→ What would my rate be?") is a button under the answer, not a question to the user.
 */
export function asksSomething(reply: string): boolean {
  const body = `\n${reply}`.replace(/(?:\n|(?<=[.!?\u3002\uff01\uff1f)*])[ \t]*)[ \t]*(?:\u2192|->)[^\n]*\s*$/, "")
  return /[?\uff1f\u061f]\s*$/.test(body)
}

/** A yes this long after a card is still about it; later it is a new subject. */
export const CARD_REPLY_MS = 30 * 60 * 1000

/** A card in words, for the model: "borrow 100 USDC (USDC / DAI)". */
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

/** What a card did or is set to do: once it ran, its receipt's words, not the amount it first opened with. */
export function cardAsRun(card: RecentCard): string {
  const loop = card.payload.product === "loop"
  if (card.status !== "done" || !card.ran) return cardInWords(card)
  // Both, so neither is denied: it opened with one amount and may have run with another.
  const opened = cardInWords(card)
  return `${card.ran}${card.fee ? `, Avana fee paid ${card.fee}` : ""}${loop ? ` (${[card.payload.kind, card.payload.label].filter((part) => typeof part === "string").join(" ")}; a token amount here is the debt it moved)` : ""} (the card first read "${opened}"; its amount can be changed before it runs, and what ran is the figure before this)`
}

const STATUS_WORDS: Record<RecentCard["status"], string> = {
  waiting: "NOT run: it is still waiting, and nothing was sent",
  running: "confirmed and running now, not finished",
  done: "done: it ran",
  cancelled: "dropped with a no: it did not run",
}

/**
 * Said on every turn of a chat with action cards: what became of each. A follow-up question between a card and its
 * "yes" ended the card's wait, and the reply said the action had run with nothing sent (24 Dec re-audit).
 */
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

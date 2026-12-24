// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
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

/** What became of an answer's action card (askAI.recordProposalOutcome), kept with the answer's rich parts. */
export type ProposalOutcome = { status: "running" | "done" | "cancelled"; at: number; label?: string }

/** A "yes" holds its card this long: a second device's "yes" meanwhile is refused, not run beside it. */
export const PROPOSAL_RUN_HOLD_MS = 120_000

/**
 * The card's next outcome, or a refusal that returns the one it keeps. A done card never runs again and its receipt is
 * never overwritten; a run claimed under PROPOSAL_RUN_HOLD_MS ago refuses another claim.
 */
export function nextProposalOutcome(
  current: ProposalOutcome | undefined,
  next: { status: ProposalOutcome["status"]; label?: string },
  now: number,
): { ok: true; outcome: ProposalOutcome } | { ok: false; outcome: ProposalOutcome } {
  if (current?.status === "done") return { ok: false, outcome: current }
  if (next.status === "running" && current?.status === "running" && now - current.at < PROPOSAL_RUN_HOLD_MS) return { ok: false, outcome: current }
  return { ok: true, outcome: { status: next.status, at: now, ...(next.label ? { label: next.label } : {}) } }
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

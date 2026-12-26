// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { asksSomething, cardInWords, cardOutcomesNote, cardsOfParts, nextProposalOutcome, PROPOSAL_RUN_HOLD_MS, withCardNetwork } from "../../convex/lib/askAI/cardPolicy"

const borrow = { proposed: true, type: "action", product: "borrow", kind: "borrow", assetId: "usdc", amount: "100", label: "USDC / DAI" }
const swap = { proposed: true, type: "swap", from: "usdc", to: "gho", amount: "5" }
const parts = (outcomes?: object) => ({
  financialResults: [{ kind: "portfolio", payload: {} }, { kind: "action", payload: borrow }, { kind: "swap", payload: swap }],
  ...(outcomes ? { proposalOutcomes: outcomes } : {}),
})

describe("what became of a chat's cards (the reply said an action had run with nothing sent)", () => {
  it("a card with nothing saved has not run", () => {
    expect(cardsOfParts(parts(), 1_000, 5_000).map((card) => [card.kind, card.status, card.ageMs])).toEqual([
      ["action", "waiting", 4_000],
      ["swap", "waiting", 4_000],
    ])
  })

  it("reads each saved outcome by the card's place among the cards", () => {
    const cards = cardsOfParts(parts({ "0": { status: "done", at: 1 }, "1": { status: "cancelled", at: 1 } }), 0, 10)
    expect(cards.map((card) => card.status)).toEqual(["done", "cancelled"])
  })

  it("a run that never finished is waiting again, not done", () => {
    const at = 1_000
    const status = (now: number) => cardsOfParts(parts({ "0": { status: "running", at } }), 0, now)[0]!.status
    expect(status(at + PROPOSAL_RUN_HOLD_MS - 1)).toBe("running")
    expect(status(at + PROPOSAL_RUN_HOLD_MS)).toBe("waiting")
  })

  it("tells the model in words, and only a done card ran", () => {
    expect(cardInWords({ payload: borrow })).toBe("borrow 100 USDC (USDC / DAI)")
    expect(cardInWords({ payload: swap })).toBe("swap 5 USDC to GHO")
    expect(cardInWords({ payload: { type: "action", product: "loop", kind: "loop", amount: "800", leverage: "2", label: "ETH / GHO" } })).toBe("loop $800 at 2x (ETH / GHO)")
    const note = cardOutcomesNote(cardsOfParts(parts({ "1": { status: "done", at: 1 } }), 0, 10))!
    expect(note).toContain("borrow 100 USDC (USDC / DAI): NOT run")
    expect(note).toContain("swap 5 USDC to GHO: done")
    expect(cardOutcomesNote([])).toBeUndefined()
  })

  it("says what ran from the receipt, not the amount the card opened with", () => {
    const cards = cardsOfParts(parts({ "0": { status: "done", at: 1, label: "Borrow 11.00 USDC", fee: "$0.01" } }), 0, 10)
    const note = cardOutcomesNote(cards)!
    // Both amounts, so neither is denied ("The 120 GHO deposit isn't listed"), and which one ran.
    expect(note).toMatch(/- Borrow 11\.00 USDC, Avana fee paid \$0\.01 .*first read "borrow 100 USDC.*: done/)
    expect(note).toContain("Never say an action was cancelled or dropped unless it is listed here as dropped")
  })

  it("a card shown again retires its first copy, which can never run", () => {
    const replaced = nextProposalOutcome(undefined, { status: "replaced" }, 1)
    expect(nextProposalOutcome(replaced.outcome, { status: "running" }, 2)).toMatchObject({ ok: false, outcome: { status: "replaced" } })
    const cards = cardsOfParts(parts({ "0": { status: "replaced", at: 1 } }), 0, 10)
    // The swap keeps its own place: its outcome is saved under it.
    expect(cards.map((card) => [card.kind, card.index])).toEqual([["swap", 1]])
  })

  it("action and swap cards carry the network they were made on", () => {
    const saved = withCardNetwork([{ kind: "action", payload: borrow }, { kind: "swap", payload: swap }, { kind: "portfolio", payload: { rows: [] } }, { kind: "action", payload: null }], "sepolia")
    expect(saved.map((entry) => (entry.payload as { network?: string } | null)?.network)).toEqual(["sepolia", "sepolia", undefined, undefined])
  })

  it("a card that just started running is never retired for a copy that would run it again", () => {
    const running = nextProposalOutcome(undefined, { status: "running" }, 0)
    expect(nextProposalOutcome(running.outcome, { status: "replaced" }, 5)).toMatchObject({ ok: false, outcome: { status: "running" } })
    // A run that never came back within its hold is waiting again: it can be shown again.
    expect(nextProposalOutcome(running.outcome, { status: "replaced" }, PROPOSAL_RUN_HOLD_MS + 1)).toMatchObject({ ok: true, outcome: { status: "replaced" } })
  })

  it("a yes answers the reply's own question, never its suggested next one", () => {
    expect(asksSomething("USDC's borrow APY is 4.80%.\n\n→ What would my rate be for a specific LP?")).toBe(false)
    // The model sometimes ends the sentence and the suggestion on one line.
    expect(asksSomething("Avana charges 0.10%. → How much would a $1,000 swap cost?")).toBe(false)
    expect(asksSomething("Do you want the list of LPs?\n→ Which LP pays most?")).toBe(true)
    expect(asksSomething("要我列出来吗？")).toBe(true)
    expect(asksSomething("Done.")).toBe(false)
  })

  it("a yes that could not run gives the card back at once; a done card stays done", () => {
    const running = nextProposalOutcome(undefined, { status: "running" }, 0)
    expect(nextProposalOutcome(running.outcome, { status: "running" }, 5)).toMatchObject({ ok: false })
    const pending = nextProposalOutcome(running.outcome, { status: "pending" }, 10)
    expect(nextProposalOutcome(pending.outcome, { status: "running" }, 20)).toMatchObject({ ok: true, outcome: { status: "running" } })
    expect(nextProposalOutcome({ status: "done", at: 1 }, { status: "pending" }, 20)).toMatchObject({ ok: false, outcome: { status: "done" } })
  })
})

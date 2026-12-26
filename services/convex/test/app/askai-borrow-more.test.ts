// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { actionAskFromPrompt, resolveActionAsk } from "../../convex/lib/askAI/actionIntent"
import { cardsOfParts, confirmedAgain } from "../../convex/lib/askAI/cardPolicy"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { borrowableAtHealthFactor, standingContext, type SandboxSnapshot } from "../../convex/lib/askAI/sandboxSnapshot"
import { cardActionOf, yesNoAnswer, yesNoAnyLanguage } from "../../convex/lib/askAI/yesNo"

/** A GHO loan on a GHO / USDC LP: $1,000 pledged, 400 GHO owed, health factor 1.7 (liquidation at 68%). */
const loan = {
  venue: "Uniswap v4 Stable",
  marketId: "uni-v4-gho-usdc",
  pair: "GHO / USDC",
  collateralUsd: 1_000,
  debtUsd: 400,
  availableUsd: 300,
  healthFactor: 1.7,
  lends: ["GHO", "USDC"],
  debts: [{ symbol: "GHO", assetId: "gho", usd: 400 }],
}
const snapshot = (borrow = [loan]) =>
  ({
    asOf: 1_766_000_000_000,
    netValueUsd: 600,
    walletUsd: 0,
    suppliedUsd: 0,
    borrowedUsd: 400,
    availableToBorrowUsd: 300,
    wallet: [],
    lend: [],
    loops: [],
    borrow,
    prices: [{ symbol: "GHO", priceUsd: 1 }],
  }) as unknown as SandboxSnapshot

describe("a clear borrow command opens its card at once", () => {
  it.each(["can you borrow more", "borrow more", "Borrow some more against my GHO / USDC loan"])("%s → a Borrow card", (prompt) => {
    expect(actionAskFromPrompt(prompt)).toMatchObject({ type: "action", product: "borrow", kind: "borrow" })
    expect(routeAskAITurn(prompt).tools).toContain("propose_action")
  })

  it("no amount: the most that keeps the health factor at 1.5, in the loan's own token", () => {
    const resolved = resolveActionAsk(actionAskFromPrompt("can you borrow more")!, snapshot())
    expect(resolved.kind).toBe("card")
    // 1,000 × 68% / 1.5 − 400 = 53.33
    expect(resolved.kind === "card" && resolved.proposal).toMatchObject({ product: "borrow", kind: "borrow", marketId: "uni-v4-gho-usdc", assetId: "gho", amount: "53.33" })
    expect(resolved.kind === "card" && resolved.shown.amountChosen).toMatch(/health factor at 1.5/)
  })

  it("an amount they gave is kept as it is", () => {
    const resolved = resolveActionAsk(actionAskFromPrompt("borrow 20 more GHO")!, snapshot())
    expect(resolved.kind === "card" && resolved.proposal.amount).toBe("20")
  })

  it("an amount past the account's Max is held at Max, and the reply says so", () => {
    const resolved = resolveActionAsk(actionAskFromPrompt("borrow 500 more GHO")!, snapshot())
    expect(resolved.kind === "card" && resolved.proposal.amount).toBe("300")
    expect(resolved.kind === "card" && resolved.shown.amountCappedAtMax).toMatch(/Max/)
  })

  it("an account at its Max: the card waits for an amount", () => {
    const full = { ...loan, availableUsd: 0 }
    const resolved = resolveActionAsk(actionAskFromPrompt("borrow 50 more GHO")!, snapshot([full]))
    expect(resolved.kind === "card" && resolved.proposal.amount).toBeUndefined()
    expect(resolved.kind === "card" && resolved.shown.amountLeftEmpty).toMatch(/Max/)
  })

  it("no debt yet: the threshold is the pledged LP market's, and the figure keeps the health factor at 1.5", () => {
    const fresh = { ...loan, debtUsd: 0, healthFactor: undefined, debts: [], availableUsd: 750 }
    const shot = { ...snapshot([fresh as never]), markets: [{ kind: "borrow", name: "GHO", slug: "uni-v4-gho-usdc:gho", collateral: "USDC / GHO", liquidationThresholdPct: 68 }] } as unknown as SandboxSnapshot
    // 1,000 × 68% / 1.5 = 453.33
    expect(borrowableAtHealthFactor(fresh as never, shot)).toBe(453.33)
    // No market names its threshold: no figure, never a guess.
    expect(borrowableAtHealthFactor(fresh as never, snapshot([fresh as never]))).toBeNull()
  })

  it("never more than the account may still borrow", () => {
    const tight = { ...loan, availableUsd: 10 }
    expect(borrowableAtHealthFactor(tight, snapshot([tight]))).toBe(10)
  })

  it("already at or under 1.5: the card waits for an amount and the reply says why", () => {
    const low = { ...loan, healthFactor: 1.4 }
    const resolved = resolveActionAsk(actionAskFromPrompt("borrow more")!, snapshot([low]))
    expect(resolved.kind === "card" && resolved.proposal.amount).toBeUndefined()
    expect(resolved.kind === "card" && resolved.shown.amountLeftEmpty).toMatch(/1.5/)
  })

  it("use my X and borrow Y: the borrow, against what they named", () => {
    expect(actionAskFromPrompt("go ahead with my safe USDC and borrow USDC")).toMatchObject({ product: "borrow", kind: "borrow", symbol: "usdc" })
    expect(actionAskFromPrompt("use my GHO/USDC LP and borrow GHO")).toMatchObject({ product: "borrow", kind: "borrow", symbol: "gho", lp: ["gho", "usdc"] })
  })

  it("a question about it is still a question", () => {
    expect(actionAskFromPrompt("how much more can I borrow?")).toBeNull()
  })
})

describe("the figure for borrowing at a health factor of 1.5 comes with every turn", () => {
  it("each Borrow row carries it, in dollars and in its token", () => {
    const rows = standingContext(snapshot()).borrow as Array<Record<string, unknown>>
    expect(rows[0]).toMatchObject({ borrowableAtHealthFactor1_5Usd: 53.33, borrowableAtHealthFactor1_5: "53.33 GHO" })
  })
})

describe("one yes runs the card", () => {
  it.each(["yes you can borrow", "go ahead and borrow", "yes borrow", "you can borrow", "ok borrow"])("%s → confirm", (said) =>
    expect(yesNoAnswer(said, "en")).toBe("confirm"),
  )

  it.each(["Sure, borrow more against my LP", "yes borrow 5 more", "can you borrow more"])("%s → a new message", (said) => expect(yesNoAnswer(said, "en")).toBeNull())

  it("a yes naming another action never runs the waiting card", () => {
    const borrowCard = cardActionOf({ proposed: true, type: "action", product: "borrow", kind: "borrow" })
    for (const said of ["go ahead and repay", "yes repay it", "ok swap", "go ahead and withdraw"]) {
      expect(yesNoAnswer(said, "en", borrowCard)).toBeNull()
      expect(yesNoAnyLanguage(said, "en", borrowCard)).toBeNull()
    }
    for (const said of ["go ahead and borrow", "yes borrow it", "yes", "do it"]) expect(yesNoAnyLanguage(said, "en", borrowCard)).toBe("confirm")
    expect(yesNoAnyLanguage("go ahead and repay", "en", cardActionOf({ type: "action", product: "borrow", kind: "repay" }))).toBe("confirm")
    expect(yesNoAnyLanguage("ok swap", "en", cardActionOf({ type: "swap", from: "usdc", to: "gho" }))).toBe("confirm")
    expect(yesNoAnyLanguage("yes pledge it", "en", cardActionOf({ type: "action", product: "borrow", kind: "supply" }))).toBe("confirm")
    // A no stays a no whatever it names.
    expect(yesNoAnyLanguage("cancel", "en", borrowCard)).toBe("cancel")
    // The card is not known: an action word is no yes.
    expect(yesNoAnyLanguage("go ahead and borrow", "en", null)).toBeNull()
  })

  it("a yes that reached the server brings the same card back confirmed, unless it cannot run as it stands", () => {
    const card = { proposed: true, type: "action", product: "borrow", kind: "borrow", assetId: "gho", amount: "20" }
    expect(confirmedAgain(card, { needsAmount: false, blocked: false, canSign: true })).toEqual({ ...card, confirmed: true })
    expect(confirmedAgain(card, { needsAmount: true, blocked: false, canSign: true })).toEqual(card)
    expect(confirmedAgain(card, { needsAmount: false, blocked: true, canSign: true })).toEqual(card)
    expect(confirmedAgain(card, { needsAmount: false, blocked: false, canSign: false })).toEqual(card)
  })

  it("a card built again from a confirmed one waits for its own yes", () => {
    const parts = { financialResults: [{ kind: "action", payload: { proposed: true, type: "action", product: "borrow", kind: "borrow", confirmed: true } }] }
    const [card] = cardsOfParts(parts, 0, 1_000)
    expect(card?.payload).not.toHaveProperty("confirmed")
  })
})

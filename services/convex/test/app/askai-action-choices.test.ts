// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { actionAskFromPrompt, isChoiceReply, pickChoice, resolveActionAsk } from "../../convex/lib/askAI/actionIntent"

/**
 * Every action (Josue, 23 Dec): a command opens its card filled in and never runs it. When more than one position fits,
 * the reply asks which one (`choices`), a short answer picks it, and only a typed or spoken "yes" runs the card.
 */
describe("a command opens its card and never runs it", () => {
  it.each(["deposit 100 USDC", "swap 0.5 ETH to USDC", "stake 10 GHO", "borrow 20 USDC"])("%s", (prompt) => {
    const resolved = resolveActionAsk(actionAskFromPrompt(prompt)!, null)
    expect(resolved.kind).toBe("card")
    expect(resolved.kind === "card" && "autoRun" in resolved.proposal).toBe(false)
  })

  it("a question is never a command", () => {
    expect(actionAskFromPrompt("how do I deposit 100 USDC")).toBeNull()
  })
})

describe("a Borrow card opens only on an account that lends the token", () => {
  const row = (pair: string, marketId: string, availableUsd: number, lends?: string[]) => ({
    venue: "Sandbox", marketId, pair, collateralUsd: 9_000, debtUsd: 0, availableUsd, debts: [], ...(lends ? { lends } : {}),
  })
  const snapshot = (borrow: ReturnType<typeof row>[]) => ({ borrow, lend: [], loops: [], wallet: [] }) as unknown as Parameters<typeof resolveActionAsk>[1]
  const ask = actionAskFromPrompt("borrow 100 USDC")!

  it("skips the account with the most room when its market does not lend USDC (23 Dec live Sandbox)", () => {
    const resolved = resolveActionAsk(ask, snapshot([
      row("weETH / WETH", "curve-correlated-weeth-eth", 9_086, ["GHO", "ETH", "wstETH"]),
      row("AURA / WETH", "bal-weighted-80-20-aura-weth", 4_975, ["USDC", "GHO"]),
    ]))
    expect(resolved.kind).toBe("card")
    expect(resolved.kind === "card" && resolved.proposal).toMatchObject({ marketId: "bal-weighted-80-20-aura-weth", label: "AURA / WETH" })
    expect(resolved.kind === "card" && resolved.shown.against).toBe("AURA / WETH")
  })

  it("says so when no account lends it, instead of a card on another market", () => {
    const resolved = resolveActionAsk(ask, snapshot([row("weETH / WETH", "curve-correlated-weeth-eth", 9_086, ["GHO", "ETH"])]))
    expect(resolved).toMatchObject({ kind: "none", missing: "a Borrow account that lends USDC" })
  })

  it("asks which one when several accounts lend it, and a short answer picks it", () => {
    const accounts = snapshot([
      row("AURA / WETH", "bal-weighted-80-20-aura-weth", 4_975, ["USDC"]),
      row("EURC / USDC", "uni-v4-eurc-usdc", 9_000, ["USDC"]),
      row("weETH / WETH", "curve-correlated-weeth-eth", 9_086, ["ETH"]),
    ])
    const first = resolveActionAsk(ask, accounts)
    expect(first.kind === "card" && first.choices).toEqual(["EURC / USDC", "AURA / WETH"])
    expect(first.kind === "card" && first.shown.choices).toEqual(["EURC / USDC", "AURA / WETH"])
    const choices = first.kind === "card" ? first.choices! : []
    expect(pickChoice("the AURA one", choices)).toBe("AURA / WETH")
    expect(pickChoice("second", choices)).toBe("AURA / WETH")
    expect(pickChoice("eth", choices)).toBe("AURA / WETH")
    expect(pickChoice("usdc", choices)).toBe("EURC / USDC")
    expect(pickChoice("what is the weather", choices)).toBeNull()
    const picked = resolveActionAsk({ ...ask, pick: "AURA / WETH" }, accounts)
    expect(picked.kind === "card" && picked.proposal).toMatchObject({ marketId: "bal-weighted-80-20-aura-weth" })
    // Picked: nothing more to ask.
    expect(picked.kind === "card" && picked.choices).toBeUndefined()
  })

  it("one account that fits: nothing to ask", () => {
    const resolved = resolveActionAsk(ask, snapshot([row("AURA / WETH", "bal-weighted-80-20-aura-weth", 4_975, ["USDC"])]))
    expect(resolved.kind === "card" && resolved.choices).toBeUndefined()
  })

  it("a reply is short and not a question", () => {
    expect(isChoiceReply("the EURC one")).toBe(true)
    expect(isChoiceReply("which one has the lowest rate?")).toBe(false)
  })

  it("a tab that does not say what an account lends keeps the old choice", () => {
    const resolved = resolveActionAsk(ask, snapshot([row("weETH / WETH", "curve-correlated-weeth-eth", 9_086)]))
    expect(resolved.kind === "card" && resolved.proposal).toMatchObject({ marketId: "curve-correlated-weeth-eth" })
  })
})

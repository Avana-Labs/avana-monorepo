// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { actionAskFromPrompt, resolveActionAsk, withAutoRun } from "../../convex/lib/askAI/actionIntent"

/**
 * Option A (23 Dec): a card read from the user's own typed or spoken command with an amount carries the turn's id as
 * `autoRun`, and the page runs it once (the whole action in the Sandbox, up to the wallet prompt on a chain). A card
 * with no amount waits for the user.
 */
const cardFor = (prompt: string) => {
  const ask = actionAskFromPrompt(prompt)
  if (!ask) return null
  const resolved = resolveActionAsk(ask, null)
  return resolved.kind === "card" ? withAutoRun(resolved.proposal, "turn-1") : null
}

describe("a direct command with an amount runs its card", () => {
  it.each(["deposit 100 USDC", "Deposit 100 usdc please", "swap 0.5 ETH to USDC", "stake 10 GHO", "depositar 100 USDC"])("%s", (prompt) => {
    expect(cardFor(prompt)?.autoRun).toBe("turn-1")
  })

  it("a card with no amount waits for the user", () => {
    expect(cardFor("deposit USDC")?.autoRun).toBeUndefined()
    expect(cardFor("swap ETH to USDC")?.autoRun).toBeUndefined()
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

  it("a tab that does not say what an account lends keeps the old choice", () => {
    const resolved = resolveActionAsk(ask, snapshot([row("weETH / WETH", "curve-correlated-weeth-eth", 9_086)]))
    expect(resolved.kind === "card" && resolved.proposal).toMatchObject({ marketId: "curve-correlated-weeth-eth" })
  })
})

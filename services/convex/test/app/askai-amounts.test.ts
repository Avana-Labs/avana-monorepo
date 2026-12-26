// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { actionAskFromPrompt, actionCardFacts, resolveActionAsk } from "../../convex/lib/askAI/actionIntent"
import { withPlainAmounts, writtenOut } from "../../convex/lib/askAI/amounts"
import type { SandboxSnapshot } from "../../convex/lib/askAI/sandboxSnapshot"
import { borrowAsk, loopAmountUnread, loopAmountUsd } from "../../convex/lib/askAI/pledge"

const amountOf = (prompt: string) => (actionAskFromPrompt(prompt) as { amount?: string } | null)?.amount

describe("an amount is read as its writer meant it", () => {
  it.each([
    // 15, 5, 10, 10 and 1.
    ["Deposita 1,5 ETH en Earn", "1.5"],
    ["0,5 ETH in Earn einzahlen", "0.5"],
    ["Zahle 10.000 USDC in Earn ein", "10000"],
    ["Déposer 10 000 USDC dans Earn", "10000"],
    ["存入 1 万 USDC", "10000"],
    ["存入 1万5千 USDC", "15000"],
    ["USDC 1만 예치해줘", "10000"],
    ["Внести 2,5 ETH", "2.5"],
    ["Depositar 10 mil USDC", "10000"],
    ["Yatır 1.250,75 USDC", "1250.75"],
    ["أودع ١٠٠٠٠ USDC", "10000"],
    ["१०००० USDC जमा करो", "10000"],
    ["Setor 2 juta USDC", "2000000"],
    ["Deposit 1,500 USDC", "1500"],
    ["Deposit 1,5 ETH", "1.5"],
    ["Deposit 1,250.75 USDC", "1250.75"],
    ["Deposit 1.234 ETH", "1.234"],
    ["Deposit 0.500 ETH", "0.5"],
    ["Deposit 5k USDC", "5000"],
    ["Deposit 5 thousand USDC", "5000"],
    ["Deposit 1,234,567 USDC", "1234567"],
    ["Borrow 100 USDC", "100"],
    ["Repay 1 000 GHO", "1000"],
    ["Swap 2,5 ETH to USDC", "2.5"],
  ])("%s → %s", (prompt, amount) => expect(amountOf(prompt)).toBe(amount))

  // 1,000 to 1,000,000 times off.
  it.each([
    ["1.500 USDC einzahlen", "1500"], ["1.500 USDC abheben", "1500"], ["Ingresar 2.500 USDC", "2500"], ["2.500 USDC opnemen", "2500"], ["Convertir 1.500 USDC a ETH", "1500"], ["Stake 2.500 GHO in Umbrella bitte", "2500"],
    ["3백만 USDC 예치해줘", "3000000"], ["5천만 USDC 예치해줘", "50000000"], ["存入 2百万 USDC", "2000000"], ["借 5千万 USDC", "50000000"], ["Внести 10к USDC", "10000"], ["Setor 2 jt USDC", "2000000"], ["2 करोड़ USDC जमा करो", "20000000"],
    ["Einzahlen 10 Tsd. USDC", "10000"], ["2,5 Mio. USDC einzahlen", "2500000"], ["Déposer 10 k USDC", "10000"], ["Deposit 5 k USDC", "5000"], ["Deposit 100USDC", "100"], ["Deposit .5 ETH", "0.5"], ["Deposit 1'500 USDC", "1500"], ["Deposit 1,00,000 USDC", "100000"],
    // No space before the figure: read as 1 USDC, and a yes would have run it.
    ["存入1万USDC", "10000"], ["借2.5万GHO", "25000"], ["把1万USDC存入Earn", "10000"], ["USDCを1万預けたい", "10000"], ["质押5千GHO", "5000"], ["存入1万5 USDC", "15000"], ["三千USDC存入", "3000"], ["백만 USDC 예치해줘", "1000000"],
    ["Deposit 2 lakh USDC", "200000"], ["Borrow 1 crore USDC", "10000000"], ["USDC 1.500 einzahlen", "1500"], ["Deposite 2 milhões de USDC", "2000000"],
  ])("%s → %s", (prompt, amount) => expect(amountOf(prompt)).toBe(amount))

  it.each(["Deposita 1.234 ETH", "Deposit 1.500 ETH", "1,500 USDC einzahlen", "Deposit 2.500 USDC", "Deposit 1.234 USDC", "Deposit 10.000 USDC", "Zahle 1,234 ETH in Earn ein", "Deposita 1,500 USDC en Earn"])("%s: read two ways, so the card asks how much", (prompt) => {
    const ask = actionAskFromPrompt(prompt)
    expect(ask).toMatchObject({ type: "action", product: "lend", kind: "deposit" })
    expect(amountOf(prompt)).toBeUndefined()
  })

  it("reads a Loop's dollars and multiple, and a borrow against an LP, the same way", () => {
    expect(loopAmountUsd("Loop 1,5k USDC on ETH/USDT")).toBe("1500")
    expect(loopAmountUsd("Loop 500 USDC on ETH/USDT at 2x")).toBe("500")
    expect(loopAmountUsd("Loop 1.500 USDC on ETH/USDT")).toBeUndefined()
    // The multiple is not the amount: this yes added 17,467 GHO of debt to the whole loop.
    expect(loopAmountUsd("Loop 2x DAI/GHO using $500")).toBe("500")
    expect(loopAmountUsd("Loop 3x WBTC/USDT using $1,200")).toBe("1200")
    expect(loopAmountUnread("Loop ETH/USDT using 0.1 ETH at 2x")).toEqual({ amount: "0.1", symbol: "eth" })
    expect(loopAmountUnread("Loop 1.500 USDC on ETH/USDT")).toEqual({})
    expect(loopAmountUnread("Loop ETH/USDT to 3x")).toBeNull()
    expect(loopAmountUsd("Add $500 to my ETH/USDT loop")).toBe("500")
    expect(loopAmountUsd("Put another $300 into my ETH/USDT loop")).toBe("300")
    expect(borrowAsk("Borrow 1,5 ETH against my USDC/DAI LP")).toEqual({ assetId: "eth", amount: "1.5" })
  })

  it("leaves names, versions, pairs and plain figures alone", () => {
    for (const text of ["Uniswap v3 on 80/20 AURA/WETH", "health factor 1.85", "send to 0x4a3f", "24 Dec 2026", "at 2x", "12.5%"])
      expect(withPlainAmounts(text).text).toBe(text)
  })
})

describe("exponent form is the number itself, never wei", () => {
  it.each([
    ["borrow 1e18 gho", "1000000000000000000"],
    ["Deposit 2e3 USDC", "2000"],
    ["Deposit 2.5E3 USDC", "2500"],
    ["Deposit 1e+6 USDC", "1000000"],
    ["Swap 1e-3 ETH to USDC", "0.001"],
    ["Deposit 1e30 USDC", "1000000000000000000000000000000"],
  ])("%s → %s", (prompt, amount) => expect(amountOf(prompt)).toBe(amount))

  it("writes large and tiny figures out in full", () => {
    expect(writtenOut(1e21)).toBe("1000000000000000000000")
    expect(writtenOut(1e-7)).toBe("0.0000001")
    expect(writtenOut(1500)).toBe("1500")
  })

  it("leaves words and addresses with an e between digits alone", () => {
    for (const text of ["send to 0x1e18ab", "pool 3e8f", "v1e2"]) expect(withPlainAmounts(text).text).toBe(text)
  })

  it("a negative amount is never read as a positive one", () => {
    expect(amountOf("deposit -5 usdc")).toBeUndefined()
    expect(amountOf("Deposita -5 USDC en Earn")).toBeUndefined()
  })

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
  const snapshot = {
    asOf: 1_766_000_000_000,
    netValueUsd: 600,
    walletUsd: 100,
    suppliedUsd: 50,
    borrowedUsd: 400,
    availableToBorrowUsd: 300,
    wallet: [{ symbol: "USDC", amount: 100, valueUsd: 100 }],
    lend: [{ symbol: "USDC", amount: 50, valueUsd: 50 }],
    loops: [],
    borrow: [loan],
    prices: [{ symbol: "GHO", priceUsd: 1 }, { symbol: "USDC", priceUsd: 1 }],
  } as unknown as SandboxSnapshot

  it("borrow 1e18 GHO is held at the account's Max, with the reason", () => {
    const resolved = resolveActionAsk(actionAskFromPrompt("borrow 1e18 gho")!, snapshot)
    expect(resolved.kind === "card" && resolved.proposal.amount).toBe("300")
    expect(resolved.kind === "card" && resolved.shown.amountCappedAtMax).toMatch(/1000000000000000000/)
  })

  it("a deposit or withdraw past what they hold keeps its figure and says why it cannot run", () => {
    const deposit = resolveActionAsk(actionAskFromPrompt("deposit 1e18 usdc")!, snapshot)
    if (deposit.kind !== "card") throw new Error("no card")
    expect(actionCardFacts(deposit.proposal, snapshot).blockers).toEqual(["Insufficient USDC: the wallet holds 100 USDC, the card asks 1000000000000000000"])
    const withdraw = resolveActionAsk(actionAskFromPrompt("withdraw 500 usdc")!, snapshot)
    if (withdraw.kind !== "card") throw new Error("no card")
    expect(actionCardFacts(withdraw.proposal, snapshot).blockers).toEqual(["More than is there: they have 50 USDC in Earn, the card asks 500"])
  })

  it("an amount they hold runs as it is", () => {
    const deposit = resolveActionAsk(actionAskFromPrompt("deposit 80 usdc")!, snapshot)
    if (deposit.kind !== "card") throw new Error("no card")
    expect(deposit.proposal.amount).toBe("80")
    expect(actionCardFacts(deposit.proposal, snapshot).blockers).toEqual([])
    const withdraw = resolveActionAsk(actionAskFromPrompt("withdraw 50 usdc")!, snapshot)
    if (withdraw.kind !== "card") throw new Error("no card")
    expect(actionCardFacts(withdraw.proposal, snapshot).blockers).toEqual([])
  })
})

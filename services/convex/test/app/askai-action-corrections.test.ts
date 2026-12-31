// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { CHECKIN_NOTE, isEnglishMessage, offeredRequest } from "../../convex/askAIAgent"
import {
  actionAskFromPrompt,
  actionAskInClauses,
  correctedRequest,
  actionCardFacts,
  actionCardGuidance,
  amendedAsk,
  amendedCard,
  askInWords,
  discussedLp,
  referredAsk,
  resolveActionAsk,
} from "../../convex/lib/askAI/actionIntent"
import { isCheckinRequest, isLoopRequest, isPledgeRequest, routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { loopProposal } from "../../convex/lib/askAI/pledge"
import type { SandboxSnapshot } from "../../convex/lib/askAI/sandboxSnapshot"
import { yesNoAnyLanguage } from "../../convex/lib/askAI/yesNo"

const DAY = 86_400_000
const account = (pair: string, availableUsd: number, debts: Array<{ symbol: string; usd: number }> = [], lends = ["USDC", "GHO", "USDT"]) => ({
  venue: "Uniswap",
  marketId: pair.toLowerCase().replace(/[^a-z]+/g, "-"),
  pair,
  collateralUsd: 20_000,
  debtUsd: debts.reduce((sum, debt) => sum + debt.usd, 0),
  availableUsd,
  lends,
  debts: debts.map((debt) => ({ ...debt, assetId: debt.symbol.toLowerCase() })),
})
const wallet = {
  asOf: 1_797_900_000_000,
  source: "sandbox",
  wallet: [
    { symbol: "ETH", amount: 4, valueUsd: 12_000 },
    { symbol: "USDC", amount: 25_000, valueUsd: 25_000 },
    { symbol: "GHO", amount: 900, valueUsd: 900 },
  ],
  lend: [{ symbol: "USDC", amount: 1_000, valueUsd: 1_000 }],
  umbrella: [{ symbol: "GHO", amount: 1_250, valueUsd: 1_250, inCooldown: true, cooldownEndsAt: 1_797_900_000_000 + 2.5 * DAY }],
  borrow: [
    account("weETH / WETH", 9_000, [{ symbol: "GHO", usd: 400 }]),
    account("EURC / USDC", 8_000, [{ symbol: "USDT", usd: 3_000 }]),
    account("cbBTC / WETH", 5_000),
  ],
  loops: [],
  walletLps: [{ pair: "AURA / WETH", venue: "Balancer", marketId: "aura-weth", valueUsd: 2_000, canBorrowUsd: 900 }],
} as unknown as SandboxSnapshot

const opened = (prompt: string, snapshot = wallet) => {
  const ask = actionAskFromPrompt(prompt)
  return ask ? resolveActionAsk(ask, snapshot) : null
}

describe("a request corrected in the same message", () => {
  it("follows the correction, and never opens the borrow it took back", () => {
    const ask = actionAskFromPrompt("borrow 100 GHO against my BRETT/WETH, no wait, I said repay 100 GHO")
    expect(ask).toMatchObject({ kind: "repay", symbol: "gho", amount: "100", lp: ["brett", "weth"] })
    expect(resolveActionAsk(ask!, wallet).kind).toBe("none")
    expect(opened("borrow 100 GHO against my weETH/WETH, no wait, I said repay 100 GHO")).toMatchObject({ kind: "card", proposal: { kind: "repay", amount: "100", label: "weETH / WETH" } })
  })
  it("takes a new amount or token, and guesses at nothing else", () => {
    expect(actionAskFromPrompt("deposit 100 USDC, no wait, 50")).toMatchObject({ kind: "deposit", symbol: "usdc", amount: "50" })
    expect(actionAskFromPrompt("borrow 100 GHO, scratch that, let me think")).toBeNull()
  })
  it("the part taken back opens nothing on its own either", () => {
    expect(actionAskInClauses("borrow 100 GHO. No wait, let me think. Not sure.")).toBeNull()
    expect(actionAskInClauses("What does GHO pay? Then deposit 100 USDC into Earn")).toMatchObject({ ask: { kind: "deposit" } })
  })
  it("is not read as a pledge or a loop", () => {
    const after = correctedRequest("borrow 100 GHO against my BRETT/WETH, no wait, I said repay 100 GHO")!.after
    expect(after).toBe("repay 100 GHO")
    expect(isPledgeRequest(after) || isLoopRequest(after)).toBe(false)
    expect(isPledgeRequest("borrow 100 GHO against my BRETT/WETH")).toBe(false)
  })
  it("a request with no correction stays as it was", () => {
    expect(actionAskFromPrompt("like I said, deposit 100 USDC")).toMatchObject({ kind: "deposit", amount: "100" })
    expect(actionAskFromPrompt("deposit 100 USDC")).toEqual({ type: "action", product: "lend", kind: "deposit", symbol: "usdc", amount: "100" })
  })
})

describe("an LP named as a pair", () => {
  it("is never swapped for another", () => {
    const missing = opened("borrow 100 GHO against my BRETT/WETH")
    expect(missing).toMatchObject({ kind: "none", missing: expect.stringContaining("BRETT / WETH"), shown: { ask: expect.any(String) } })
    expect(opened("repay 100 GHO on my cbBTC/WETH")?.kind).toBe("none")
    expect(opened("collect fees from my BRETT/WETH")?.kind).toBe("none")
  })
  it("opens on it when it is pledged, or held to pledge", () => {
    expect(opened("borrow 100 GHO against my cbBTC / WETH")).toMatchObject({ kind: "card", proposal: { label: "cbBTC / WETH" } })
    expect(opened("borrow 100 GHO against my AURA/WETH")).toMatchObject({ kind: "card", proposal: { label: "AURA / WETH" }, shown: { pledgesLp: "AURA / WETH" } })
  })
})

describe("an amount written as a part", () => {
  it.each([
    ["repay half of my USDT debt", "1500"],
    ["repay 25% of my USDT debt", "750"],
    ["repay a third of my USDT debt", "1000"],
    ["repay all my USDT", "3000"],
    ["swap half my ETH to USDC", "2"],
    ["deposit a quarter of my USDC", "6250"],
    ["withdraw 50 percent of my USDC from Earn", "500"],
    ["deposit all my GHO in earn", "900"],
  ])("%s", (prompt, amount) => expect(opened(prompt)).toMatchObject({ kind: "card", proposal: { amount } }))

  it("stays empty when the figure is not known, on a borrow, and for all on a real network", () => {
    expect(opened("deposit half my USDT")).toMatchObject({ kind: "card", proposal: { kind: "deposit", assetId: "usdt" } })
    expect((opened("deposit half my USDT") as { proposal: object }).proposal).not.toHaveProperty("amount")
    const live = { ...wallet, source: "wallet" } as SandboxSnapshot
    expect((opened("swap all my ETH to USDC", live) as { proposal: object }).proposal).not.toHaveProperty("amount")
    expect(opened("swap half my ETH to USDC", live)).toMatchObject({ proposal: { amount: "2" } })
  })

  const repay = { proposed: true, type: "action", product: "borrow", kind: "repay", marketId: "eurc-usdc", assetId: "usdt", amount: "3000", label: "EURC / USDC", confirm: "wallet" }
  it.each([["half, i said", "1500"], ["make it 50%", "1500"], ["no, a quarter of it", "750"]])("changes a waiting card: %s", (message, amount) =>
    expect(amendedCard(repay, message, wallet)).toMatchObject({ kind: "repay", amount }),
  )
  it("empties the card when the part cannot be worked out, so a yes never runs the old amount", () => {
    expect(amendedCard(repay, "half, i said", null)).not.toHaveProperty("amount")
    for (const message of ["all good", "that's all", "half an hour ago", "is half ok?"]) expect(amendedCard(repay, message, wallet), message).toBeNull()
  })
})

describe("an alert said while a card waits", () => {
  const borrow = { proposed: true, type: "action", product: "borrow", kind: "borrow", marketId: "gho-usdc", assetId: "gho", amount: "20", label: "GHO / USDC", confirm: "wallet" }
  it.each(["Tell me when my health factor drops below 5", "alert me if it falls below 1.5", "let me know when GHO goes above 2"])("%s sets a check-in, never changes the card", (message) => {
    expect(amendedCard(borrow, message, wallet)).toBeNull()
    expect(amendedAsk(borrow, message)).toBeNull()
    expect(isCheckinRequest(message)).toBe(true)
    expect(routeAskAITurn(message).tools).toEqual(["create_checkin", "list_checkins", "update_checkin"])
  })
  it("a plain new amount still changes it", () => expect(amendedCard(borrow, "make it 5", wallet)).toMatchObject({ amount: "5" }))
})

describe("another token on a waiting card", () => {
  const deposit = { type: "action", product: "lend", kind: "deposit", assetId: "usdc", amount: "100" }
  it("opens the same action on it", () => {
    expect(amendedAsk(deposit, "actually make it 500, and GHO not USDC")).toEqual({ type: "action", product: "lend", kind: "deposit", symbol: "gho", amount: "500" })
    expect(amendedAsk(deposit, "GHO instead of USDC")).toMatchObject({ symbol: "gho", amount: "100" })
    expect(amendedAsk({ type: "swap", from: "eth", to: "usdc", amount: "1" }, "make it GHO, not USDC")).toEqual({ type: "swap", from: "eth", to: "gho", amount: "1" })
    expect(amendedAsk({ type: "action", product: "borrow", kind: "borrow", assetId: "usdc", amount: "100", label: "cbBTC / WETH" }, "make it 200 GHO")).toMatchObject({ symbol: "gho", amount: "200", lp: ["cbbtc", "weth"] })
  })
  it("never carries dollars over as another token, nor reads a new request as a change", () => {
    expect(amendedAsk(deposit, "ETH instead of USDC")).not.toHaveProperty("amount")
    for (const message of ["5 ETH", "and 500 GHO too", "what about GHO?", "500", "thanks"]) expect(amendedAsk(deposit, message), message).toBeNull()
  })
})

describe("a request on something said before", () => {
  const said = ["I have 25,000 USDC sitting in my wallet"]
  it("takes the amount and token from the chat", () => {
    expect(referredAsk("ok do it, deposit half of that", said)).toMatchObject({ kind: "deposit", symbol: "usdc", amount: "12500" })
    expect(referredAsk("deposit it into Earn", said)).toMatchObject({ symbol: "usdc", amount: "25000" })
    expect(routeAskAITurn(askInWords(referredAsk("deposit half of that", said)!)).tools).toContain("propose_action")
  })
  it("opens an empty deposit card when nothing says what it is", () => {
    for (const earlier of [[], ["100 USDC or 200 GHO?"]]) {
      const ask = referredAsk("ok do it, deposit half of that", earlier)
      const card = resolveActionAsk(ask!, wallet)
      expect(card).toMatchObject({ kind: "card", proposal: { product: "lend", kind: "deposit" } })
      expect((card as { proposal: object }).proposal).not.toHaveProperty("amount")
    }
    expect(referredAsk("repay half of that", [])).toBeNull()
    expect(referredAsk("what is half of that", said)).toBeNull()
  })
})

describe("the LP the chat was about", () => {
  const ask = actionAskFromPrompt("那就借 2000 USDC 吧")!
  it("comes first when it is pledged and has room", () => {
    const pick = discussedLp(ask, wallet, ["那就借 2000 USDC 吧", "你的 cbBTC/WETH LP 还可以借 $5,000。"])
    expect(pick).toBe("cbBTC / WETH")
    expect(resolveActionAsk({ ...ask, pick: pick! }, wallet)).toMatchObject({ proposal: { label: "cbBTC / WETH", amount: "2000" } })
  })
  it("is left out when it has no room, is not pledged, or several were named", () => {
    expect(discussedLp(actionAskFromPrompt("borrow 6000 USDC")!, wallet, ["your cbBTC/WETH LP"])).toBeNull()
    expect(discussedLp(ask, wallet, ["your BRETT/WETH LP"])).toBeNull()
    expect(discussedLp(ask, wallet, ["cbBTC/WETH or EURC/USDC"])).toBeNull()
  })
})

describe("an unstake while the cooldown runs", () => {
  it("says how long is left, and never asks for an amount", () => {
    const card = opened("ok, now unstake my GHO from umbrella") as { kind: "card"; proposal: Parameters<typeof actionCardFacts>[0] }
    expect(card).toMatchObject({ kind: "card", shown: { inCooldown: true, cooldownLeft: "3 days" } })
    const facts = actionCardFacts(card.proposal, wallet)
    expect(facts.blockers).toEqual(["Cooldown running: 3 days left before GHO can be unstaked"])
    const guidance = actionCardGuidance(facts, true, { unclear: false })
    expect(guidance).toMatch(/3 days left/)
    expect(guidance).not.toMatch(/how much|type yes/)
  })
  it("a finished cooldown blocks nothing", () => {
    const over = { ...wallet, umbrella: [{ ...wallet.umbrella![0]!, cooldownEndsAt: wallet.asOf - 1 }] } as SandboxSnapshot
    expect(actionCardFacts({ type: "action", product: "umbrella", kind: "unstake", assetId: "gho" }, over).blockers).toEqual([])
  })
})

describe("yes to what the last reply suggested", () => {
  it("opens the loop it named", () => {
    const offered = offeredRequest("ETH / GHO pays 4.1% at 2x.\n\n→ Open a 2× ETH / GHO loop with $1,000?")
    expect(offered).toMatchObject({ ask: { product: "loop", kind: "loop", leverage: "2" } })
    const markets = [{ pair: "ETH / GHO", marketId: "eth-gho", held: false }] as unknown as Parameters<typeof loopProposal>[1]
    expect(loopProposal(offered!.words, markets)).toMatchObject({ proposal: { marketId: "eth-gho", amount: "1000", leverage: "2" } })
  })
  it("a question that offers nothing to do is no request", () => {
    for (const reply of ["→ What would my rate be?", "Want to know more?", "Done."]) expect(offeredRequest(reply), reply).toBeNull()
  })
})

describe("a no that names what they will not do", () => {
  it.each([
    "算了，不借了", "不借了", "不想存了", "I won't borrow", "forget it, I won't borrow", "I don't want to deposit it", "no quiero depositar", "olvídalo, ya no voy a pedir prestado",
    "لن أقترض", "ich will nicht leihen", "उधार नहीं लूंगा", "borç almayacağım", "ik wil niet lenen", "je ne veux plus emprunter", "tidak jadi pinjam", "借りません", "빌리지 않을래요", "não vou depositar", "не буду занимать",
  ])("%s", (text) => expect(yesNoAnyLanguage(text)).toBe("cancel"))
  it.each([
    "I won't cancel", "I don't want to cancel", "我不取消", "no quiero cancelar", "キャンセルしない", "취소 안 할래", "रद्द नहीं करना", "je ne veux pas annuler",
    "I won't borrow GHO, deposit 100 USDC", "不借100 USDC，借 50", "why won't it borrow", "I want to borrow", "借 100 USDC", "确认了吧",
  ])("not a no, nor a yes: %s", (text) => expect(yesNoAnyLanguage(text)).toBeNull())
})

describe("the language of a short request", () => {
  it.each(["ok do it, deposit half of that", "deposit 100 USDC in earn", "swap 1 ETH", "repay it", "half, i said"])("English: %s", (text) => expect(isEnglishMessage(text)).toBe(true))
  it.each(["deposita 100 USDC en Earn", "zahl 100 USDC in Earn ein", "stort 100 USDC in Earn", "setor 100 USDC", "deposite 100 USDC no Earn", "100 USDC", "GHO", "ok"])("not English: %s", (text) => expect(isEnglishMessage(text)).toBe(false))
})

describe("wording a reply may copy", () => {
  it("speaks to the user", () => {
    for (const sandbox of [true, false]) {
      // No fixed sentence for the reply to copy word for word, and nothing about a real network.
      const guidance = actionCardGuidance({ blockers: [] }, sandbox)
      expect(guidance).not.toMatch(/such as "/)
      expect(guidance).not.toMatch(/real network/)
    }
    expect(CHECKIN_NOTE).toMatch(/confirm it/)
  })
})

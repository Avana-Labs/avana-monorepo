// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, it, test } from "vitest"
import { api } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { actionAskFromPrompt, actionAskInClauses, actionCardFacts, actionCardGuidance, resolveActionAsk } from "../../convex/lib/askAI/actionIntent"
import { nextProposalOutcome, PROPOSAL_RUN_HOLD_MS } from "../../convex/lib/askAI/cardPolicy"
import { asksHoldingsToo, routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { loopAmountUsd, loopProposal } from "../../convex/lib/askAI/pledge"
import type { SandboxSnapshot } from "../../convex/lib/askAI/sandboxSnapshot"

const ACTION_TOOLS = ["propose_action", "propose_swap"]

describe("a question never opens an action card", () => {
  // This built a "Deposit 3.00 GHO" card ("deposited" held the Portuguese "deposite", "3" an amount).
  const QA_PROMPT = "How much GHO have I deposited in Earn, and what were my last 3 activities?"

  it.each([
    QA_PROMPT,
    "What did I deposit last week, 100 USDC or 200?",
    "Did I borrow 100 USDC yesterday?",
    "Should I repay 50 GHO now or wait?",
    "Is my 2x loop on ETH / GHO safe?",
    "Which of my 3 deposits pays the most?",
    "¿Cuánto USDC deposité, 100 o 200?",
  ])("%s", (question) => {
    expect(actionAskFromPrompt(question)).toBeNull()
    expect(actionAskInClauses(question)).toBeNull()
    expect(routeAskAITurn(question).tools.some((tool) => ACTION_TOOLS.includes(tool))).toBe(false)
  })

  it("a question about activity reads the Activity and the holdings it asks about", () => {
    expect(routeAskAITurn(QA_PROMPT).tools).toEqual(["read_activity"])
    expect(asksHoldingsToo(QA_PROMPT)).toBe(true)
  })

  it("English words that hold another language's verb never act", () => {
    for (const text of ["I deposited 3 GHO", "my retired 100 USDC", "staking 5 GHO earned me", "converting 2 ETH"]) expect(actionAskFromPrompt(text)).toBeNull()
  })

  it("requests still open their cards, in English and the other languages", () => {
    expect(actionAskFromPrompt("deposit 100 GHO")).toMatchObject({ product: "lend", kind: "deposit", symbol: "gho", amount: "100" })
    expect(actionAskFromPrompt("Can you borrow 100 USDC for me?")).toMatchObject({ product: "borrow", kind: "borrow", amount: "100" })
    expect(actionAskFromPrompt("How do I repay my GHO debt?")).toMatchObject({ product: "borrow", kind: "repay" })
    expect(actionAskFromPrompt("Depositar 50 USDC en Earn")).toMatchObject({ product: "lend", kind: "deposit", amount: "50" })
    expect(actionAskFromPrompt("Quero depositar 50 USDC")).toMatchObject({ product: "lend", kind: "deposit", amount: "50" })
  })
})

describe("a Loop request opens the Loop card with its amount, market and leverage", () => {
  const markets = [
    { pair: "ETH / USDT", marketId: "eth-usdt--usdt" },
    { pair: "Stable Loop · USDC / USDT", marketId: "usdc-usdt--usdt", held: true },
  ]

  it("Loop 500 USDC on ETH/USDT at 2x: the pair is ETH / USDT, not USDC (\"I can't open the loop from this chat\")", () => {
    const question = "Loop 500 USDC on ETH/USDT at 2x"
    expect(routeAskAITurn(question).tools).toEqual(["propose_action"])
    expect(actionAskFromPrompt(question)).toMatchObject({ product: "loop", kind: "loop" })
    expect(loopProposal(question, markets)?.proposal).toEqual({
      proposed: true,
      type: "action",
      product: "loop",
      kind: "loop",
      marketId: "eth-usdt--usdt",
      leverage: "2",
      amount: "500",
      label: "ETH / USDT",
      confirm: "wallet",
    })
  })

  it("a loop on a held pair takes the amount, so the card adds it (Add collateral 0, Increase leverage)", () => {
    expect(loopProposal("Loop 500 USDC on USDC/USDT at 3x", markets)?.proposal).toMatchObject({ marketId: "usdc-usdt--usdt", leverage: "3", amount: "500" })
  })

  it("reads the dollars from the request's usual shapes; a non-dollar amount is left to the card", () => {
    expect(loopAmountUsd("Open a 2x loop on USDC / USDT with 1,000 USDC")).toBe("1000")
    expect(loopAmountUsd("loop $2k on ETH / USDT")).toBe("2000")
    expect(loopAmountUsd("Loop ETH / GHO at 2x using 1 ETH")).toBeUndefined()
    expect(loopAmountUsd("Loop 2x on ETH / USDT")).toBeUndefined()
  })
})

const SNAPSHOT = {
  asOf: 1,
  netValueUsd: 7_500,
  walletUsd: 103,
  suppliedUsd: 0,
  borrowedUsd: 0,
  availableToBorrowUsd: 0,
  wallet: [
    { symbol: "GHO", amount: 3, valueUsd: 3 },
    { symbol: "USDC", amount: 100, valueUsd: 100 },
  ],
  lend: [],
  borrow: [],
  loops: [],
  walletLps: [{ pair: "USDC / USDT", venue: "Uniswap v3", marketId: "univ3-usdc-usdt-1", valueUsd: 7_351, canBorrowUsd: 5_000 }],
} as unknown as SandboxSnapshot

describe("the reply states the Avana fee, an LP pledged whole, and what blocks the card", () => {
  it("Borrow 100 USDC with no account pledges the whole LP and pays $7.45 (the text never said so)", () => {
    const resolved = resolveActionAsk(actionAskFromPrompt("borrow 100 USDC")!, SNAPSHOT)
    expect(resolved.kind).toBe("card")
    if (resolved.kind !== "card") return
    expect(resolved.shown).toMatchObject({ pledgesLp: "USDC / USDT", lpValueUsd: 7_351 })
    const facts = actionCardFacts(resolved.proposal, SNAPSHOT, undefined, { pair: "USDC / USDT", valueUsd: 7_351 })
    expect(facts).toMatchObject({ avanaFeeUsd: 7.45, avanaFeeRate: "0.10%", pledgesWholeLp: { pair: "USDC / USDT", valueUsd: 7_351 }, blockers: [] })
    const guidance = actionCardGuidance(facts, true)
    expect(guidance).toContain("whole USDC / USDT LP ($7,351.00)")
    expect(guidance).toContain("Avana fee: $7.45 (0.10%)")
  })

  it("a deposit over the wallet's GHO says Insufficient GHO, and never that a yes runs it", () => {
    const resolved = resolveActionAsk(actionAskFromPrompt("deposit 100 GHO")!, SNAPSHOT)
    if (resolved.kind !== "card") throw new Error("no card")
    const facts = actionCardFacts(resolved.proposal, SNAPSHOT)
    expect(facts.blockers).toEqual(["Insufficient GHO: the wallet holds 3 GHO, the card asks 100"])
    const guidance = actionCardGuidance(facts, true)
    expect(guidance).toMatch(/cannot run yet/)
    expect(guidance).not.toMatch(/type yes and it runs/)
    expect(guidance).toMatch(/Never say that a yes runs it/)
  })

  it("a deposit the wallet covers states its fee and how it runs", () => {
    const resolved = resolveActionAsk(actionAskFromPrompt("deposit 50 USDC")!, SNAPSHOT)
    if (resolved.kind !== "card") throw new Error("no card")
    const facts = actionCardFacts(resolved.proposal, SNAPSHOT)
    expect(facts).toEqual({ avanaFeeRate: "0.10%", avanaFeeUsd: 0.05, blockers: [] })
  })

  it("the Sandbox never says a wallet confirms; a real network does", () => {
    const facts = { blockers: [] }
    expect(actionCardGuidance(facts, true)).toMatch(/never tell them to tap it, to say yes or to confirm/)
    expect(actionCardGuidance(facts, true)).not.toMatch(/their wallet/)
    expect(actionCardGuidance(facts, true)).toMatch(/Never mention a wallet/)
    expect(actionCardGuidance(facts, false)).toMatch(/never tell them to tap it, to say yes or to confirm/)
  })

  it("the reply leaves running it to the button: no yes, no tap, no wallet step", () => {
    const guidance = actionCardGuidance({ blockers: [] }, false)
    expect(guidance).toMatch(/never tell them to tap it, to say yes or to confirm/)
    expect(guidance).not.toMatch(/a yes \(or the button below\)|opens their wallet/)
  })

  it("a cooldown pays no fee", () => {
    expect(actionCardFacts({ type: "action", product: "umbrella", kind: "cooldown", assetId: "gho" }, null)).toEqual({ blockers: [] })
  })
})

describe("a card's outcome", () => {
  it("a done card never runs again, and a fresh claim holds off a second one", () => {
    const now = 1_000_000
    expect(nextProposalOutcome(undefined, { status: "running" }, now)).toEqual({ ok: true, outcome: { status: "running", at: now } })
    const running = { status: "running" as const, at: now }
    expect(nextProposalOutcome(running, { status: "running" }, now + 1_000).ok).toBe(false)
    expect(nextProposalOutcome(running, { status: "running" }, now + PROPOSAL_RUN_HOLD_MS + 1).ok).toBe(true)
    const done = { status: "done" as const, at: now, label: "Borrow 100 USDC" }
    expect(nextProposalOutcome(running, { status: "done", label: "Borrow 100 USDC" }, now)).toEqual({ ok: true, outcome: done })
    for (const status of ["running", "done", "cancelled"] as const) expect(nextProposalOutcome(done, { status }, now + 5)).toEqual({ ok: false, outcome: done })
  })
})

const modules = import.meta.glob("../../convex/**/*.*s")
function askAITest() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

describe("askAI.recordProposalOutcome keeps the outcome with the answer", () => {
  test("saved for its owner, shown on reload, and a done card refuses another run", async () => {
    const t = askAITest()
    const owner = t.withIdentity({ subject: "ask-guest:cards-owner" })
    const other = t.withIdentity({ subject: "ask-guest:cards-other" })
    const thread = await owner.mutation(api.askAI.create, {})
    await t.run(async (ctx) => {
      await ctx.db.insert("askAIMessageParts", {
        threadId: thread.threadId,
        messageId: "m1",
        parts: { sources: [], financialResults: [{ kind: "action", payload: { proposed: true, type: "action", product: "borrow", kind: "borrow" } }] },
        createdAt: Date.now(),
      })
    })
    const record = (status: "running" | "done" | "cancelled", label?: string) =>
      owner.mutation(api.askAI.recordProposalOutcome, { messageId: "m1", index: 0, status, ...(label ? { label } : {}) })

    await expect(record("running")).resolves.toMatchObject({ ok: true, outcome: { status: "running" } })
    // A second "yes" (another tab or device) while it runs is refused.
    await expect(record("running")).resolves.toMatchObject({ ok: false, outcome: { status: "running" } })
    await expect(record("done", "Borrow 100 USDC")).resolves.toMatchObject({ ok: true, outcome: { status: "done", label: "Borrow 100 USDC" } })
    await expect(record("running")).resolves.toMatchObject({ ok: false, outcome: { status: "done" } })

    const [row] = await owner.query(api.askAI.messageParts, { threadId: thread.threadId })
    expect((row!.parts as { proposalOutcomes?: unknown }).proposalOutcomes).toMatchObject({ "0": { status: "done", label: "Borrow 100 USDC" } })
    // The rest of the answer's parts are kept.
    expect((row!.parts as { financialResults?: unknown[] }).financialResults).toHaveLength(1)

    await expect(other.mutation(api.askAI.recordProposalOutcome, { messageId: "m1", index: 0, status: "done" })).rejects.toThrow("Thread not found")
    await expect(owner.mutation(api.askAI.recordProposalOutcome, { messageId: "m1", index: 1, status: "done" })).rejects.toThrow("Action card not found")
    await expect(owner.mutation(api.askAI.recordProposalOutcome, { messageId: "nope", index: 0, status: "done" })).rejects.toThrow("Assistant message not found")
  })
})

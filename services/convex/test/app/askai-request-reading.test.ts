import { describe, expect, it } from "vitest"
import { actionAskFromPrompt } from "../../convex/lib/askAI/actionIntent"
import { isLoopRequest, routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { amendedCard } from "../../convex/lib/askAI/cardPolicy"
import { loopProposal } from "../../convex/lib/askAI/pledge"
import { sandboxMarkets, type SandboxSnapshot } from "../../convex/lib/askAI/sandboxSnapshot"

describe("a request opens the card it asks for, in any of the app's languages", () => {
  it.each([
    ["Presta 30 GHO", "deposit", "30"], ["pon 500 USDC en Earn", "deposit", "500"], ["mets 500 USDC dans Earn", "deposit", "500"], ["вложи 500 USDC", "deposit", "500"], ["lend out 100 USDC", "deposit", "100"],
    ["paga 200 GHO de mi deuda", "repay", "200"], ["pague 300 GHO", "repay", "300"], ["los 250 GHO af", "repay", "250"],
    ["saca 1.000 USDC", "withdraw", "1000"], ["hebe 1'500 USDC ab", "withdraw", "1500"], ["neem 1.500 USDC op", "withdraw", "1500"],
    ["Préstame 30 GHO", "borrow", "30"], ["No, deposita 100 USDC", "deposit", "100"],
  ])("%s", (prompt, kind, amount) => expect(actionAskFromPrompt(prompt)).toMatchObject({ kind, amount }))

  it.each([
    ["troque 1.000 USDC por ETH", "usdc", "eth", "1000"], ["vende 1 ETH por USDC", "eth", "usdc", "1"], ["verkaufe 0,5 ETH für USDC", "eth", "usdc", "0.5"], ["Swap 10 USDC gegen ETH", "usdc", "eth", "10"], ["compra 1 ETH con USDC", "usdc", "eth", undefined],
  ])("%s", (prompt, from, to, amount) => {
    const ask = actionAskFromPrompt(prompt) as { from: string; to: string; amount?: string }
    expect([ask.from, ask.to, ask.amount]).toEqual([from, to, amount])
  })

  // "Don't borrow" opened a Borrow card in 11 languages.
  it.each([
    "No pidas prestado 100 USDC", "N'emprunte pas 100 USDC", "Leihe keine 100 USDC", "Nicht 100 USDC leihen", "Não quero emprestado 100 USDC", "Leen geen 100 USDC", "не занимай 100 USDC", "100 USDC borç alma", "Jangan pinjam 100 USDC",
    "不要借100 USDC", "100 USDCを借りないで", "100 USDC 빌리지 마", "100 USDC उधार मत लो", "لا تقترض 100 USDC", "Don't borrow 100 USDC",
  ])("opens nothing for: %s", (prompt) => expect(actionAskFromPrompt(prompt)).toBeNull())
})

describe("a Loop named by its pair", () => {
  const markets = [{ pair: "ETH / USDT", marketId: "eth-usdt", held: false }, { pair: "ETH / GHO", marketId: "eth-gho", held: false }]
  it.each(["Loop 500 USDC on ETH USDT at 2x", "Loop ETH USDT at 2x with $500", "用500 USDC循环 ETH/USDT 2x", "Haz un loop de ETH/USDT a 2x con 500 USDC", "Open an ETH / USDT loop with $500"])("%s", (prompt) => {
    expect(isLoopRequest(prompt) || routeAskAITurn(prompt).tools.includes("propose_action")).toBe(true)
    expect(loopProposal(prompt, markets)?.proposal.marketId).toBe("eth-usdt")
  })
  it("a question about it stays a question", () => expect(isLoopRequest("什么是循环 ETH/USDT 2x？")).toBe(false))
})

describe("the asker's own data and the borrow cost are never searched on the web", () => {
  it.each(["What happened to my deposits this week?", "Any events on my account recently?", "What is the latest on my balance"])("%s", (prompt) => expect(routeAskAITurn(prompt).tools).not.toContain("web_search"))
  it.each(["What does it cost to borrow GHO?", "How much does it cost to borrow USDC"])("%s", (prompt) => expect(routeAskAITurn(prompt).tools).toContain("search_markets"))
})

describe("a market question gets the table it asks about", () => {
  const markets = [
    ...Array.from({ length: 12 }, (_, i) => ({ kind: "earn" as const, slug: `e${i}`, name: i ? `T${i}` : "USDC", supplyApyPct: 3 })),
    { kind: "borrow" as const, slug: "b", name: "USDC", borrowApyPct: 5 },
    { kind: "loop" as const, slug: "l", name: "USDC / ETH", netApyPct: 12 },
  ]
  const shot = { asOf: 0, netValueUsd: 0, walletUsd: 0, suppliedUsd: 0, borrowedUsd: 0, availableToBorrowUsd: 0, wallet: [], lend: [], borrow: [], loops: [], markets } as unknown as SandboxSnapshot
  const kinds = (prompt: string) => [...new Set(sandboxMarkets(shot, prompt)!.markets.map((row) => row.kind))]
  it.each([["Quel est le taux d'emprunt USDC ?", "borrow"], ["USDC的借款利率是多少？", "borrow"], ["ما معدل الاقتراض USDC", "borrow"], ["¿Cuánto paga un depósito de USDC?", "earn"], ["USDC存款利率", "earn"]])("%s", (prompt, kind) => expect(kinds(prompt)).toEqual([kind]))
  it("says how many there are, and lists all when asked", () => {
    expect(sandboxMarkets(shot, "which deposit pays best")!.note).toContain("12 Earn")
    expect(sandboxMarkets(shot, "how many assets are in Earn")!.markets.filter((row) => row.kind === "earn")).toHaveLength(12)
  })
})

describe("a changed amount opens the same card with it", () => {
  const card = { type: "action", product: "lend", kind: "deposit", assetId: "usdc", amount: "10" }
  it.each(["Yes, but make it 5", "No, I meant 5 USDC", "mejor 5", "non, je voulais dire 5", "改成5", "actually 5"])("%s", (message) => expect(amendedCard(card, message)).toEqual({ ...card, amount: "5" }))
  it.each(["what if ETH falls 20%", "5 ETH", "how much is 5 USDC?", "make it 1.500", "ok thanks", "between 5 and 10"])("not for: %s", (message) => expect(amendedCard(card, message)).toBeNull())
  it("a multiple changes a loop's multiple, and never its amount", () => expect(amendedCard({ product: "loop", kind: "loop", amount: "500", leverage: "2" }, "make it 3x")).toMatchObject({ amount: "500", leverage: "3" }))
})

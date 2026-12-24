// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { actionAskFromPrompt } from "../../convex/lib/askAI/actionIntent"
import { isLoopRequest, isPledgeRequest, routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { loopAmountUsd, loopProposal } from "../../convex/lib/askAI/pledge"
import { yesNoAnswer } from "../../convex/lib/askAI/yesNo"

const LOOPS: ReadonlyArray<string> = [
  "在 ETH / USDT 上用 500 USDC 做 2 倍循环",
  "Haz un Loop de 500 USDC en ETH / USDT a 2x",
  "افتح Loop على ETH / USDT بمبلغ 500 USDC ورافعة 2x",
  "Mach einen Loop mit 500 USDC auf ETH / USDT bei 2x",
  "ETH / USDT पर 500 USDC से 2x Loop करो",
  "ETH / USDT üzerinde 500 USDC ile 2x Loop aç",
  "Open een Loop op ETH / USDT met 500 USDC op 2x",
  "Fais un Loop de 500 USDC sur ETH / USDT à 2x",
  "Buka Loop ETH / USDT dengan 500 USDC di 2x",
  "ETH / USDTで500 USDCを2倍でループして",
  "ETH / USDT에서 500 USDC로 2배 루프 해줘",
  "Faça um Loop de 500 USDC em ETH / USDT a 2x",
  "Открой Loop ETH / USDT на 500 USDC с плечом 2x",
]

describe("requests in the app's other languages", () => {
  it.each(LOOPS)("opens the Loop card, with its dollars and multiple: %s", (message) => {
    expect(isLoopRequest(message)).toBe(true)
    expect(loopAmountUsd(message)).toBe("500")
    const found = loopProposal(message, [{ marketId: "eth-usdt", pair: "ETH / USDT" }] as Parameters<typeof loopProposal>[1])
    expect(found?.proposal).toMatchObject({ marketId: "eth-usdt", leverage: "2", amount: "500" })
  })

  it.each(["关闭我的 ETH / GHO 循环", "Cierra mi Loop de ETH / GHO", "أغلق Loop ETH / GHO", "Schließe meinen ETH / GHO Loop", "मेरा ETH / GHO Loop बंद करो", "ETH / GHO Loop'umu kapat", "Sluit mijn ETH / GHO Loop", "Ferme mon Loop ETH / GHO", "Tutup Loop ETH / GHO saya", "ETH / GHOのループを閉じて", "내 ETH / GHO 루프 닫아줘", "Feche meu Loop de ETH / GHO", "Закрой мой Loop ETH / GHO"])(
    "closes the loop named: %s",
    (message) => expect(actionAskFromPrompt(message)).toMatchObject({ product: "loop", kind: "close", named: ["eth", "gho"] }),
  )

  it.each(["抵押我的 USDC/USDT LP", "Pon mi LP USDC/USDT como garantía", "ارهن LP الخاص بي USDC/USDT", "Hinterlege meinen USDC/USDT LP als Sicherheit", "USDC/USDT LP'mi teminat olarak yatır", "Mets mon LP USDC/USDT en garantie", "USDC/USDTのLPを担保に入れて", "Заложи мой LP USDC/USDT"])(
    "pledges the LP named: %s",
    (message) => expect(isPledgeRequest(message)).toBe(true),
  )

  // 24 Dec: the AAVE token read as the Aave protocol, so "Quiero cerrar mi loop de AAVE/GHO" got no card.
  it.each([
    ["Quiero cerrar mi loop de AAVE/GHO", { product: "loop", kind: "close", named: ["aave", "gho"] }],
    ["Close my AAVE / GHO loop", { product: "loop", kind: "close", named: ["aave", "gho"] }],
    ["Close my AAVE GHO loop", { product: "loop", kind: "close", named: ["aave", "gho"] }],
    ["Swap 100 USDC to AAVE", { type: "swap", from: "usdc", to: "aave", amount: "100" }],
    ["Sell my AAVE for USDC", { type: "swap", from: "aave", to: "usdc" }],
    ["Deposit 2 AAVE", { product: "lend", kind: "deposit", symbol: "aave", amount: "2" }],
    ["Cambia 100 USDC a AAVE", { type: "swap", from: "usdc", to: "aave", amount: "100" }],
  ])("takes the AAVE token for the token: %s", (message, ask) => {
    expect(actionAskFromPrompt(message)).toMatchObject(ask)
    expect(routeAskAITurn(message).tools).toEqual(expect.arrayContaining([(ask as { type?: string }).type === "swap" ? "propose_swap" : "propose_action"]))
  })

  it.each(["Deposit 100 USDC on Aave", "Close my Aave position", "Borrow 100 USDC from Aave", "Swap 100 USDC on Aave", "What does Aave pay on 100 USDC?", "Repay my Aave loan", "Supply 50 USDC to Aave v3"])(
    "leaves the Aave protocol alone: %s",
    (message) => expect(actionAskFromPrompt(message)).toBeNull(),
  )

  it("reads a polite request as the request", () => {
    expect(actionAskFromPrompt("Est-ce que tu peux emprunter 250 USDC pour moi ?")).toMatchObject({ kind: "borrow", symbol: "usdc", amount: "250" })
    expect(actionAskFromPrompt("Est-ce que je peux emprunter 250 USDC ?")).toBeNull()
    expect(actionAskFromPrompt("你能告诉我借 100 USDC 的利率吗")).toBeNull()
  })

  it.each(["Soll ich meinen Loop schließen?", "No cierres mi loop ETH/GHO", "¿Cuánto cuesta cerrar mi loop?", "什么时候关闭我的循环", "Loop kapatınca ne olur"])("opens no card for a question or a no: %s", (message) =>
    expect(actionAskFromPrompt(message)).toBeNull(),
  )

  it.each(["有没有 ETH/USDT 的循环市场？", "¿Hay un loop de ETH/USDT?"])("reads the markets when asked whether a loop exists: %s", (message) =>
    expect(routeAskAITurn(message).tools).toEqual(["search_markets"]),
  )

  it("hears a no and a go-ahead said another way", () => {
    expect(yesNoAnswer("İptal et", "tr")).toBe("cancel")
    expect(yesNoAnswer("Parfait, tu peux y aller", "fr")).toBe("confirm")
    expect(yesNoAnswer("いいですね、進めてください", "ja")).toBe("confirm")
    expect(yesNoAnswer("いいですね、でも半分だけ", "ja")).toBeNull()
  })
})

// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// What borrowing costs and what a deposit pays, asked in every language of the app, reads the markets.
import { describe, expect, test } from "vitest"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"

const COST_TO_BORROW = [
  "What does it cost to borrow GHO?",
  "¿Cuánto cuesta pedir prestado GHO?",
  "Combien coûte un emprunt en GHO ?",
  "Was kostet es, GHO zu leihen?",
  "Wat kost het om GHO te lenen?",
  "Quanto custa pegar GHO emprestado?",
  "GHO borç almanın maliyeti ne?",
  "Berapa biaya pinjam GHO?",
  "Сколько стоит занять GHO?",
  "كم تكلفة اقتراض GHO؟",
  "GHO उधार लेने में कितना खर्च आता है?",
  "借 GHO 的成本是多少？",
  "GHOを借りるコストは？",
  "GHO 빌리는 비용이 얼마야?",
]
const DEPOSIT_PAYS = [
  "¿Cuánto rinde un depósito de USDC?",
  "Combien rapporte un dépôt USDC ?",
  "Wie viel bringt eine USDC-Einlage?",
  "Quanto rende um depósito de USDC?",
  "Сколько приносит депозит USDC?",
  "存 USDC 能赚多少？",
]

describe("a market's cost or pay, with no rate word", () => {
  test.each([...COST_TO_BORROW, ...DEPOSIT_PAYS])("reads the markets: %s", (question) => {
    expect(routeAskAITurn(question).tools).toEqual(["search_markets"])
  })

  test.each(["¿Cuánto puedo pedir prestado?", "Combien puis-je emprunter ?", "Combien ont rapporté mes dépôts ?", "我的存款赚了多少？"])(
    "is not one about the wallet: %s",
    (question) => {
      expect(routeAskAITurn(question).tools).not.toContain("search_markets")
    },
  )
})

describe("a request to be told", () => {
  test.each([
    "Tell me when my USDC/GHO loop's health factor drops below 1.5",
    "Avísame cuando mi factor de salud baje de 1,5",
    "Préviens-moi si l'ETH passe sous 3 000 $",
    "Benachrichtige mich, wenn ETH unter 3000 fällt",
    "Waarschuw me als ETH onder 3000 zakt",
    "Me avise quando o ETH cair abaixo de 3000",
    "ETH 3000'in altına düşerse haber ver",
    "Beri tahu saya kalau ETH di bawah 3000",
    "Сообщи, когда ETH упадёт ниже 3000",
    "أخبرني عندما ينخفض ETH عن 3000",
    "जब ETH 3000 से नीचे जाए तो मुझे बताना",
    "ETH 跌破 3000 时提醒我",
    "ETHが3000を下回ったら知らせて",
    "ETH가 3000 아래로 떨어지면 알려줘",
  ])("sets a check-in: %s", (question) => {
    expect(routeAskAITurn(question).tools).toContain("create_checkin")
  })
})

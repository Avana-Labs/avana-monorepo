// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { portfolioCardFor } from "../../convex/lib/askAI/cardPolicy"

describe("portfolioCardFor", () => {
  it.each([
    "What is my exact net value and the three canonical component values? Show the numbers that reconcile to the total.",
    "What is my net value?",
    "How much do I have in Lend?",
    "What's my biggest position?",
    "Am I at risk of liquidation?",
    "",
  ])("answers in text only: %s", (question) => {
    expect(portfolioCardFor(question).show).toBe(false)
  })

  it.each([
    "Show me my portfolio",
    "List my positions",
    "Give me a breakdown of my portfolio",
    "Portfolio overview",
    "What's in my portfolio?",
    "What do I hold?",
    "Analyze my positions",
  ])("shows the table: %s", (question) => {
    expect(portfolioCardFor(question)).toEqual({ show: true })
  })
})

describe("portfolioCardFor in the app's other languages", () => {
  it.each([
    "Muéstrame mi cartera", "¿Qué tengo?", "Montre-moi mes positions", "Mostre a minha carteira", "Zeig mir mein Portfolio", "Was besitze ich?",
    "Toon mijn posities", "Tampilkan portofolio saya", "Pozisyonlarımı göster", "Покажи мой портфель", "أظهر محفظتي", "मेरा पोर्टफोलियो दिखाओ",
    "ポートフォリオを見せて", "내 포지션 보여줘", "查看我的持仓", "我持有什么？",
  ])("shows the holdings for %j", (question) => {
    expect(portfolioCardFor(question)).toEqual({ show: true })
  })

  it.each([
    "¿Cómo cierro mi posición?", "Comment fermer une position ?", "Como resolver isso?", "Wie schließe ich meine Position?",
    "Hoe sluit ik een positie?", "Как закрыть позицию?", "什么是仓位？", "ポジションの閉じ方は？",
  ])("stays in words for %j", (question) => {
    expect(portfolioCardFor(question).show).toBe(false)
  })
})

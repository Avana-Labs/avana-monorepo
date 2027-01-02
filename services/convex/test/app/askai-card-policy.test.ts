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
    // A rundown of every position written out took 22 s beside 2 to 5 s for the rest: the table holds them.
    "Explain my positions",
    "Summarize my portfolio",
    "Walk me through my positions",
    "Explique mes positions",
    "Explica mis posiciones",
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

  it.each([
    "¿cuáles son mis tenencias?", "Cuales son mis posiciones", "mis tenencias", "Mi cartera", "¿Mis posiciones?", "¿Qué tengo?",
    "¿Qué hay en mi cartera?", "Quelles sont mes positions ?", "Mon portefeuille", "Quais são minhas posições?", "Minha carteira",
    "Was sind meine Positionen?", "Mein Portfolio", "Wat zijn mijn posities?", "Mijn portfolio",
  ])("shows the holdings when they are only named: %j", (question) => {
    expect(portfolioCardFor(question)).toEqual({ show: true })
  })

  it.each(["¿Debo cerrar mis posiciones?", "¿Es segura mi cartera?", "Dois-je fermer mes positions ?"])(
    "stays in words when the holdings are only part of another question: %j",
    (question) => {
      expect(portfolioCardFor(question).show).toBe(false)
    },
  )
})

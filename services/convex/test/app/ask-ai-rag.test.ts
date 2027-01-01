// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, test } from "vitest"
import { runAvanaKnowledgeSearch, searchAvanaCorpus } from "../../convex/askAIRag"

describe("Ask AI RAG availability", () => {
  test("fails closed, without claiming an outage, when retrieval returns no Avana sources", async () => {
    await expect(
      runAvanaKnowledgeSearch(async () => ({ text: "", entries: [], usage: { tokens: 0 } })),
    ).resolves.toEqual({
      status: "no_match",
      message: expect.stringContaining("No Avana documentation matched"),
      sources: [],
      retrievalTokens: 0,
    })
  })

  test("fails closed when embedding or search throws", async () => {
    await expect(
      runAvanaKnowledgeSearch(async () => {
        throw new Error("embedding unavailable")
      }),
    ).resolves.toMatchObject({ status: "unavailable", sources: [] })
  })

  test("returns title, locator, version, and URL for protocol citations", async () => {
    await expect(
      runAvanaKnowledgeSearch(async () => ({
        text: "Grounded answer context",
        entries: [
          {
            text: "Risk Management > Oracle Layer\n\nDual-oracle verification...",
            metadata: {
              sourceTitle: "Avana Whitepaper",
              sourceUrl: "https://avana.finance/whitepaper",
              sourceKind: "whitepaper",
              version: "v1",
            },
          },
        ],
        usage: { tokens: 12 },
      })),
    ).resolves.toMatchObject({
      status: "available",
      sources: [
        {
          title: "Avana Whitepaper",
          locator: "Risk Management > Oracle Layer",
          version: "v1",
          url: "https://avana.finance/whitepaper",
        },
      ],
    })
  })

  test("retrieves liquidation and Uniswap answers locally from the authoritative corpus", () => {
    const liquidation = searchAvanaCorpus("What happens during liquidation?", 3)
    expect(liquidation.usage.tokens).toBe(0)
    expect(liquidation.entries[0]?.text).toMatch(/Liquidation/i)

    const uniswap = searchAvanaCorpus("How does Avana value a Uniswap v3 LP position?", 3)
    expect(uniswap.entries.length).toBeGreaterThan(0)
    expect(uniswap.text).toMatch(/Uniswap v3/i)
  })

  // In English the fee was 0.10%; asked in Spanish or French, "I don't have the fee here".
  test.each([
    "What fees does Avana charge?",
    "¿Cuál es la comisión de Avana?",
    "Quels sont les frais sur Avana ?",
    "Welche Gebühren verlangt Avana?",
    "Avana 的手续费是多少？",
    "Avanaの手数料はいくらですか？",
  ])("finds the same fees answer in any language: %s", (question) => {
    const found = searchAvanaCorpus(question, 3)
    expect(found.entries.map((entry) => entry.text).join("\n")).toContain("0.10%")
  })

  test.each(["What is AVA for?", "¿Para qué sirven las recompensas AVA?", "À quoi servent les récompenses AVA ?", "AVA 奖励有什么用？"])(
    "finds what AVA is in any language: %s",
    (question) => {
      const found = searchAvanaCorpus(question, 6)
      expect(found.entries.some((entry) => /What is AVA/.test(entry.text))).toBe(true)
    },
  )
})

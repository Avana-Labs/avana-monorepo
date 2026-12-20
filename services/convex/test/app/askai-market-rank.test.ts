// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Ask AI's market search ranks rows before it cuts them to the limit.

import { describe, expect, test } from "vitest"
import { marketRowScore } from "../../convex/askAITools"

describe("marketRowScore", () => {
  test("puts a USDC row with a borrow APR ahead of supply-only USDC rows for a borrow question", () => {
    const supplyOnly = { symbol: "USDC" }
    const withBorrow = { symbol: "USDC", borrowAprPct: 5.22 }
    const pool = { symbol: "USDC / USDT" }
    const terms = ["usdc", "borrow", "rate"]
    expect(marketRowScore(withBorrow, terms, true)).toBeGreaterThan(marketRowScore(supplyOnly, terms, true))
    expect(marketRowScore(supplyOnly, terms, true)).toBeGreaterThan(marketRowScore(pool, terms, true))
    expect(marketRowScore(withBorrow, terms, false)).toBe(marketRowScore(supplyOnly, terms, false))
  })
})

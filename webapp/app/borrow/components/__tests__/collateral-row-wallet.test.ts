import { describe, expect, it } from "vitest"
import type { BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import { poolWallets } from "../collateral-pools-table"

/** The collateral list reads the wallet once; a session update redraws only the rows whose own figures changed. */

const row = (id: string, bandIds?: string[]) => ({ id, bandIds }) as unknown as BorrowPoolRow
const spokes = [{ rows: [row("a", ["a", "a-05"]), row("b")] }, { rows: [row("c")] }]

function walletWith(lp: Record<string, number>, pledged: string[] = []) {
  const sum = (ids: readonly string[]) => ids.reduce((total, id) => total + (lp[id] ?? 0), 0)
  return {
    lpUsd: sum,
    lpMarketIn: (ids: readonly string[]) => ids.find((id) => (lp[id] ?? 0) > 0) ?? null,
    pledgedIn: (ids: readonly string[]) => ids.find((id) => pledged.includes(id)) ?? null,
  }
}

describe("the collateral rows' wallet figures", () => {
  it("sum each row over its band markets", () => {
    const pools = poolWallets(spokes, walletWith({ "a-05": 7, b: 2 }, ["c"]), {})
    expect(pools.a).toEqual({ lpUsd: 7, lpMarket: "a-05", pledged: null })
    expect(pools.b).toEqual({ lpUsd: 2, lpMarket: "b", pledged: null })
    expect(pools.c).toEqual({ lpUsd: 0, lpMarket: null, pledged: "c" })
  })

  it("stay the same objects when a new session reads the same", () => {
    const first = poolWallets(spokes, walletWith({ a: 1 }), {})
    expect(poolWallets(spokes, walletWith({ a: 1 }), first)).toBe(first)
  })

  it("change only for the row whose figure changed", () => {
    const first = poolWallets(spokes, walletWith({ a: 1 }), {})
    const next = poolWallets(spokes, walletWith({ a: 1, b: 3 }), first)
    expect(next).not.toBe(first)
    expect(next.a).toBe(first.a)
    expect(next.c).toBe(first.c)
    expect(next.b).toEqual({ lpUsd: 3, lpMarket: "b", pledged: null })
  })
})

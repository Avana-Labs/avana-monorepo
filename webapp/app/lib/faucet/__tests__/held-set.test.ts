import { getAddress, pad, type Address } from "viem"
import { describe, expect, it } from "vitest"
import { grantSet } from "../grant"
import { heldSet, loopDebtSymbol } from "../held-set"
import { lpRows } from "../lp-mint"
import { manifest, TOKENS, world } from "./fixtures"

/** S7-44: a wallet holds about half of every group, by its address: the same set on every request, another one elsewhere. */

const wallets: Address[] = Array.from({ length: 60 }, (_, i) => getAddress(pad(`0x${(i * 7919 + 1).toString(16)}`, { size: 20 })))

describe("heldSet", () => {
  const items = (n: number) => Array.from({ length: n }, (_, i) => `item ${i}`)

  it("holds half of a group: 3 or 4 of 7, 2 of 4, 1 of 2, and never none", () => {
    const sizes = (n: number) => [...new Set(wallets.map((w) => heldSet(w, [{ id: "g", items: items(n) }]).get("g")!.length))].sort()
    expect(sizes(7)).toEqual([3, 4])
    expect(sizes(4)).toEqual([2])
    expect(sizes(3)).toEqual([1, 2])
    expect(sizes(2)).toEqual([1])
    expect(sizes(1)).toEqual([1])
    expect(heldSet(wallets[0]!, [{ id: "g", items: [] }]).get("g")).toEqual([])
  })

  it("answers the same set for one address, whatever its case, and other sets for others", () => {
    const pick = (w: string) => heldSet(w as Address, [{ id: "g", items: items(7) }]).get("g")!.join()
    for (const w of wallets) expect(pick(w.toLowerCase())).toBe(pick(w))
    expect(new Set(wallets.map(pick)).size).toBeGreaterThan(20)
    for (const item of items(7)) expect(wallets.some((w) => pick(w).includes(item))).toBe(true)
  })

  it("always holds the items a group must have, inside its half", () => {
    for (const w of wallets) {
      const held = heldSet(w, [{ id: "g", items: items(6), must: ["item 5", "item 0"] }]).get("g")!
      expect(held).toHaveLength(3)
      expect(held).toEqual(expect.arrayContaining(["item 0", "item 5"]))
    }
  })
})

describe("grantSet on Sepolia's list", () => {
  it("leaves every wallet a usable half: an LP in each Borrow section, a Loop LP, and the token its loop borrows", async () => {
    const rows = await lpRows(world().rpc, manifest)
    const sections = new Map<string, string[]>()
    for (const row of rows) sections.set(row.section, [...(sections.get(row.section) ?? []), row.name])
    expect([...sections.values()].map((list) => list.length).sort()).toEqual([1, 2, 2, 2, 2, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 7, 7, 7])
    const counts = new Set<number>()
    for (const w of wallets) {
      const held = grantSet(w, TOKENS, rows)
      expect(grantSet(w, TOKENS, rows)).toEqual(held)
      for (const list of sections.values()) {
        const n = held.lps.filter((name) => list.includes(name)).length
        expect(n).toBeGreaterThanOrEqual(1)
        expect(Math.abs(n - list.length / 2)).toBeLessThanOrEqual(0.5)
      }
      counts.add(held.lps.length)
      const loops = rows.filter((row) => row.loop && held.lps.includes(row.name))
      expect(loops.length).toBeGreaterThanOrEqual(3)
      expect(held.tokens).toContain("USDC")
      for (const loop of loops) expect(held.tokens).toContain(loopDebtSymbol(loop.pair))
      expect(held.tokens.filter((s) => ["USDC", "USDT", "GHO", "DAI", "USDe", "USDS"].includes(s))).toHaveLength(3)
      expect(held.tokens.filter((s) => ["WETH", "cbETH", "wstETH", "rETH"].includes(s))).toHaveLength(2)
    }
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(28)
    expect(Math.max(...counts)).toBeLessThanOrEqual(40)
  })

  it("groups the same sections from the pairs when an older Convex names no Spoke", async () => {
    const plain = { ...manifest, markets: manifest.markets.map(({ spoke: _spoke, open: _open, ...m }) => m) }
    const group = (rows: Awaited<ReturnType<typeof lpRows>>) => {
      const by = new Map<string, string[]>()
      for (const row of rows) by.set(row.section, [...(by.get(row.section) ?? []), row.name])
      return [...by.values()].map((list) => list.sort().join()).sort()
    }
    expect(group(await lpRows(world().rpc, plain))).toEqual(group(await lpRows(world().rpc, manifest)))
  })

  it("knows what a loop borrows", () => {
    expect(loopDebtSymbol(["USDC", "GHO"])).toBe("GHO")
    expect(loopDebtSymbol(["WETH", "USDC"])).toBe("GHO")
    expect(loopDebtSymbol(["USDC", "USDe"])).toBe("USDC")
  })
})

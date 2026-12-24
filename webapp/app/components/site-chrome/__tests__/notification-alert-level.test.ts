import { describe, expect, it } from "vitest"
import { buildDigest, DEFAULT_FEED_ALERTS } from "@sandbox/app/lib/sandbox-engine/wallet/notifications"
import { alertLevelOf, hf, itemCopy, summaryLine, watchItems, type Digest, type DigestItem } from "../notification-digest"

// XM6: the Summary read "under your 2.00 alert" while Settings said 1.50. The sentence, the row's health bar ("Your
// alert") and its alert chips all name `alertLevelOf` the same item, and an item with no level takes the wallet's
// Settings level, never a fixed 2.

const t = (key: string) => key
const NOW = 1_800_000_000_000
const SETTINGS_BELOW = 1.5
const f = { money: (usd: number) => `$${usd.toFixed(2)}`, when: () => "soon", alertBelow: SETTINGS_BELOW }

const inputs = (positions: Array<{ key: string; below: number }> | undefined) => ({
  now: NOW,
  name: null,
  alerts: { ...DEFAULT_FEED_ALERTS, healthFactorBelow: SETTINGS_BELOW, ...(positions ? { positions } : {}) },
  supplies: [],
  loops: [],
  positions: [
    { key: "market:wbtc-usdc", subject: "WBTC/USDC", href: "/borrow/collateral/wbtc-usdc", healthFactor: 1.4, at: NOW },
    { key: "loop:eth-gho", subject: "ETH/GHO", href: "/loop/markets/eth-gho", healthFactor: 1.6, at: NOW },
  ],
  tranches: [],
  transactions: [],
  holdings: [],
  lendRates: [],
  previewUntil: 0,
})

/** The level a row names: its health bar's "Your alert" and the chip shown as chosen. */
const rowLevel = (item: DigestItem) => hf(alertLevelOf(item, f.alertBelow))
const positionItems = (d: Digest) => [...d.needs, ...d.watch].filter((item) => item.positionKey)

describe("one alert level per position: Summary, rows and Settings (XM6)", () => {
  it("with no level set from a row, every sentence and row names the Settings level", () => {
    const d = buildDigest(inputs(undefined))
    const under = d.needs.find((item) => item.positionKey === "market:wbtc-usdc")!
    expect(under.kind).toBe("health-low")
    expect(summaryLine(d, t, f)).toContain("WBTC / USDC is at 1.40 health, under your 1.50 alert.")
    expect(summaryLine(d, t, f)).toContain("above 1.50")
    expect(positionItems(d).map(rowLevel)).toEqual(["1.50", "1.50"])
  })

  it("a level set from a row is the level its Summary sentence and its row both name", () => {
    const d = buildDigest(inputs([{ key: "market:wbtc-usdc", below: 2 }]))
    const under = d.needs.find((item) => item.positionKey === "market:wbtc-usdc")!
    expect(itemCopy(under, t, f).body).toBe(`WBTC/USDC is at 1.40 health, under your ${rowLevel(under)} alert.`)
    expect(summaryLine(d, t, f)).toContain(`under your ${rowLevel(under)} alert`)
    // The other position keeps the Settings level in its row.
    const other = positionItems(d).find((item) => item.positionKey === "loop:eth-gho")!
    expect(rowLevel(other)).toBe("1.50")
  })

  it("for every position the Summary's level is the row's level", () => {
    for (const overrides of [undefined, [{ key: "loop:eth-gho", below: 2 }], [{ key: "market:wbtc-usdc", below: 1.25 }]]) {
      const d = buildDigest(inputs(overrides))
      for (const item of positionItems(d)) {
        if (item.kind === "health-low") expect(itemCopy(item, t, f).body).toContain(`under your ${rowLevel(item)} alert`)
      }
      const near = watchItems(d.watch, f.alertBelow).find((item) => item.positionKey)
      if (d.needs.length === 0 && near) expect(summaryLine(d, t, f)).toContain(`nearest your ${rowLevel(near)} alert`)
    }
  })

  it("an item that carries no level takes the wallet's Settings level, not 2", () => {
    const item: DigestItem = { id: "health-low:market:x", kind: "health-low", urgency: 60, subject: "X/Y", href: "/x", at: 1, healthFactor: 1.4, positionKey: "market:x" }
    expect(alertLevelOf(item, 1.5)).toBe(1.5)
    expect(itemCopy(item, t, f).body).toBe("X/Y is at 1.40 health, under your 1.50 alert.")
    const d: Digest = { name: null, brief: { periodMs: 0, netValueUsd: null, changeUsd: null, earnedUsd: null, best: null, rateMoves: [] }, needs: [item], watch: [], critical: null }
    expect(summaryLine(d, t, f)).toContain("above 1.50")
    // Things to watch measures "near its alert" from the same level: 2.10 is not near a 1.50 alert (× 1.1 = 1.65), only a 2.00 one.
    const watched: DigestItem = { id: "position:market:z", kind: "position", urgency: 10, subject: "Z", href: "/z", at: 1, healthFactor: 2.1, positionKey: "market:z" }
    expect(watchItems([watched], 1.5)).toEqual([])
    expect(watchItems([watched], 2)).toHaveLength(1)
  })
})

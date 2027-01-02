import { readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import type { TranslationDictionary } from "../types"

const CODES = readdirSync(join(__dirname, "../locales"))
  .filter((file) => file.endsWith(".ts"))
  .map((file) => file.slice(0, -3))

const TABS = ["Stake", "Claim", "Cooldown", "Unstake"] as const

/** The tab's width in Latin letters: a wide glyph (Chinese, Japanese, Korean) takes about two, an Arabic letter less than one, a vowel sign none. */
function width(text: string): number {
  return [...text].reduce((sum, char) => {
    if (/\p{M}/u.test(char)) return sum
    if (/[\u3000-\u9fff\uac00-\ud7af]/.test(char)) return sum + 1.75
    return sum + (/[\u0600-\u06ff]/.test(char) ? 0.8 : 1)
  }, 0)
}

describe("Umbrella's tabs", () => {
  // The four tabs share the 360 px action card; past about 34 letters the last one is cut ("Retirar stak").
  it.each(CODES)("%s names the four tabs short enough to fit the action card", async (code) => {
    const dict = ((await import(`../locales/${code}.ts`)) as { default: TranslationDictionary }).default
    const total = TABS.reduce((sum, key) => sum + width(dict[key] ?? key), 0)
    expect(total).toBeLessThanOrEqual(34)
  })

  it("reads stake in Spanish, never participación", async () => {
    const dict = ((await import("../locales/es.ts")) as { default: TranslationDictionary }).default
    for (const key of ["Staking target filled", "Total staked", "Unstake", "Ready to unstake", "In cooldown"]) {
      expect(dict[key]).not.toMatch(/participa|Enfriando/)
    }
  })
})

import { readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import type { TranslationDictionary } from "../types"

const CODES = readdirSync(join(__dirname, "../locales")).map((file) => file.replace(/\.ts$/, ""))

const load = async (code: string) =>
  ((await import(`../locales/${code}.ts`)) as { default: TranslationDictionary }).default

describe("governance activity and pool fee texts", () => {
  it.each(CODES)("%s names a pool's listing in the governance activity", async (code) => {
    const text = (await load(code))["Pool listed"]
    expect(text).toBeTruthy()
    expect(text).not.toBe("Pool listed")
  })

  it("writes German fee modes in German only, and the pin hint short enough for a phone card", async () => {
    const de = await load("de")
    for (const key of ["Stable fee", "Volatile fee", "Stable fee {fee}", "Volatile fee {fee}"]) {
      expect(de[key], key).not.toMatch(/Volatile|Stable/)
    }
    expect(de["Pin an Earn or Borrow market to follow its rates."]!.length).toBeLessThan(55)
  })
})

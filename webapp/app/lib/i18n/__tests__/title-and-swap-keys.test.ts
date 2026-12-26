import { describe, expect, it } from "vitest"
import type { TranslationDictionary } from "../types"

const CODES = ["ar", "de", "es", "fr", "hi", "id", "ja", "ko", "nl", "pt", "ru", "tr", "zh"] as const

describe("page title and swap field texts", () => {
  it.each(CODES)("%s translates the onboarding title and the swap field name", async (code) => {
    const dict = ((await import(`../locales/${code}.ts`)) as { default: TranslationDictionary }).default
    expect(dict["Onboarding"]).toBeTruthy()
    expect(dict["{side} asset:"]).toContain("{side}")
    expect(dict["Collateral pledged"]).toBeTruthy()
  })

  it.each(["ja", "ko", "ru", "tr", "zh"] as const)("%s names Umbrella by its name", async (code) => {
    const dict = ((await import(`../locales/${code}.ts`)) as { default: TranslationDictionary }).default
    expect(dict["You have no Umbrella positions yet."]).toContain("Umbrella")
  })
})

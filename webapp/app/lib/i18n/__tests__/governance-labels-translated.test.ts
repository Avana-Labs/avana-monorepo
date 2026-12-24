import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { TRANSLATIONS, translate } from "@/app/lib/i18n/translations"

// 23 Dec QA: Governance activity read "Reserve configuration update", "Risk configuration added" and "Collateral risk"
// in English in every language. The page passes them through t(), but no locale had the keys. Every label
// services/convex can send for a change row is read from its source here, so a new one without keys fails.

const CONVEX = resolve(__dirname, "../../../../../services/convex/convex")
const LANGS = Object.keys(TRANSLATIONS).filter((lang) => lang !== "EN") as Array<keyof typeof TRANSLATIONS>

function convexLabels(): string[] {
  const details = readFileSync(resolve(CONVEX, "details.ts"), "utf8")
  const activity = readFileSync(resolve(CONVEX, "lib/activity.ts"), "utf8")
  const sources = details.match(/const CHANGE_SOURCES[^{]*\{([\s\S]*?)\};/)?.[1] ?? ""
  const sourceLabels = [...sources.matchAll(/:\s*"([^"]+)"/g)].map((m) => m[1]!)
  const parameters = [...activity.matchAll(/change\("[a-z]+",\s*[^,]+,\s*"([^"]+)"/g)].map((m) => m[1]!)
  const bands = [...details.matchAll(/"((?:Previous )?(?:[Ff]ull|[Cc]ustom) range)"/g)].map((m) => m[1]!)
  return [...new Set([...sourceLabels, ...parameters, ...bands, "Reserve status"])]
}

describe("governance activity labels from services/convex", () => {
  it("are read from services/convex's source", () => {
    const labels = convexLabels()
    expect(labels).toEqual(
      expect.arrayContaining(["Reserve configuration update", "Risk configuration added", "Collateral risk", "Full range"]),
    )
    expect(labels.length).toBeGreaterThanOrEqual(12)
  })

  it.each(LANGS)("each has a %s translation", (lang) => {
    const missing = convexLabels().filter((label) => translate(lang, label) === label)
    expect(missing).toEqual([])
  })

  it("the Forex heading uses the local word where the language has its own script", () => {
    for (const lang of ["AR", "HI", "JA", "KO", "RU", "ZH"] as const) {
      expect(translate(lang, "Forex Based")).not.toMatch(/Forex/)
    }
  })
})

import { readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// Run 7 (French Portfolio): these showed in English, and Health read as medical "Santé".
const KEYS = [
  "Pledged",
  "Your LPs can borrow",
  "Unrealized P/L",
  "Member since",
  "Keep your LP position",
  "What you can borrow",
  "If your LP value drops",
  "Isolated risk",
  "Repay or close anytime",
  "Ways to use Avana",
  "Health",
]
const dir = join(__dirname, "..", "locales")
const locales = readdirSync(dir).filter((file) => file.endsWith(".ts"))

describe("Portfolio strings in every locale", () => {
  it.each(locales)("%s has each one", async (file) => {
    const dict = (await import(`../locales/${file.replace(/\.ts$/, "")}`)).default as Record<string, string>
    for (const key of KEYS) expect(dict[key], `${file} ${key}`).toBeTruthy()
  })
  it("French Health is the health factor, not Santé", async () => {
    const fr = (await import("../locales/fr")).default as Record<string, string>
    expect(fr.Health).toBe("Facteur santé")
  })
})

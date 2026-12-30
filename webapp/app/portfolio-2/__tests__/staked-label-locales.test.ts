import { readdirSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

const LOCALES = path.resolve(__dirname, "../../lib/i18n/locales")
const files = readdirSync(LOCALES).filter((file) => file.endsWith(".ts"))

describe("the summary's Staked label", () => {
  it.each(files)("is translated in %s", async (file) => {
    const dictionaries = Object.values(await import(path.join(LOCALES, file))) as Record<string, string>[]
    const label = dictionaries.map((entries) => entries?.Staked).find(Boolean)
    expect(label).toBeTruthy()
    expect(label).not.toBe("Staked")
  })
})

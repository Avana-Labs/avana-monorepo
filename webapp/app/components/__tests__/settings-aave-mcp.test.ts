import { describe, expect, it } from "vitest"
import { translate, TRANSLATIONS } from "@/app/lib/i18n/translations"
import { KNOWN_UNTRANSLATED } from "@/app/lib/i18n/__tests__/known-untranslated"

// Josue, 3 Dec 2026 (C8): the Ask AI toggle names the Aave MCP server it turns on or off.
describe("Ask AI panel → Aave MCP toggle", () => {
  it("keeps the product name in English in every language, as a reviewed exception", () => {
    for (const lang of Object.keys(TRANSLATIONS) as Array<keyof typeof TRANSLATIONS>) {
      expect(translate(lang, "Aave MCP"), lang).toBe("Aave MCP")
      expect(translate(lang, "Aave data"), lang).toBe("Aave data")
    }
    expect(KNOWN_UNTRANSLATED).toContain("Aave MCP")
  })
})

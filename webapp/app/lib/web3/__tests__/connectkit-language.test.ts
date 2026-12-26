import { describe, expect, it } from "vitest"
import { connectKitLanguage } from "../connectkit-language"

describe("wallet dialog language", () => {
  it.each([
    ["PT", "pt-BR"],
    ["JA", "ja-JP"],
    ["AR", "ar-AE"],
    ["ZH", "zh-CN"],
    ["EN", "en-US"],
    ["DE", "en-US"],
  ])("%s opens the dialog in %s", (language, expected) => {
    expect(connectKitLanguage(language)).toBe(expected)
  })
})

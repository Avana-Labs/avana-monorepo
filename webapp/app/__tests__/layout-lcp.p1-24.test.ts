import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

describe("root layout LCP", () => {
  it("p1-24 / F1: preloads the Diatype variable font with display:block (first paint already in Diatype, no swap)", () => {
    const source = readFileSync(resolve(__dirname, "../layout.tsx"), "utf8")
    // preload puts the font on the critical path so it is fetched before first paint; display:block
    // waits for it instead of painting a fallback and swapping widths (T3), and keeps the preload
    // "used", so there is no "preloaded but not used" warning.
    expect(source).toContain("ABCDiatypeVariable-Trial.woff2")
    expect(source).toMatch(/weight:\s*"100 900"/)
    expect(source).toMatch(/preload:\s*true/)
    expect(source).toMatch(/display:\s*"block"/)
    expect(source).not.toMatch(/display:\s*"(optional|swap)"/)
    expect(source).not.toContain("ABCDiatype-Regular-Trial.woff2")
  })

  it("F1: draws body text in the variable font at wght 330 on every screen, not only 1x", () => {
    const globals = readFileSync(resolve(__dirname, "../globals.css"), "utf8")
    expect(globals).toMatch(/--font-body:\s*var\(--font-diatype-variable\);/)
    expect(globals).toMatch(/body\s*\{\s*font-variation-settings:\s*"wght" 330;\s*\}/)
    expect(globals).not.toMatch(/max-resolution:\s*1dppx/)
    expect(globals).not.toContain("--font-diatype-sans")
  })
})

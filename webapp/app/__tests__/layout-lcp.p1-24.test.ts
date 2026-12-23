import { describe, expect, it } from "vitest"
import { readFileSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { createRequire } from "node:module"

describe("root layout LCP", () => {
  it("p1-24 / F1: preloads the Diatype variable font with display:block (first paint already in Diatype, no swap)", () => {
    const layout = readFileSync(resolve(__dirname, "../layout.tsx"), "utf8")
    const font = readFileSync(resolve(__dirname, "../lib/fonts/diatype.ts"), "utf8")
    // preload puts the font on the critical path so it is fetched before first paint; display:block
    // waits for it instead of painting another font and swapping widths (T3).
    // Through React's preload (written once into the server HTML), not a <link> React writes again on hydration.
    const preloader = readFileSync(resolve(__dirname, "../lib/fonts/diatype-preload.tsx"), "utf8")
    expect(layout).toContain("<DiatypePreload />")
    expect(layout).not.toMatch(/<link rel="preload" as="font"/)
    expect(preloader).toContain('preload(DIATYPE_FONT_URL, { as: "font", type: "font/woff2", crossOrigin: "" })')
    expect(layout).toMatch(/<style nonce=\{nonce\} dangerouslySetInnerHTML=\{\{ __html: diatypeFontFaceCss \}\} \/>/)
    expect(font).toContain('"/fonts/diatype/core/ABCDiatypeVariable-Trial-latin.woff2"')
    expect(font).toContain("font-weight:100 900")
    expect(font).toContain("font-display:block")
    expect(font).toContain("--font-diatype-variable")
    expect(font).not.toMatch(/font-display:(optional|swap)/)
    expect(font).not.toContain("ABCDiatype-Regular-Trial.woff2")
  })

  // The main text waits for this file (display:block), so on a phone its size is the LCP: the subset is about a
  // third of the full font's 303 KB.
  it("serves the subset font, small enough not to hold the main text back on a phone", () => {
    const served = resolve(__dirname, "../../public/fonts/diatype/core/ABCDiatypeVariable-Trial-latin.woff2")
    expect(statSync(served).size).toBeLessThan(110 * 1024)
  })

  // The @font-face must not live in a content-hashed CSS chunk: a 404 for one is cached for a year, which left
  // browsers drawing every page in their default serif.
  it("declares the font inline from its fixed public address, not through next/font", () => {
    const layout = readFileSync(resolve(__dirname, "../layout.tsx"), "utf8")
    expect(layout).not.toContain("next/font")
    expect(layout).not.toContain("localFont")
  })

  it("F1: draws body text in the variable font at weight 360 on every screen, with heavier tiers above it", () => {
    const globals = readFileSync(resolve(__dirname, "../globals.css"), "utf8")
    expect(globals).toMatch(/--font-body:\s*var\(--font-diatype-variable\);/)
    // Real font-weight on the 100-900 axis, not font-variation-settings, so font-medium and
    // font-semibold are not pinned to the body weight.
    expect(globals).not.toMatch(/font-variation-settings/)
    expect(globals).toMatch(/body\s*\{[^}]*font-weight:\s*360;/)
    expect(globals).toMatch(/:where\(h1, h2, h3, h4, h5, h6, strong, b, th, button, label\)\s*\{\s*font-weight:\s*360;/)
    expect(globals).not.toMatch(/max-resolution:\s*1dppx/)
    expect(globals).not.toContain("--font-diatype-sans")

    const tailwind = createRequire(import.meta.url)(resolve(__dirname, "../../tailwind.config.js")) as {
      theme: { extend: { fontWeight: Record<string, string> } }
    }
    expect(tailwind.theme.extend.fontWeight).toMatchObject({
      light: "360",
      normal: "360",
      medium: "450",
      semibold: "520",
      bold: "620",
    })
  })
})

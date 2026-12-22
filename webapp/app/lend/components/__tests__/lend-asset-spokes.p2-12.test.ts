import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

describe("Lend asset table on every viewport", () => {
  it("renders the shared table on phones instead of a separate card view", () => {
    const source = readFileSync(resolve(__dirname, "../lend-asset-spokes.tsx"), "utf8")
    expect(source).not.toMatch(/function AssetCardView/)
    expect(source).not.toMatch(/MarketMobileCard/)
    expect(source).not.toMatch(/useMediaQuery/)
    // C41/C42 (7 Dec 2026): the # column stays on phones, a narrow 28px, before the asset column starts every narrower row at the edge.
    expect(source).toMatch(/LEND_TABLE_LAYOUT\.cell\.index/)
    expect(source).toMatch(/index: \{ kind: "index", phonePx: 28 \}/)
  })

  it("keeps the desktop action column compact instead of leaving excess space on the right", () => {
    const source = readFileSync(resolve(__dirname, "../lend-asset-spokes.tsx"), "utf8")
    const layout = source.slice(source.indexOf("const LEND_LAYOUTS"), source.indexOf("export const LEND_TABLE_LAYOUT"))
    const kinds = [...layout.matchAll(/kind: "([a-zA-Z0-9]+)"/g)].map(([, kind]) => kind)

    // Shared layout: the action column is the fixed button-plus-⋯ kind, not a stretchy share.
    expect(kinds).toHaveLength(8)
    expect(kinds.at(-1)).toBe("actionMore")
  })
})

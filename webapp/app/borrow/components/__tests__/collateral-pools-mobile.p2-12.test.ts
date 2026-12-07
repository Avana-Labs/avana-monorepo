import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

describe("Collateral pools on phones", () => {
  it("renders the shared pinned-column table instead of a separate card list", () => {
    const source = readFileSync(resolve(__dirname, "../collateral-pools-table.tsx"), "utf8")
    expect(source).not.toMatch(/CollateralPoolsList|SpokeMobileSection|MarketMobileCard/)
    // The spoke sections are no longer hidden below md.
    expect(source).not.toMatch(/hidden space-y-10 md:block/)
    // C41/C42 (7 Dec 2026): the # column stays on phones, a narrow 28px, before the pair column starts every narrower row at the edge.
    expect(source).toMatch(/COLLATERAL_TABLE_LAYOUT\.cell\.index/)
    expect(source).toMatch(/index: \{ kind: "index", phonePx: 28 \}/)
  })
})

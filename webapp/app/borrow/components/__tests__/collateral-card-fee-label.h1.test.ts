import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

describe("collateral table labels the LP fee as Fee APY, not APY (H1)", () => {
  it("the fee column (desktop and phone share the table) reads Fee APY, its 24h window left to the hero (F17)", () => {
    const source = readFileSync(resolve(__dirname, "../collateral-pools-table.tsx"), "utf8")
    const table = source.slice(source.indexOf("function CollateralDesktopTable"))
    // The column is the pool's LP trading fee (formatApy of the fee band), not a yield APY.
    expect(table).toMatch(/sortHeader\(\s*"apy",\s*t\("Fee APY"\),/)
    expect(table).not.toContain('t("Fee APY (24h)")')
    expect(table).not.toContain('t("APY")')
  })
})

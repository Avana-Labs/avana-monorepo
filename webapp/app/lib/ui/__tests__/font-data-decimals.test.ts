import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { STAT_VALUE_CLASS } from "@/app/lib/ui/stat-value-size"

describe("font-data decimal tracking", () => {
  it("P3-08: summary metrics use the shared stat value style, without the tight tracking that spaced decimals", () => {
    const tableTokens = readFileSync(resolve(__dirname, "../../ui/table-row-hover.ts"), "utf8")
    const metrics = readFileSync(resolve(__dirname, "../../../dashboard/dashboard-metric-section.tsx"), "utf8")
    expect(tableTokens).toMatch(/TABLE_CELL_NUMERIC[^\n]*tabular-nums/)
    expect(metrics).toMatch(/STAT_VALUE_CLASS/)
    expect(STAT_VALUE_CLASS).toMatch(/tabular-nums/)
    expect(STAT_VALUE_CLASS).not.toMatch(/tracking-\[-0\.04em\]/)
    expect(metrics).not.toMatch(/tracking-\[-0\.04em\]/)
  })

  it("P3-08: tabular-nums uses proportional lining figures so commas/decimals stay tight", () => {
    const globals = readFileSync(resolve(__dirname, "../../../globals.css"), "utf8")
    expect(globals).toMatch(/\.tabular-nums\s*\{[^}]*font-variant-numeric:\s*lining-nums proportional-nums/s)
    expect(globals).toMatch(/\.tabular-nums\s*\{[^}]*white-space:\s*nowrap/s)
  })
})

describe("Chinese text", () => {
  it("takes Windows' own screen font after Diatype, in Chinese alone (Japanese draws the same characters its own way)", () => {
    const globals = readFileSync(resolve(__dirname, "../../../globals.css"), "utf8")
    expect(globals).toMatch(/:root:lang\(zh\) \{\s*--font-body: var\(--font-diatype-variable\), "Microsoft YaHei";/)
    expect(globals.match(/YaHei"/g)).toHaveLength(1)
  })
})

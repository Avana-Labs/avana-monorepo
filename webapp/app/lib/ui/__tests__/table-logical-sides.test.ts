import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const APP = resolve(__dirname, "../../..")

/**
 * The shared table pieces and the Portfolio, Earn, Borrow and Loop tables built from them. Each names its sides
 * logically (ps/pe, ms/me, start/end, text-start/end, border-s/e, rounded-s/e), so a right-to-left page mirrors the
 * whole table: header labels over their cells, the columns under the summary strip's.
 */
const TABLE_FILES = [
  "lib/ui/table-row-hover.ts",
  "lib/ui/type-scale.ts",
  "components/asset-cell.tsx",
  "components/market-table-primitives.tsx",
  "components/row-more-menu.tsx",
  "components/row-action-content.tsx",
  "portfolio-2/list-primitives.tsx",
  "portfolio-2/tabs/account-table.tsx",
  "portfolio-2/tabs/lp-table.tsx",
  "portfolio-2/tabs/pool-rows.tsx",
  "portfolio-2/tabs/tab-loading.tsx",
  "portfolio-2/tabs/phone-list.tsx",
  "portfolio-2/tabs/group-primitives.tsx",
  "portfolio-2/tabs/wallet-tab.tsx",
  "portfolio-2/tabs/earn-tab.tsx",
  "portfolio-2/tabs/borrow-tab.tsx",
  "portfolio-2/tabs/loop-tab.tsx",
  "earn/components/lend-asset-spokes.tsx",
  "borrow/components/borrowable-assets-table.tsx",
  "borrow/components/collateral-pools-table.tsx",
  "leverage/components/explore-loops-markets-table.tsx",
] as const

/** Physical sides kept on purpose, per file. */
const KEPT: Partial<Record<(typeof TABLE_FILES)[number], readonly string[]>> = {
  // A browser centres a <th> under text-align's initial value ("start"), so the header row names both sides.
  "lib/ui/table-row-hover.ts": ["text-left"],
  // The scroll arrows scroll the table left and right, and their fade sits on the side they scroll to.
  "components/market-table-primitives.tsx": ["right-0", "rounded-r-lg", "pl-1", "pr-3", "before:right-full"],
  // The usage bar is a scale from 0 at the left, as every bar and chart in the app.
  "portfolio-2/tabs/lp-table.tsx": ["right-0", "left-0", "-ml-px", "ml-auto"],
  "portfolio-2/tabs/phone-list.tsx": ["-ml-px"],
}

const SIDE = String.raw`(?:pl|pr|ml|mr|left|right|border-l|border-r|rounded-l|rounded-r|rounded-tl|rounded-tr|rounded-bl|rounded-br|scroll-pl|scroll-pr|scroll-ml|scroll-mr)`
const PHYSICAL = new RegExp(String.raw`^(?:[^\s:]+:)*!?-?(?:${SIDE}-\S+|text-left|text-right|border-l|border-r|float-left|float-right)$`)

function classTokens(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1")
  const strings = code.match(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g) ?? []
  return strings.flatMap((literal) => literal.slice(1, -1).split(/[\s${}]+/)).filter(Boolean)
}

function physicalTokens(file: (typeof TABLE_FILES)[number]): string[] {
  const kept = new Set(KEPT[file] ?? [])
  const tokens = classTokens(readFileSync(resolve(APP, file), "utf8"))
  // A side named only for one direction (`rtl:text-right`) is that direction's own choice.
  return [...new Set(tokens.filter((token) => PHYSICAL.test(token) && !/(^|:)(rtl|ltr):/.test(token) && !kept.has(token)))]
}

describe("tables name their sides logically", () => {
  it.each(TABLE_FILES)("%s has no left or right class", (file) => {
    expect(physicalTokens(file)).toEqual([])
  })

  it("the header strip's labels start at the reading side in both directions", () => {
    const source = readFileSync(resolve(APP, "lib/ui/table-row-hover.ts"), "utf8")
    expect(source).toMatch(/"h-\[34px\] text-left rtl:text-right /)
  })

  it("a figure in a right-to-left cell takes its cell's side, not its own digits' left", () => {
    const css = readFileSync(resolve(APP, "globals.css"), "utf8")
    expect(css).toMatch(/:where\(\[dir="rtl"\]\) :where\(\.tabular-nums, \.font-data\) \{\s*text-align: -webkit-match-parent;/)
    expect(css).toMatch(/@supports \(text-align: match-parent\)/)
  })

  it("catches a physical class", () => {
    expect(classTokens(`cn("py-2 pl-6 max-sm:pr-3 text-right", 'ms-2 sm:-ml-2')`).filter((token) => PHYSICAL.test(token))).toEqual([
      "pl-6",
      "max-sm:pr-3",
      "text-right",
      "sm:-ml-2",
    ])
  })
})

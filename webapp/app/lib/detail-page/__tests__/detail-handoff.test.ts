import { afterEach, describe, expect, it } from "vitest"
import {
  clearDetailHandoffs,
  DETAIL_HANDOFF_LIMIT,
  readDetailHandoff,
  writeDetailHandoff,
  type DetailHandoff,
} from "@/app/lib/detail-page/detail-handoff"

function entry(href: string, title: string): DetailHandoff {
  return { href, title, subtitle: "GHO", icons: [{ label: "GHO", url: "/icons/gho.png" }], figure: "$1.20M" }
}

afterEach(clearDetailHandoffs)

// T3 (3 Dec 2026): what a list row shows is handed to its detail page's loading shell, kept per page.
describe("detail hand-over", () => {
  it("keeps each page's entry under its own key", () => {
    writeDetailHandoff("lend-markets-gho", entry("/lend/markets/gho", "Gho Token"))
    writeDetailHandoff("lend-markets-usdc", entry("/lend/markets/usdc", "USD Coin"))
    expect(readDetailHandoff("lend-markets-gho")?.title).toBe("Gho Token")
    expect(readDetailHandoff("lend-markets-usdc")?.title).toBe("USD Coin")
    expect(readDetailHandoff("lend-markets-weth")).toBeNull()
  })

  it("lets a row's press replace an entry, and a page's own write keep a row's", () => {
    writeDetailHandoff("loop-markets-a", entry("/loop/markets/a", "Row title"))
    writeDetailHandoff("loop-markets-a", entry("/loop/markets/a", "Page title"), { replace: false })
    expect(readDetailHandoff("loop-markets-a")?.title).toBe("Row title")
    writeDetailHandoff("loop-markets-a", entry("/loop/markets/a", "Pressed again"))
    expect(readDetailHandoff("loop-markets-a")?.title).toBe("Pressed again")
    writeDetailHandoff("loop-markets-b", entry("/loop/markets/b", "Page title"), { replace: false })
    expect(readDetailHandoff("loop-markets-b")?.title).toBe("Page title")
  })

  it("keeps a copy, so a row that changes after the press does not change the entry", () => {
    const source = entry("/borrow/assets/usdc", "USD Coin")
    writeDetailHandoff("borrow-assets-usdc", source)
    source.title = "Changed"
    const [icon] = source.icons
    if (icon) icon.label = "XXX"
    expect(readDetailHandoff("borrow-assets-usdc")).toEqual(entry("/borrow/assets/usdc", "USD Coin"))
  })

  it("ignores an empty key", () => {
    writeDetailHandoff("", entry("/", "Nothing"))
    expect(readDetailHandoff("")).toBeNull()
  })

  it("drops the oldest entry past its limit, a re-pressed one counting as new", () => {
    for (let index = 0; index < DETAIL_HANDOFF_LIMIT; index += 1) {
      writeDetailHandoff(`key-${index}`, entry(`/lend/markets/${index}`, `Market ${index}`))
    }
    // Pressed again: now the newest, so key-1 is the oldest.
    writeDetailHandoff("key-0", entry("/lend/markets/0", "Market 0"))
    writeDetailHandoff("key-new", entry("/lend/markets/new", "New market"))
    expect(readDetailHandoff("key-0")?.title).toBe("Market 0")
    expect(readDetailHandoff("key-1")).toBeNull()
    expect(readDetailHandoff("key-new")?.title).toBe("New market")
  })
})

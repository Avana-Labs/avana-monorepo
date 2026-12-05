import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { HeroLinks } from "@/app/borrow/_detail/ui/DetailHeroLayout"
import { dexLinksFor } from "@/app/lib/detail-page/dex-links"

const POOL_ID = `0x${"cd".repeat(32)}`
const EXPLORER = "https://etherscan.io/address/0x0000000000000000000000000000000000000001"

function openMenu() {
  const trigger = screen.getByRole("button", { name: "Website" })
  act(() => {
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "Enter" })
  })
}

function renderLinks(dex: ReturnType<typeof dexLinksFor>, explorerHref: string | null = EXPLORER) {
  const onWebsite = vi.fn()
  render(
    <HeroLinks xLabel="X" onWebsite={onWebsite} onX={vi.fn()} onShare={vi.fn()} dex={dex} explorerHref={explorerHref} />,
  )
  return { onWebsite }
}

afterEach(cleanup)

// UX21 (Josue, 5 Dec): on an LP page the globe opens a menu: the pool on its DEX, the DEX's website, the explorer.
describe("the LP pages' globe menu", () => {
  it("lists the pool on its DEX, the DEX's website and the explorer, each opening a new tab", () => {
    renderLinks(dexLinksFor({ venue: "Uniswap v4", chainLabel: "Ethereum", poolKey: POOL_ID, realNetwork: true }))
    openMenu()
    const menu = screen.getByTestId("hero-dex-menu")
    const links = Array.from(menu.querySelectorAll("a")).map((a) => [a.textContent, a.getAttribute("href"), a.target])
    expect(links).toEqual([
      ["Pool on {dex}".replace("{dex}", "Uniswap"), `https://app.uniswap.org/explore/pools/ethereum/${POOL_ID}`, "_blank"],
      ["{dex} website".replace("{dex}", "Uniswap"), "https://uniswap.org", "_blank"],
      ["View on explorer", EXPLORER, "_blank"],
    ])
    expect(menu.querySelector("img")?.getAttribute("src")).toContain("uni")
  })

  it("names the pools list when the pool is not on the real DEX, and leaves out a missing explorer", () => {
    renderLinks(dexLinksFor({ venue: "Uniswap v3", chainLabel: "Ethereum", realNetwork: false }), null)
    openMenu()
    const menu = screen.getByTestId("hero-dex-menu")
    expect(Array.from(menu.querySelectorAll("a")).map((a) => a.textContent)).toEqual([
      "Pools on Uniswap",
      "Uniswap website",
    ])
  })

  it("keeps the plain globe button on a token page, with no DEX", () => {
    const { onWebsite } = renderLinks(null)
    fireEvent.click(screen.getByRole("button", { name: "Website" }))
    expect(onWebsite).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId("hero-dex-menu")).toBeNull()
  })

  it("draws the menu's trigger in the same round box as the other links, so the row does not move", () => {
    renderLinks(dexLinksFor({ venue: "Uniswap v4", chainLabel: "Ethereum", realNetwork: true }))
    const [globe, x] = screen.getAllByRole("button")
    expect(globe!.className).toBe(x!.className)
  })
})

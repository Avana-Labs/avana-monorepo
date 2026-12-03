import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const navigation = vi.hoisted(() => ({ pathname: "/lend/markets/x" }))

vi.mock("next/navigation", () => ({ usePathname: () => navigation.pathname }))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { RouteContentSkeleton } from "@/app/components/loading-states"

afterEach(cleanup)

// G-06 (anvil-qa): the detail pages' loading shell differed from the loaded page (sidebar 12-28px off, chart 616x192
// instead of 680x310), so the list -> detail morph jumped when it ended. The shell now draws the loaded page's boxes:
// MarketHeroChart's card and the sidebars' own top offsets.
describe("detail page loading shell", () => {
  it.each([
    ["/lend/markets/chain-1-gho", "mt-9", "mb-12"],
    ["/borrow/markets/pool-1", "mt-6", "mb-12"],
    ["/borrow/assets/usdc", "mt-6", "mb-12"],
    ["/loop/markets/usdc-gho", "mt-6", "mb-8"],
  ])("%s: the loaded page's hero and sidebar boxes", (pathname, sidebarTop, heroBottom) => {
    navigation.pathname = pathname
    const { container, getByTestId } = render(<RouteContentSkeleton />)

    // The hero: a pt-4 card, the figure over the chart's top-left, a 310px chart (MarketHeroChart height={310}).
    const hero = getByTestId("detail-hero-skeleton")
    expect(hero.className).toContain(heroBottom)
    expect(getByTestId("detail-hero-chart-skeleton").className).toContain("h-[310px]")
    expect(hero.querySelector(".absolute.left-0.top-0")).not.toBeNull()

    // The action panel starts where the page's sidebar does.
    expect(container.querySelector('[aria-busy="true"].' + sidebarTop.replace(":", "\\:"))).not.toBeNull()

    // The identity row: no gap between the title and the contract line under it.
    expect(container.querySelector(".space-y-2\\.5")).toBeNull()
  })
})

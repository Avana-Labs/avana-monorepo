import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const navigation = vi.hoisted(() => ({ pathname: "/earn/assets/x" }))

vi.mock("next/navigation", () => ({ usePathname: () => navigation.pathname }))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { RouteContentSkeleton } from "@/app/components/loading-states"
import { useMorphSource } from "@/app/components/morph"

afterEach(cleanup)

// The detail pages' loading shell is the page's own layout with grey bars for the values (QA, 2 Dec 2026: the shell
// had two bars for the breadcrumb, no network pill or venue line, no Swap tab, one bar for the Loop panel and a sine
// wave for the chart, so the page moved when it replaced the shell). The boxes themselves are compared with the
// page's parts in app/borrow/_detail/ui/__tests__/detail-shell-parity.test.tsx.
describe("detail page loading shell", () => {
  it.each<[string, string, string, string, string, string[]]>([
    ["/earn/assets/chain-1-gho", "lend-market-detail-skeleton", "mt-0", "mb-12", "Earn", ["Deposit", "Withdraw", "Swap"]],
    [
      "/borrow/collateral/pool-1",
      "borrow-pool-detail-skeleton",
      "mt-0",
      "mb-12",
      "Borrow",
      ["Pledge", "Remove", "Increase", "Collect"],
    ],
    ["/borrow/assets/usdc", "borrow-asset-detail-skeleton", "mt-0", "mb-12", "Borrow", ["Borrow", "Repay", "Swap"]],
    [
      "/loop/markets/usdc-gho",
      "loop-market-detail-skeleton",
      "mt-0",
      // L10: About right under the chart, as on the other detail pages.
      "mb-12",
      "Loop",
      ["Loop", "Deleverage", "Close", "Swap"],
    ],
  ])("%s: the page's layout, tabs and chart frame", (pathname, testId, railTop, heroBottom, crumb, tabs) => {
    navigation.pathname = pathname
    const { getByTestId } = render(<RouteContentSkeleton />)
    const shell = getByTestId(testId)

    // The detail client's own wrappers, and nothing in the picture can be focused or clicked.
    expect(shell.tagName).toBe("MAIN")
    expect(shell.className).toBe("pb-24 pt-6 md:pb-12 md:pt-10")
    expect(shell.closest("[inert]")).not.toBeNull()
    expect(shell.closest('[aria-hidden="true"]')).not.toBeNull()
    // M5 put the breadcrumb on a row with the page's round links: the row holds the 16px gap, the nav truncates.
    expect(shell.querySelector("nav")?.className).toBe(
      "flex min-w-0 items-center gap-1.5 text-[15px] text-muted-foreground md:text-[16px]",
    )
    expect(shell.querySelector("nav")?.parentElement?.className).toBe("mb-4 flex items-center justify-between gap-3")
    expect(shell.querySelector("nav")?.textContent).toContain(crumb)

    // The hero: its section margin, the chart card, a 310px chart frame (no sine wave), the pills and the switch.
    const hero = getByTestId("detail-hero-skeleton")
    expect(hero.className).toContain(heroBottom)
    expect(getByTestId("detail-hero-chart-skeleton").className).toBe("pt-4")
    expect((shell.querySelector("[data-hero-chart-slot]") as HTMLElement).style.minHeight).toBe("310px")
    expect(getByTestId("hero-chart-frame-skeleton").style.height).toBe("310px")
    expect(shell.querySelector('[data-testid="chart-skeleton"]')).toBeNull()
    expect(within(hero).getByRole("tablist", { name: "Time range", hidden: true })).toBeTruthy()
    // The page's first chart tab: a Borrow asset page leads with its Spoke's borrows, as AssetHero does; a pool page
    // with its pledged collateral, as PoolHero does.
    const firstTab = pathname.startsWith("/borrow/assets/")
      ? "Borrowed"
      : pathname.startsWith("/borrow/collateral/")
        ? "Pledged"
        : "Deposited"
    expect(within(hero).getByText(firstTab)).toBeTruthy()

    // The identity row is one chip tall, as the page's is (C13), so the panel and chart do not move (QA window,
    // 2 Dec 2026: they sat 19px low when the shell's line was shorter than the page's).
    const identityRow = getByTestId("detail-contract-line-skeleton")
    expect(identityRow.className).toMatch(/\bmin-h-6\b/)
    for (const chip of Array.from(identityRow.children)) expect(chip.className).toMatch(/\bh-6\b/)

    // The sidebar: the page's tabs, Swap included, on the title's divider line as the page's rail is (UX18).
    const sidebar = getByTestId("detail-sidebar-skeleton")
    expect(within(sidebar).getAllByRole("tab", { hidden: true }).map((tab) => tab.textContent)).toEqual(tabs)
    expect(sidebar.querySelector(`.${railTop}`)).not.toBeNull()
    expect(within(sidebar).getAllByTestId("action-amount-card").length).toBeGreaterThan(0)
  })

  // C32 (Josue, 7 Dec 2026): the shell drew a leverage ruler that then went. S7-103: the form now always shows its
  // ruler, so the shell draws it too, at rest, and nothing appears or goes when the form takes over.
  it("draws Loop's panel with its two cards and the leverage ruler, and no stats strip under the chart", () => {
    navigation.pathname = "/loop/markets/eth-usdt--usdt"
    const { getByTestId } = render(<RouteContentSkeleton />)
    const sidebar = getByTestId("detail-sidebar-skeleton")
    expect(within(sidebar).getAllByTestId("action-amount-card")).toHaveLength(2)
    expect(within(sidebar).getByText("Collateral")).toBeTruthy()
    expect(within(sidebar).getByText("Debt")).toBeTruthy()
    expect(within(sidebar).getByText("Your leverage")).toBeTruthy()
    // L10: the figures moved to Key Statistics after About: four top figures, then the card's Fees and Collateral pool
    // groups (the debt has had its own section under it since 22 Dec).
    const page = getByTestId("loop-market-detail-skeleton")
    expect(page.querySelectorAll("section.mb-12 article")).toHaveLength(0)
    const card = page.querySelector("h3")!.closest("section")!.parentElement!
    expect(card.previousElementSibling!.querySelectorAll("article")).toHaveLength(4)
    expect(card.querySelectorAll("h3")).toHaveLength(2)
  })
})

function PressableRow({ href }: { href: string }) {
  const morph = useMorphSource({
    href,
    title: "Gho Token",
    subtitle: "GHO",
    icons: [{ label: "GHO", url: null }],
    figure: "$1.20M",
  })
  return <button type="button" data-testid="row" {...morph.handlers} />
}

describe("detail page loading shell after a row is pressed", () => {
  it("draws the row's title, icon and figure where the page draws its own", () => {
    navigation.pathname = "/earn"
    const { unmount } = render(<PressableRow href="/earn/assets/gho-pressed" />)
    fireEvent.pointerDown(screen.getByTestId("row"))
    unmount()

    navigation.pathname = "/earn/assets/gho-pressed"
    const { getByTestId } = render(<RouteContentSkeleton />)
    const shell = getByTestId("lend-market-detail-skeleton")
    expect(shell.querySelector("h1")?.textContent).toBe("Gho Token")
    expect(shell.querySelector("nav")?.textContent).toContain("Gho Token")
    expect(within(shell).getByText("$1.20M")).toBeTruthy()
    expect(within(shell).getAllByRole("img", { name: "GHO", hidden: true }).length).toBeGreaterThan(0)
  })
})

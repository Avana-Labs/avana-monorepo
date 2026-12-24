import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const navigation = vi.hoisted(() => ({ pathname: "/earn/assets/x" }))
const network = vi.hoisted(() => ({ mode: "sandbox" as string | null }))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useNetworkMode: () => network.mode,
  useIsSandbox: () => network.mode === "sandbox",
}))
vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key, language: "en" }) }))
// The info icons are no part of the boxes compared here.
vi.mock("@/app/components/action-page/action-metric-help", () => ({ ActionMetricHelp: () => null }))

import { RouteContentSkeleton } from "@/app/components/loading-states"
import { FlatStatsGrid } from "@/app/borrow/_detail/pool-sections/QuickStatsGrid"
import { KEY_STATS_HERO_GRID_CLASS, KeyStatsHeroRow } from "@/app/borrow/_detail/pool-sections/KeyStatisticsPanel"
import { poolLearnLinks } from "@/app/lib/detail-page/learn-links"
import { DetailAboutPlaceholder, StatsGridPlaceholder } from "../DetailShellParts"

afterEach(() => {
  cleanup()
  network.mode = "sandbox"
})

const words = (element: Element | null | undefined) => (element?.getAttribute("class") ?? "").split(/\s+/).filter(Boolean)

/** A shell's route, rendered, and the page's Key statistics figures in it. */
function shell(pathname: string, testId: string) {
  navigation.pathname = pathname
  const root = render(<RouteContentSkeleton />).getByTestId(testId)
  const statistics = screen.getByText("Key statistics").closest("section")!
  return { root, articles: Array.from(statistics.querySelectorAll("article")) }
}

// fdbac383 (23 Dec 2026): the detail shells matched their pages' boxes, so nothing moves when the page replaces them.
describe("detail shells' Key statistics match the page", () => {
  it("draws the green risk-premium line's box under Supply APY on an Earn page and under Borrow APY on a Borrow asset page", () => {
    // Earn: Price, Available Liquidity, Supply APY (+ premium), Deposit capacity.
    const lend = shell("/earn/assets/chain-1-gho", "lend-market-detail-skeleton")
    expect(lend.articles).toHaveLength(4)
    expect(lend.articles.map((article) => article.children.length)).toEqual([2, 2, 3, 2])
    cleanup()
    // Borrow asset: Available Liquidity, Borrow APY (+ premium), Borrow capacity.
    const asset = shell("/borrow/assets/usdc", "borrow-asset-detail-skeleton")
    expect(asset.articles.map((article) => article.children.length)).toEqual([2, 3, 2])
  })

  it("draws that line as the page's 13px line, without the page's green", () => {
    const stats = ["Price", "Available Liquidity", "Supply APY", "Deposit capacity"].map((label, index) => ({
      id: `s${index}`,
      label,
      value: "1%",
      ...(index === 2 ? { riskPremiumLabel: "+0.50%" } : {}),
    }))
    const page = render(<FlatStatsGrid stats={stats} columns={4} />).getByTestId("risk-premium-label")
    const placeholder = render(<StatsGridPlaceholder count={4} columns={4} premiumAt={2} />).container.firstElementChild!
    const line = placeholder.children[2]!.children[2]!
    expect(words(line)).toEqual(words(page).filter((name) => name !== "text-success"))
    // Only the premium's figure has the line.
    expect(Array.from(placeholder.children).map((article) => article.children.length)).toEqual([2, 2, 3, 2])
  })

  it("draws a Loop page's top figures in the page's boxes: a 20px label line and the figure's 28px line", () => {
    const page = render(
      <KeyStatsHeroRow stats={["Net APY", "TVL", "Max leverage", "Borrow APY"].map((label, index) => ({ id: `k${index}`, label, value: "$1.20M" }))} />,
    ).getByTestId("key-stats-hero")
    const placeholder = render(
      <DetailAboutPlaceholder statistics={{ count: 4, titleClassName: "title", cardGroups: [3, 3] }} />,
    ).container.querySelector(`[class="${KEY_STATS_HERO_GRID_CLASS}"]`)!
    const [pageFigure, shellFigure] = [page, placeholder].map((grid) => grid.firstElementChild!)
    // The figure's box, class for class (the 20px size after STAT_VALUE_CLASS drops its leading-none, as the page's).
    expect(shellFigure.children[1]!.className).toBe(pageFigure.children[1]!.className)
    expect(words(shellFigure.children[1])).not.toContain("leading-none")
    // The label line holds the page's 20px text and info icon, not the bar's 14px.
    expect(words(shellFigure.children[0])).toEqual(expect.arrayContaining([...words(pageFigure.children[0]), "min-h-5"]))
  })
})

describe("detail shells' About text matches the page", () => {
  /** The About text's lines: those a phone shows and those from sm up. */
  function aboutLines(pathname: string, testId: string) {
    navigation.pathname = pathname
    const root = render(<RouteContentSkeleton />).getByTestId(testId)
    const text = root.querySelector('[class*="leading-[1.6]"]')!
    const lines = Array.from(text.children)
    cleanup()
    return {
      wide: lines.filter((line) => !words(line).includes("sm:hidden")).length,
      phone: lines.filter((line) => !words(line).includes("hidden")).length,
      showMore: lines.filter((line) => words(line).includes("sm:hidden")).length,
    }
  }

  it.each([
    ["/earn/assets/chain-1-gho", "lend-market-detail-skeleton", 5],
    ["/borrow/assets/usdc", "borrow-asset-detail-skeleton", 5],
    ["/borrow/collateral/pool-1", "borrow-pool-detail-skeleton", 6],
    ["/loop/markets/usdc-gho", "loop-market-detail-skeleton", 6],
  ])("%s: the whole text from sm up, four lines and a Show more line on a phone", (pathname, testId, wide) => {
    // Token pages run about 5 lines, pool and Loop pages about 6 (about 500 characters); a phone folds after four.
    expect(aboutLines(pathname, testId)).toEqual({ wide, phone: 5, showMore: 1 })
  })
})

describe("detail shells' round links match the page", () => {
  const linkSlots = (pathname: string, testId: string) => {
    navigation.pathname = pathname
    const root = render(<RouteContentSkeleton />).getByTestId(testId).parentElement!
    const count = root.querySelector('[data-frame="links"]')!.querySelectorAll('[data-testid^="hero-link-"]').length
    cleanup()
    return count
  }

  it("draws a testnet pool page's two links (X, DeFiLlama; no DEX page), and three elsewhere", () => {
    network.mode = "ethereum-sepolia"
    const testnetPool = poolLearnLinks({ venue: "Uniswap v3", chainLabel: "Ethereum", realNetwork: false, testnet: true, symbols: ["WETH", "USDC"] })
    expect(testnetPool).toHaveLength(2)
    expect(linkSlots("/borrow/collateral/unknown-pool", "borrow-pool-detail-skeleton")).toBe(testnetPool.length)
    expect(linkSlots("/earn/assets/unknown-asset", "lend-market-detail-skeleton")).toBe(3)
    network.mode = "sandbox"
    expect(linkSlots("/borrow/collateral/unknown-pool", "borrow-pool-detail-skeleton")).toBe(3)
  })
})

import type { ComponentProps, ReactElement } from "react"
import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { LendMarketDetail } from "@/app/lib/lend-detail"
import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { STAT_LABEL_CLASS } from "@/app/lib/ui/type-scale"
import {
  KEY_STATS_CARD_CLASS,
  KEY_STATS_HERO_GRID_CLASS,
  KEY_STATS_ROW_CLASS,
} from "@/app/borrow/_detail/pool-sections/KeyStatisticsPanel"
import { cn } from "@/lib/utils"
import type { AssetDetail, PoolDetail } from "@/app/lib/borrow-detail"

const navigation = vi.hoisted(() => ({ pathname: "/loop/markets/eth-usdt--usdt" }))
// The pages run on the Sandbox by default; a chain network adds the contract's address chip.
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
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))
// The actions are not part of the frame being compared; stand-ins keep their sessions out of the test.
vi.mock("@/app/components/action-page/responsive-lend-action", () => ({ ResponsiveLendAction: () => <div /> }))
vi.mock("@/app/components/action-page/responsive-loop-action", () => ({ ResponsiveLoopAction: () => <div /> }))

import { RouteContentSkeleton } from "@/app/components/loading-states"
import { LendHeroIdentity } from "@/app/earn/_detail/market-sections/LendHero"
import { MarketHeroIdentity } from "@/app/loop/_detail/market-sections/MarketHero"
import { PoolHeroIdentity } from "@/app/borrow/_detail/pool-sections/PoolHero"
import { AssetHeroIdentity } from "@/app/borrow/_detail/asset-sections/AssetHero"
import { HeroContractLine } from "@/app/components/hero-contract-line"
import type { DetailProduct } from "../DetailPageFrame"
import { HERO_TITLE_CLASS, HERO_TITLE_PHONE_TAG_CLASS, HeroTitlePhoneTag, HeroTwoPartTitle } from "../DetailHeroLayout"
import { MarketHeroChart } from "@/app/components/charts/market-hero-chart"
import { buildHeroAreaGeometry, HeroAreaChart } from "@/app/components/charts/hero-area-chart"
import { CHART_RANGE_OPTIONS, type ChartFeed } from "@/app/components/charts/types"
import { FlatStatsGrid } from "@/app/borrow/_detail/pool-sections/QuickStatsGrid"
import { AboutCard } from "@/app/borrow/_detail/pool-sections/AboutCard"
import { AboutNewsSection } from "@/app/borrow/_detail/ui/AboutNewsSection"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { LoopLoadingPanel } from "@/app/components/action-page/action-session-loading"
import { TransactAccessContext } from "@/app/lib/transact-access"
import { LendSidebar } from "@/app/earn/_detail/sidebars/LendSidebar"
import { MarketSidebar } from "@/app/loop/_detail/sidebars/MarketSidebar"
import {
  chartGridlineYs,
  DetailAboutPlaceholder,
  HeroChartPlaceholder,
  HeroContractLinePlaceholder,
  SHORT_ADDRESS_SHAPE_CLASS,
  StatsGridPlaceholder,
} from "../DetailShellParts"
import { LendSidebarShell, LoopSidebarShell, SidebarShellPanel } from "@/app/borrow/_detail/sidebars/SidebarShell"

afterEach(() => {
  cleanup()
  network.mode = "sandbox"
})

// The loading shell must be the loaded page's layout box for box (QA, 2 Dec 2026). Each copy in the shell is rendered
// here beside the part it stands in for, and their classes compared: a change to the page fails here until the shell
// follows.

const contract = {
  address: "0x52e6aA0000000000000000000000000000071Ca1",
  explorerHref: "https://etherscan.io/address/0x52e6aA0000000000000000000000000000071Ca1",
}
/** A Sandbox market's contract: its simulated address, with no explorer link (dcea3d3). */
const simulated = { address: "0xF3B9317EF3B9317EF3B9317EF3B9317EF3B9317E", explorerHref: null }
const visual = (symbol: string) => ({ symbol, shortLabel: symbol, iconUrl: null, textClass: "", bgClass: "" })

const loopDetail = {
  id: "eth-usdt--usdt",
  market: { pairLabel: "ETH / USDT", debt: { symbol: "USDT" }, token0: { symbol: "ETH" }, token1: { symbol: "USDT" } },
  hero: {
    name: "ETH / USDT",
    chain: "Ethereum",
    venue: "Sandbox Loop",
    feeTier: "",
    explorerUrl: null,
    contract: simulated,
    visuals: [visual("ETH"), visual("USDT")],
  },
  pool: null,
} as unknown as LoopMarketDetail

const lendDetail = {
  id: "gho",
  row: { marketId: "gho", hubLabel: "Avana Earn", asset: { symbol: "GHO" } },
  hero: {
    name: "Gho Token",
    symbol: "GHO",
    chain: "Ethereum",
    venue: "Avana",
    contract: simulated,
    explorerUrl: null,
    visual: visual("GHO"),
  },
} as unknown as LendMarketDetail

const poolDetail = {
  id: "weth-usdt",
  row: { spokeLabel: "Blue-chip", dexLabel: "Uniswap v3", visuals: [visual("WETH"), visual("USDT")] },
  hero: {
    name: "WETH / USDT",
    chain: "Ethereum",
    venue: "Uniswap v3 Blue-Chip · 0.30%",
    marketLabel: "Uniswap v3 Blue-Chip",
    feeTier: "0.30%",
    contract: simulated,
    explorerUrl: null,
    xUrl: null,
    visuals: [visual("WETH"), visual("USDT")],
  },
} as unknown as PoolDetail

const assetDetail = {
  id: "usdc",
  row: { id: "usdc", contextLabel: "", spokeLabel: "spoke-1", spokeId: "spoke-1" },
  hero: {
    name: "USD Coin",
    symbol: "USDC",
    chain: "Ethereum",
    contract: simulated,
    websiteUrl: null,
    xUrl: null,
    visual: visual("USDC"),
  },
} as unknown as AssetDetail

/** The identity row's boxes: the frame, the title row, the contract line and its address slot, the round links. */
function identityFrame(header: Element) {
  const row = header.firstElementChild!
  const [identity, links] = Array.from(row.children)
  const [icons, text] = Array.from(identity.children)
  const [titleRow, contractLine] = Array.from(text.children)
  return {
    header: header.className,
    row: row.className,
    identity: identity.className,
    icons: icons.className,
    iconBox: icons.firstElementChild!.className.includes("-space-x-2.5")
      ? icons.firstElementChild!.className
      : "size-12",
    text: text.className,
    titleRow: titleRow.className,
    title: titleRow.querySelector("h1, [data-shell-title]")!.className,
    subtitle: titleRow.children.length > 1 ? titleRow.children[1]!.className : null,
    contractLine: contractLine.className,
    lead: contractLine.firstElementChild!.className,
    // The identity row's chips (network, venue, fee, address): each one chip tall, in the same places.
    chips: Array.from(contractLine.children).map((chip) => chip.className),
    links: links.className,
    linkButtons: Array.from(links.querySelectorAll("button")).map((button) => button.className),
    linkIcons: Array.from(links.querySelectorAll("button > svg")).map((icon) => icon.getAttribute("class")),
  }
}

function shellHeader(pathname: string, testId: string) {
  navigation.pathname = pathname
  const { getByTestId } = render(<RouteContentSkeleton />)
  return getByTestId(testId).querySelector("header")!
}

describe("detail shell identity row", () => {
  it.each<[string, string, ReactElement]>([
    [
      "/loop/markets/eth-usdt--usdt",
      "loop-market-detail-skeleton",
      <MarketHeroIdentity key="loop" detail={loopDetail} className="pb-0" />,
    ],
    [
      "/earn/assets/gho",
      "lend-market-detail-skeleton",
      <LendHeroIdentity key="lend" detail={lendDetail} className="pb-0" />,
    ],
    [
      "/borrow/collateral/weth-usdt",
      "borrow-pool-detail-skeleton",
      <PoolHeroIdentity key="pool" detail={poolDetail} className="pb-0" />,
    ],
    [
      "/borrow/assets/usdc",
      "borrow-asset-detail-skeleton",
      <AssetHeroIdentity key="asset" detail={assetDetail} className="pb-0" />,
    ],
  ])("%s: the page's identity boxes", (pathname, testId, identity) => {
    navigation.pathname = pathname
    const page = render(identity)
    const pageFrame = identityFrame(page.container.querySelector("header")!)
    page.unmount()
    expect(identityFrame(shellHeader(pathname, testId))).toEqual(pageFrame)
  })
})

/** Which chips of a row start with a logo's 14px box (the network's and the venue's). */
function logoBoxes(row: Element) {
  return Array.from(row.children).map((chip) =>
    /\bsize-3\.5\b/.test(chip.firstElementChild?.getAttribute("class") ?? ""),
  )
}

describe("detail shell contract line", () => {
  // Each page's identity row as the Sandbox draws it (measured 3 Dec 2026, with the simulated address chip of dcea3d3),
  // beside the shell's row for that page: the same chips, the address chip without an explorer link.
  it.each<[DetailProduct, ComponentProps<typeof HeroContractLine>]>([
    // UX19: Lend and Loop show the network and the address; a Borrow pool adds its family.
    ["lend", { chainLabel: "Ethereum", contract: simulated }],
    ["asset", { venueLabel: null, chainLabel: "Ethereum", contract: simulated }],
    ["pool", { chainLabel: "Ethereum", venueLabel: "Uniswap v3 Blue-Chip", contract: simulated }],
    // C25: a phone's Loop row starts with the title's "Borrow GHO".
    [
      "loop",
      {
        chainLabel: "Ethereum",
        contract: simulated,
        lead: <HeroTitlePhoneTag title="USDC / GHO · Borrow GHO" />,
      },
    ],
  ])("%s: the identity row and every chip of it", (product, props) => {
    const page = render(<HeroContractLine {...props} />).container.firstElementChild!
    const shell = render(<HeroContractLinePlaceholder product={product} />).container.firstElementChild!
    expect(shell.className).toBe(page.className)
    expect(Array.from(shell.children).map((chip) => chip.className)).toEqual(
      Array.from(page.children).map((chip) => chip.className),
    )
    // The network chip (the row's first with a logo) names the network in the network's colour, as the page's does.
    const networkChip = (row: Element) => Array.from(row.children).find((chip) => chip.querySelector("img"))!
    expect(networkChip(shell).textContent).toBe(networkChip(page).textContent)
    expect(networkChip(shell).getAttribute("style")).toBe(networkChip(page).getAttribute("style"))
    // The network and venue chips start with their logo's box, the shell's where the page's do.
    expect(logoBoxes(shell)).toEqual(logoBoxes(page))
    // The address chip: the short address and the copy button, with no explorer link on the Sandbox.
    expect(shell.lastElementChild!.children).toHaveLength(page.lastElementChild!.children.length)
    expect(shell.lastElementChild!.children).toHaveLength(2)
  })

  it("adds the address chip, its copy button and its explorer link on a chain network", () => {
    network.mode = "ethereum-sepolia"
    const page = render(<HeroContractLine venueLabel="Avana Earn" chainLabel="Ethereum" contract={contract} />)
      .container.firstElementChild!
    const shell = render(<HeroContractLinePlaceholder product="lend" />).container.firstElementChild!
    // The chain network's colour is known before the data, as its name is.
    expect(shell.firstElementChild!.getAttribute("style")).toBe(page.firstElementChild!.getAttribute("style"))
    const address = (row: Element) => row.lastElementChild!
    expect(address(shell).className).toBe(address(page).className)
    expect(
      Array.from(address(shell).children).map((part) => /\bsize-5\b/.test(part.getAttribute("class") ?? "")),
    ).toEqual(Array.from(address(page).children).map((part) => /\bsize-5\b/.test(part.getAttribute("class") ?? "")))
    // The short address is laid out in the chip's own font, so the chip is the page's width.
    expect(address(shell).firstElementChild!.className).toBe(address(page).firstElementChild!.className)
    // Its shape is drawn by CSS, never written as text: a shell's zero address read as the market's own (B3).
    expect(address(shell).firstElementChild!.textContent).toBe("")
    expect(address(shell).querySelector(`.${SHORT_ADDRESS_SHAPE_CLASS}`)).not.toBeNull()
  })
})

const points = Array.from({ length: 8 }, (_, index) => ({
  time: Date.UTC(2026, 10, index + 1),
  value: 100 * (index + 1),
  label: `Nov ${index + 1}`,
}))
const feed: ChartFeed = {
  headlineValue: "$800",
  headlineDelta: "1%",
  deltaTone: "positive",
  valueFormat: "usd",
  rangeData: { "1D": points, "1W": points, "1M": points, "3M": points, "1Y": points, All: points },
}

/** MarketHeroChart's boxes: the figure over the chart, its change line, the chart slot, the pills and the switch. */
function chartFrame(root: Element) {
  const [balance, slot, footer] = Array.from(root.children)
  const [valueRow, deltaRow] = Array.from(balance!.children)
  // C26: the metric switch on the left, then the ranges on the right: a phone's pill (C19) and the sm-up pills.
  const [metrics, phoneRange, ranges] = Array.from(footer!.children)
  return {
    phoneRange: phoneRange!.className,
    phoneRangeOptions: phoneRange!.querySelectorAll("option").length,
    root: root.className,
    balance: balance!.className,
    valueRow: valueRow!.className,
    value: valueRow!.firstElementChild!.className,
    deltaRow: deltaRow!.className,
    deltaText: deltaRow!.querySelector(".tabular-nums")!.className,
    slot: slot!.className,
    slotMinHeight: (slot as HTMLElement).style.minHeight,
    footer: footer!.className,
    ranges: ranges!.className,
    rangeCount: ranges!.querySelectorAll("button").length,
    idleRange: ranges!.querySelector('button[aria-selected="false"]')!.className,
    metrics: metrics!.className,
    metricButtons: Array.from(metrics!.querySelectorAll("button")).map((button) => button.className),
  }
}

describe("detail shell chart", () => {
  it("draws MarketHeroChart's boxes as the detail heroes set it up", () => {
    const page = render(
      <MarketHeroChart
        feed={feed}
        defaultRange="1M"
        showEmptyRanges
        height={310}
        showMeta={false}
        metricTabs={["Deposited", "Borrowed", "Utilization"]}
        activeMetricTab="Deposited"
        onMetricTabChange={() => {}}
        balanceVariant="strong"
        balanceClassName="absolute left-0 top-0 z-10 -translate-y-0.5"
      />,
    ).container.firstElementChild!
    const shell = render(<HeroChartPlaceholder ranges={CHART_RANGE_OPTIONS} />).container.firstElementChild!
    expect(chartFrame(shell)).toEqual(chartFrame(page))
  })

  it("draws HeroAreaChart's frame and its gridlines at the chart's own heights", () => {
    const chart = render(<HeroAreaChart data={points} activeRange="1M" height={310} />).getByTestId("hero-area-chart")
    const shell = render(<HeroChartPlaceholder ranges={CHART_RANGE_OPTIONS} />).getByTestId("hero-chart-frame-skeleton")
    expect(shell.className).toBe(chart.className)
    expect(shell.style.height).toBe(chart.style.height)
    expect(chartGridlineYs(6)).toEqual(buildHeroAreaGeometry(points, 1000, 310).axisTicks.map((tick) => tick.y))
    expect(chartGridlineYs(5)).toEqual(buildHeroAreaGeometry(points, 600, 310).axisTicks.map((tick) => tick.y))
  })
})

describe("detail shell stats and About", () => {
  it("draws FlatStatsGrid's grid, cells, labels and values", () => {
    const stats = ["Borrow APY", "Max LTV", "Leverage"].map((label, index) => ({ id: `s${index}`, label, value: "1%" }))
    const page = render(<FlatStatsGrid stats={stats} columns={3} />).container.firstElementChild!.firstElementChild!
    const shell = render(<StatsGridPlaceholder count={3} />).container.firstElementChild!
    const cell = (grid: Element) => {
      const article = grid.firstElementChild!
      return [
        grid.className,
        article.className,
        article.children[0]!.className,
        article.children[0]!.firstElementChild!.className,
        article.children[1]!.className,
      ]
    }
    expect(cell(shell)).toEqual(cell(page))
  })

  it("draws the About block's stack, heading, text and link chips", () => {
    const about = { description: "A token.", stats: [], history: [] }
    const stack = render(<AboutNewsSection about={about as never} className="pt-0" />).container.firstElementChild!
    const card = render(
      <AboutCard about={about as never} title="About X" compact plain links={{ websiteUrl: "https://example.com" }} />,
    ).container.firstElementChild!
    const shellStack = render(<DetailAboutPlaceholder />).container.firstElementChild!
    const shellCard = shellStack.firstElementChild!
    expect(shellStack.className).toBe(stack.className)
    expect(shellCard.className).toBe(card.className)
    expect(shellCard.children[0]!.className).toBe(card.children[0]!.className)
    expect(shellCard.querySelector("h2")!.className).toBe(card.querySelector("h2")!.className)
    expect(shellCard.children[1]!.className).toBe(card.children[1]!.className)
    expect(shellCard.children[2]!.firstElementChild!.className).toBe(
      card.querySelector('[data-testid="about-link-chips"]')!.className,
    )
    // A narrow column wraps the chips onto more lines, each chip whole, instead of cutting the row at the screen's
    // edge (QA, 3 Dec 2026: "Vault 0x0E…" was cut at 390px).
    const row = card.querySelector('[data-testid="about-link-chips"]')!.className.split(" ")
    expect(row).toContain("flex-wrap")
    expect(row).not.toContain("overflow-x-auto")
  })
})

describe("detail shell sidebar", () => {
  it.each<[string, ReactElement, ReactElement]>([
    ["lend", <LendSidebar key="lend" detail={lendDetail} />, <LendSidebarShell key="lend-shell" />],
    ["loop", <MarketSidebar key="loop" detail={loopDetail} />, <LoopSidebarShell key="loop-shell" />],
  ])("%s: the sidebar's stack, rail and tabs", (_, sidebar, shellSidebar) => {
    const page = render(sidebar).container.firstElementChild!
    const shell = render(shellSidebar).container.firstElementChild!
    const frame = (root: Element) => {
      const rail = root.firstElementChild!
      return {
        root: root.className,
        rail: rail.className,
        head: rail.firstElementChild!.className,
        tabs: Array.from(rail.querySelectorAll('[role="tab"]')).map((tab) => [tab.textContent, tab.className]),
        panel: rail.children[1]!.className,
      }
    }
    expect(frame(shell)).toEqual(frame(page))
  })

  it("wraps the panel the way the embedded action shell does at the sidebar's density", () => {
    const page = render(
      <ActionPageShell mode="embedded" density="sidebar" title="" hideTitle hideClose>
        <span />
      </ActionPageShell>,
    ).getByTestId("action-page-shell")
    const card = render(
      <SidebarShellPanel>
        <span />
      </SidebarShellPanel>,
    ).getByTestId("detail-sidebar-action-card")
    const shell = card.firstElementChild!
    expect(shell.className).toBe(page.className)
    expect(shell.getAttribute("data-density")).toBe(page.getAttribute("data-density"))
    expect(shell.firstElementChild!.className).toBe(page.firstElementChild!.className)
    expect(shell.firstElementChild!.firstElementChild!.className).toBe(
      page.firstElementChild!.firstElementChild!.className,
    )
  })
})

// S7-103: the shell is replaced by the waiting form, then by the form. A button or a ruler that differs moves the card.
describe("detail shell's Loop form", () => {
  it.each(["sandbox", "ethereum-sepolia"])("%s: the waiting form's cards, ruler and button", (mode) => {
    network.mode = mode
    const parts = (node: ReactElement) => {
      const view = render(<TransactAccessContext.Provider value="ready">{node}</TransactAccessContext.Provider>)
      const button = view.getByTestId("action-footer-primary")
      const ruler = view.getByTestId("action-leverage-ruler")
      const shown = {
        button: [button.textContent, button.dataset.look, button.className],
        ruler: ruler.outerHTML,
      }
      view.unmount()
      return shown
    }
    const shell = parts(<LoopSidebarShell />)
    expect(shell).toEqual(parts(<LoopLoadingPanel kind="loop" />))
    expect(shell.button[0]).toBe(mode === "sandbox" ? "Enter amount" : "Adjust leverage")
  })
})

describe("detail Loop Key Statistics (L10)", () => {
  it("draws Key Statistics after About as the page's panel: four top figures, then the card's groups and rows", () => {
    const shell = render(
      <DetailAboutPlaceholder statistics={{ count: 4, titleClassName: "title", cardGroups: [4, 2, 3] }} />,
    ).container
    expect(shell.querySelectorAll("h2")[1]?.textContent).toBe("Key statistics")
    const hero = shell.querySelector(`[class="${KEY_STATS_HERO_GRID_CLASS}"]`)!
    expect(hero.children).toHaveLength(4)
    const card = hero.nextElementSibling!
    expect(card.className).toBe(cn(KEY_STATS_CARD_CLASS, "md:grid-cols-3"))
    expect(
      Array.from(card.children).map((group) => group.querySelectorAll(`[class="${KEY_STATS_ROW_CLASS}"]`).length),
    ).toEqual([4, 2, 3])
    expect(card.querySelector("h3")!.className).toBe(cn("mb-1", STAT_LABEL_CLASS))
  })
})

describe("detail Loop title (M24)", () => {
  it("keeps only the pair on a phone's title line and the debt on its chip row, in the shell as on the page", () => {
    // QA, 3 Dec 2026: at 390px "USDC / GHO · Borrow GHO" was cut on its one 24px line. C25 (Josue, 7 Dec 2026): one
    // title line on a phone, the debt muted on the chip row.
    navigation.pathname = "/loop/markets/eth-usdt--usdt"
    const page = render(<MarketHeroIdentity detail={loopDetail} className="pb-0" />)
    const title = page.container.querySelector("h1")!
    // From sm up it reads as the one line it was: the same h1, the same text.
    expect(title.className).toBe(HERO_TITLE_CLASS)
    expect(title.textContent).toBe("ETH / USDT · Borrow USDT")
    const [pair, rest] = Array.from(title.children)
    expect(pair!.textContent).toBe("ETH / USDT")
    expect(rest!.textContent).toBe(" · Borrow USDT")
    expect(rest!.className).toBe("max-sm:hidden")
    const tag = page.getByTestId("hero-title-phone-tag")
    expect(tag.textContent).toBe("Borrow USDT")
    expect(tag.className).toBe(HERO_TITLE_PHONE_TAG_CLASS)
    expect(page.getByTestId("detail-identity-row").firstElementChild).toBe(tag)
    const pageTitle = title.innerHTML
    page.unmount()

    // The page armed its own morph target, so the shell paints the real title, in the same two parts.
    const shell = shellHeader("/loop/markets/eth-usdt--usdt", "loop-market-detail-skeleton").querySelector("h1")!
    expect(shell.className).toBe(HERO_TITLE_CLASS)
    expect(shell.innerHTML).toBe(pageTitle)
  })

  it("draws one title bar in every shell before the title is known", () => {
    const shellTitle = (pathname: string, testId: string) => {
      const title = shellHeader(pathname, testId).querySelector("[data-shell-title]")!
      const bars = Array.from(title.children).map((child) => child.className)
      cleanup()
      return bars
    }
    // Paths no page armed: the shell draws bars where the title goes.
    expect(shellTitle("/loop/markets/btc-usdc--usdc", "loop-market-detail-skeleton")).toEqual([
      expect.stringContaining("w-48"),
    ])
    expect(shellTitle("/earn/assets/usdt", "lend-market-detail-skeleton")).toEqual([expect.stringContaining("w-48")])
    expect(shellTitle("/borrow/collateral/wbtc-usdc", "borrow-pool-detail-skeleton")).toEqual([
      expect.stringContaining("w-48"),
    ])
  })

  it("draws a title without the dot as it is", () => {
    const { container } = render(
      <h1>
        <HeroTwoPartTitle title="Gho Token" />
      </h1>,
    )
    expect(container.querySelector("h1")!.innerHTML).toBe("Gho Token")
  })
})

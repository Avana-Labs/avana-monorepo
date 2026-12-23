import type { ReactNode } from "react"
import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TransactAccessContext } from "@/app/lib/transact-access"
import { UmbrellaContext, type UmbrellaEntry, type UmbrellaSession } from "@/app/lib/umbrella/session"
import {
  PAGE_TITLE_CLASS,
  ROW_BUTTON_CLASS,
  SECTION_TITLE_CLASS,
  STAT_LABEL_CLASS,
  TABLE_HEADER_ROW_CLASS,
} from "@/app/lib/ui/type-scale"
import { UmbrellaSuppliedShares } from "../SuppliedShares"
import { UmbrellaCooldown } from "../UmbrellaCooldown"
import { UmbrellaOverview, UmbrellaSurfaceDetails } from "../UmbrellaCoverage"
import { UmbrellaHero } from "../UmbrellaHero"
import { UmbrellaLearn } from "../UmbrellaLearn"
import { UmbrellaPositions } from "../UmbrellaPositions"
import { UmbrellaSidebar } from "../UmbrellaSidebar"

vi.mock("@/app/components/display-preferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/components/display-preferences")>()),
  useDisplayPreferences: () => ({ showDollarAmounts: true }),
}))
vi.mock("@/app/components/how-it-works", () => ({ HowItWorks: () => null }))
vi.mock("@/app/components/action-page/action-metric-help", () => ({ ActionMetricHelp: () => null }))

afterEach(cleanup)

const WALLET = "0x00000000000000000000000000000000000000aa"
const GHO = "0x0000000000000000000000000000000000000001"
const DAY = 86_400n
const END = 1_000n * DAY
const units = (tokens: number) => BigInt(tokens) * 10n ** 18n

const market = {
  symbol: "GHO",
  assetName: "Aave GHO",
  decimals: 18,
  priceUsd8: 100_000_000n,
  active: true,
  rewardApr: 5,
  cooldown: 20n * DAY,
  window: 2n * DAY,
  staked: units(1_000),
  target: units(5_000),
  offset: units(10),
  offsetBalance: units(10),
  pending: 0n,
  deficit: 0n,
}

// A GHO stake nine days from the end of its cooldown, with supply not staked and rewards to claim.
const position = {
  balance: units(10),
  shares: units(4),
  maxDeposit: units(1_000_000),
  maxWithdraw: units(4),
  staked: units(4),
  cooldownAssets: units(4),
  idle: units(1),
  cooldown: { amount: units(4), endOfCooldown: Number(END), withdrawalWindow: Number(2n * DAY) },
  chainTime: END - 9n * DAY,
  rewards: [{ token: GHO, amount: units(2), decimals: 18, symbol: "GHO" }],
}

function entry(overrides: Partial<Record<keyof UmbrellaEntry, unknown>> = {}): UmbrellaEntry {
  return {
    id: "umbrella-gho",
    deployments: [{ chainId: 11155111, asset: GHO }],
    wallet: WALLET,
    marketError: false,
    walletError: false,
    market,
    position,
    ...overrides,
  } as unknown as UmbrellaEntry
}

function renderUmbrella(node: ReactNode, overrides: Partial<UmbrellaSession> = {}) {
  const session = {
    account: WALLET,
    loaded: true,
    entries: [entry()],
    busy: false,
    act: vi.fn(),
    refresh: vi.fn(async () => undefined),
    connect: vi.fn(),
    clearTransaction: vi.fn(),
    transaction: undefined,
    ...overrides,
  } as unknown as UmbrellaSession
  return render(
    <TransactAccessContext.Provider value="ready">
      <UmbrellaContext.Provider value={session}>{node}</UmbrellaContext.Provider>
    </TransactAccessContext.Provider>,
  )
}

/** The page's main column, as the workspace stacks it. */
function MainColumn() {
  return (
    <>
      <UmbrellaHero />
      <UmbrellaSuppliedShares entries={[entry()]} />
      <UmbrellaPositions onSelectMarket={() => undefined} onAction={() => undefined} />
      <UmbrellaCooldown onAction={() => undefined} />
      <UmbrellaOverview />
      <UmbrellaSurfaceDetails selectedId="umbrella-gho" onSelect={() => undefined} />
      <UmbrellaLearn />
    </>
  )
}

const classes = (element: Element | null | undefined) => (element?.className ?? "").split(/\s+/)

// U1 (3 Dec 2026): /umbrella takes Portfolio 2's type scale (P25, P28) from lib/ui/type-scale: one large figure,
// 16px section titles, 14px tabs, 12px stat labels, and rows in 13px text over 12px captions with h-7 13px buttons.
describe("Umbrella's type scale", () => {
  // U4 (3 Dec 2026): from sm, the summary is four stats in one row at one size, with no large figure above them.
  it("draws Net Value, Weighted APY, In cooldown and Ready to unstake as four equal stats in one row", () => {
    renderUmbrella(<UmbrellaHero />)
    const grid = screen.getByTestId("umbrella-hero-stats")
    expect(classes(grid)).toEqual(expect.arrayContaining(["grid", "grid-cols-4", "max-sm:hidden"]))
    const cells = Array.from(grid?.children ?? [])
    expect(cells.map((cell) => cell.firstElementChild?.textContent)).toEqual([
      "Net value",
      "Weighted APY",
      "In cooldown",
      "Ready to unstake",
    ])
    for (const cell of cells) {
      expect(classes(cell.firstElementChild)).toEqual(expect.arrayContaining(STAT_LABEL_CLASS.split(" ")))
      expect(classes(cell.firstElementChild?.nextElementSibling?.firstElementChild)).toContain("text-[20px]")
      expect(cell.className).toBe(cells[0]?.className)
    }
    expect(screen.queryByTestId("umbrella-net-value")).toBeNull()
  })

  it("puts thin lines between the four stats", () => {
    renderUmbrella(<UmbrellaHero />)
    const cell = classes(screen.getByTestId("umbrella-hero-stats").firstElementChild)
    expect(cell).toEqual(expect.arrayContaining(["border-border", "[&:nth-child(n+2)]:border-l", "first:pl-0"]))
  })

  // C27 (Josue, 7 Dec 2026): a phone has no grey card; Net value is the large figure, the weighted APR under it in
  // brand, then In cooldown and Ready to unstake as label and value rows.
  it("gives a phone Net value as the large figure, the APY under it and two rows, with no card", () => {
    renderUmbrella(<UmbrellaHero />)
    const hero = screen.getByRole("region", { name: "Umbrella portfolio summary" })
    for (const name of ["sm:bg-card", "sm:rounded-radius-md"]) expect(classes(hero)).toContain(name)
    expect(classes(hero)).not.toContain("bg-card")
    const phone = screen.getByTestId("umbrella-hero-phone")
    expect(classes(phone)).toContain("sm:hidden")
    // The same four figures as the desktop row, in its order.
    const desktop = Array.from(screen.getByTestId("umbrella-hero-stats").children).map(
      (cell) => cell.lastElementChild?.textContent,
    )
    expect(
      [...phone.querySelectorAll("span")].find((element) => element.classList.contains("text-[26px]"))?.textContent,
    ).toBe(desktop[0])
    expect(phone.querySelector(".text-brand")?.textContent).toBe(desktop[1])
    const rows = Array.from(phone.querySelectorAll("dl > div"))
    expect(rows.map((row) => row.querySelector("dt")?.textContent)).toEqual(["In cooldown", "Ready to unstake"])
    expect(rows.map((row) => row.querySelector("dd")?.textContent)).toEqual(desktop.slice(2))
  })

  it("draws no large figure anywhere on the page", () => {
    const { container } = renderUmbrella(<MainColumn />)
    // Only the page's title (DS1) is 22/24px; no figure keeps the older 18px and 34/40px sizes, and only a phone's Net
    // value (C27) takes the hero's 26/30px.
    for (const size of ["text-[22px]", "md:text-[24px]"]) {
      expect([...container.querySelectorAll(`[class*="${size}"]`)].map((element) => element.tagName)).toEqual(["H1"])
    }
    // Whole class names: the section titles' `md:text-[18px]` (C22) is a title, not an 18px figure.
    const all = [...container.querySelectorAll("*")]
    for (const size of ["text-[18px]", "text-[34px]", "text-[40px]"]) {
      expect(all.filter((element) => element.classList.contains(size))).toHaveLength(0)
    }
    const phone = screen.getByTestId("umbrella-hero-phone")
    for (const size of ["text-[26px]", "md:text-[30px]"]) {
      for (const element of all.filter((element) => element.classList.contains(size))) {
        expect(phone.contains(element)).toBe(true)
      }
    }
  })

  it("keeps every stat's loading bar as tall as a 20px stat value", () => {
    renderUmbrella(<UmbrellaHero />, { loaded: false, entries: [entry({ position: undefined })] })
    const bars = within(screen.getByTestId("umbrella-hero-stats")).getAllByTestId("umbrella-value-skeleton")
    expect(bars).toHaveLength(4)
    for (const bar of bars) expect(classes(bar)).toEqual(expect.arrayContaining(["h-5", "w-20"]))
  })

  it("titles the page at the page-title size and every section at 16px medium", () => {
    renderUmbrella(<MainColumn />)
    const pageTitle = screen.getByRole("heading", { level: 1 })
    expect(pageTitle.textContent).toBe("Umbrella")
    expect(classes(pageTitle)).toEqual(expect.arrayContaining(PAGE_TITLE_CLASS.split(" ")))
    expect(screen.queryByRole("button", { name: /How it works/ })).not.toBeInTheDocument()
    const titles = screen.getAllByRole("heading", { level: 2 })
    expect(titles.map((title) => title.textContent)).toEqual([
      "Umbrella positions",
      "Umbrella cooldown",
      "Umbrella overview",
      "GHO Hub Reserve",
      "Learn Umbrella",
    ])
    for (const title of titles) expect(classes(title)).toEqual(expect.arrayContaining(SECTION_TITLE_CLASS.split(" ")))
  })

  // DS1: every table at the Loop table's size.
  it("draws the positions table in 66px rows of 15px text over 13px captions, with h-7 13px row buttons", () => {
    renderUmbrella(<UmbrellaPositions onSelectMarket={() => undefined} onAction={() => undefined} />)
    const table = screen.getByRole("table")
    // The shared 34px header strip with 13px labels; a longer translation may wrap inside it (M36).
    const headerRow = classes(table.querySelector("thead tr"))
    expect(headerRow).toEqual(
      expect.arrayContaining(TABLE_HEADER_ROW_CLASS.split(" ").filter((name) => name !== "[&>th]:whitespace-nowrap")),
    )
    const row = table.querySelector("tbody tr")
    expect(classes(row)).toContain("h-[66px]")
    const name = within(table).getByText("GHO reserve")
    expect(name.closest('[class~="text-[15px]"]')).not.toBeNull()
    // The reserve's caption is its reward APR: the Rewards column holds dollars only.
    expect(classes(within(table).getByText("5.00% APY"))).toContain("text-[13px]")
    expect(classes(within(table).getByRole("button", { name: /Claim/ }))).toEqual(
      // Below lg the pinned bar holds Claim: the row's button only shows from lg (run 7, 768px).
      expect.arrayContaining([...ROW_BUTTON_CLASS.split(" "), "max-lg:hidden"]),
    )
    // 32px icons, as every table's rows.
    expect(row?.querySelector('[class*="h-12 w-12"]')).toBeNull()
  })

  it("puts a phone's position card on the same scale, with no buttons of its own (S7-118: the bottom bar has them)", () => {
    renderUmbrella(<UmbrellaPositions onSelectMarket={() => undefined} onAction={() => undefined} />)
    const titles = screen.getAllByText("GHO reserve")
    expect(titles).toHaveLength(2)
    for (const title of titles) expect(title.closest('[class~="text-[15px]"]')).not.toBeNull()
    const table = screen.getByRole("table")
    const outside = screen.queryAllByRole("button", { name: /Claim|Stake/ }).filter((button) => !table.contains(button))
    expect(outside).toEqual([])
  })

  it("draws a cooldown row on the row scale and keeps M25's status whole", () => {
    renderUmbrella(<UmbrellaCooldown onAction={() => undefined} />)
    const status = screen.getByText("In cooldown")
    expect(classes(status)).toEqual(expect.arrayContaining(["whitespace-nowrap", "text-[12px]"]))
    expect(classes(status)).not.toContain("truncate")
    expect(status.closest("li")?.firstElementChild?.className).toContain(
      "sm:grid-cols-[minmax(max-content,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]",
    )
    expect(classes(screen.getByText("GHO reserve"))).toContain("text-[13px]")
    expect(screen.getByText("Cooldown ends in").className).toBe(STAT_LABEL_CLASS)
    expect(classes(screen.getByText("9d 0h"))).toContain("text-[13px]")
    expect(classes(screen.getByRole("button", { name: /Unstake/ }))).toEqual(
      expect.arrayContaining(["h-7", "text-[13px]"]),
    )
  })

  it("labels the overview's and the reserve's figures at 12px over 20px values", () => {
    renderUmbrella(
      <>
        <UmbrellaOverview />
        <UmbrellaSurfaceDetails selectedId="umbrella-gho" onSelect={() => undefined} />
      </>,
    )
    const total = screen.getByText("Total staked")
    expect(total.className).toBe(STAT_LABEL_CLASS)
    expect(classes(total.nextElementSibling)).toContain("text-[20px]")
    for (const label of ["Slashable stake", "Reward APY", "Coverage"]) {
      const element = screen.getByText(label)
      expect(classes(element)).toEqual(expect.arrayContaining(STAT_LABEL_CLASS.split(" ")))
      expect(classes(element.nextElementSibling)).toContain("text-[20px]")
    }
  })

  it("draws Learn's cards as Portfolio 2's Learn Avana does", () => {
    render(<UmbrellaLearn />)
    for (const title of screen.getAllByRole("heading", { level: 3 })) {
      expect(classes(title)).toEqual(expect.arrayContaining(["text-[14px]", "font-medium"]))
    }
    expect(classes(screen.getByText(/Every staker in that reserve loses the same percentage/))).toContain("text-[13px]")
  })

  it("puts the supplied-but-not-staked row and its buttons on the scale", () => {
    renderUmbrella(<UmbrellaSuppliedShares entries={[entry()]} />)
    const card = screen.getByTestId("umbrella-supplied-shares")
    expect(classes(within(card).getByText("Deposited, not staked"))).toContain("text-[12px]")
    for (const name of [/Withdraw/, /Stake/]) {
      expect(classes(within(card).getByRole("button", { name }))).toEqual(
        expect.arrayContaining(["h-7", "text-[13px]", "w-full"]),
      )
    }
  })

  // A15: the shared detail tabs in B3's style at 32px, 14px medium at every width.
  it("draws the action card's tabs at 14px medium and 32px at every width, muted until chosen", () => {
    renderUmbrella(<UmbrellaSidebar marketId="umbrella-gho" onMarketChange={() => undefined} initialTab="stake" />)
    const tabs = within(screen.getByRole("tablist", { name: "Umbrella actions" })).getAllByRole("tab")
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Stake", "Claim", "Cooldown", "Unstake"])
    for (const tab of tabs) {
      expect(classes(tab)).toEqual(expect.arrayContaining(["text-[14px]", "font-medium", "h-8"]))
      expect(classes(tab)).not.toContain("sm:text-[16px]")
      expect(classes(tab)).toContain(
        tab.getAttribute("aria-selected") === "true" ? "text-foreground" : "text-muted-foreground",
      )
    }
  })
})

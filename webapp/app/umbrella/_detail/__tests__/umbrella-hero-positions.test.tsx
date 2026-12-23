import { cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TransactAccessContext, type TransactAccess } from "@/app/lib/transact-access"
import { UmbrellaContext, type UmbrellaEntry, type UmbrellaSession } from "@/app/lib/umbrella/session"
import { UmbrellaHero } from "../UmbrellaHero"
import { UmbrellaPositions } from "../UmbrellaPositions"

vi.mock("@/app/components/display-preferences", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/components/display-preferences")>()),
  useDisplayPreferences: () => ({ showDollarAmounts: true }),
}))
vi.mock("@/app/components/how-it-works", () => ({ HowItWorks: () => null }))
vi.mock("@/app/components/action-page/action-metric-help", () => ({ ActionMetricHelp: () => null }))

afterEach(cleanup)

const WALLET = "0x00000000000000000000000000000000000000aa"
const GHO = "0x0000000000000000000000000000000000000001"

const market = { symbol: "GHO", assetName: "GHO", decimals: 18, priceUsd8: 100_000_000n, active: true, rewardApr: 5 }
// A wallet with GHO and nothing staked, supplied or earned: a real zero.
const emptyPosition = {
  balance: 10n ** 19n,
  shares: 0n,
  maxDeposit: 0n,
  maxWithdraw: 0n,
  staked: 0n,
  cooldownAssets: 0n,
  idle: 0n,
  cooldown: { amount: 0n, endOfCooldown: 0, withdrawalWindow: 0 },
  chainTime: 1_000n,
  rewards: [],
}

function entry(overrides: Partial<Record<keyof UmbrellaEntry, unknown>> = {}): UmbrellaEntry {
  return {
    id: "umbrella-gho",
    deployments: [{ chainId: 11155111, asset: GHO }],
    wallet: WALLET,
    marketError: false,
    walletError: false,
    market,
    position: emptyPosition,
    ...overrides,
  } as unknown as UmbrellaEntry
}

function renderUmbrella(
  entries: UmbrellaEntry[],
  overrides: Partial<UmbrellaSession> = {},
  access: TransactAccess = "ready",
) {
  const value = { account: WALLET, loaded: true, entries, busy: false, ...overrides } as unknown as UmbrellaSession
  render(
    <TransactAccessContext.Provider value={access}>
      <UmbrellaContext.Provider value={value}>
        <UmbrellaHero />
        <UmbrellaPositions onSelectMarket={() => undefined} onAction={() => undefined} />
      </UmbrellaContext.Provider>
    </TransactAccessContext.Provider>,
  )
  const hero = screen.getByRole("region", { name: "Umbrella portfolio summary" })
  // C27: a phone's summary (large figure and rows) and the desktop's four stats both render in jsdom, one hidden by
  // CSS. The counts below read the desktop row; `phone` holds the phone's.
  return {
    hero,
    stats: within(hero).queryByTestId("umbrella-hero-stats") ?? hero,
    phone: within(hero).queryByTestId("umbrella-hero-phone"),
    positions: screen.getByRole("region", { name: "Umbrella positions" }),
  }
}

// Empty-states spec, section 5 (Josue, 2 Dec 2026): Umbrella's "Your Umbrella" stats and positions table.
describe("Umbrella values", () => {
  it("replaces a guest's stats and positions with one line, never $0.00 or no positions yet", () => {
    const { hero, positions } = renderUmbrella(
      [entry({ wallet: null, position: undefined })],
      { account: null },
      "guest",
    )
    expect(hero).toHaveTextContent("Connect a wallet to see your positions.")
    expect(within(hero).queryByText("Net value")).not.toBeInTheDocument()
    expect(hero).not.toHaveTextContent("$0.00")
    expect(positions).not.toHaveTextContent("Connect a wallet to see your positions.")
    expect(positions).not.toHaveTextContent("You have no Umbrella positions yet.")
    expect(within(positions).queryByRole("button", { name: /Stake/ })).not.toBeInTheDocument()
  })

  // The window's Lighthouse run (2 Dec 2026): a Sandbox wallet's first frames had no account yet, so the guest line
  // showed and then gave way to the taller stats, moving the page below it (CLS 0.48 on a phone).
  it("gives a wallet that is still being read grey bars, never the guest line first", () => {
    const { hero, stats, phone, positions } = renderUmbrella([entry({ wallet: null, position: undefined })], {
      account: null,
    })
    expect(within(stats).getAllByTestId("umbrella-value-skeleton")).toHaveLength(4)
    expect(within(phone!).getAllByTestId("umbrella-value-skeleton")).toHaveLength(4)
    expect(hero).not.toHaveTextContent("Connect a wallet to see your positions.")
    expect(within(positions).getAllByText("Loading your positions…").length).toBeGreaterThan(0)
    expect(positions).not.toHaveTextContent("Connect a wallet to see your positions.")
  })

  it("reads Not available, with the reason, when a reserve can't be read", () => {
    const { hero, stats, phone, positions } = renderUmbrella([
      entry({ market: undefined, position: undefined, marketError: true }),
    ])
    expect(within(phone!).getAllByText("Not available")).toHaveLength(4)
    const values = within(stats).getAllByText("Not available")
    expect(values).toHaveLength(4)
    for (const value of values) {
      expect(value).toHaveAttribute("title", "Can't load market data right now.")
      expect(value).toHaveClass("text-muted-foreground")
    }
    expect(hero).not.toHaveTextContent("$0.00")
    expect(within(positions).getAllByText("Can't load market data right now.").length).toBeGreaterThan(0)
    expect(positions).not.toHaveTextContent("You have no Umbrella positions yet.")
  })

  it("reads Not available when the wallet's stake can't be read", () => {
    const { hero, positions } = renderUmbrella([entry({ position: undefined, walletError: true })])
    expect(within(hero).getAllByText("Not available")[0]).toHaveAttribute(
      "title",
      "Can't load your balances right now.",
    )
    expect(within(positions).getAllByText("Can't load your balances right now.").length).toBeGreaterThan(0)
    expect(positions).not.toHaveTextContent("You have no Umbrella positions yet.")
  })

  it("reads Not available with no reserve to read", () => {
    const { stats, positions } = renderUmbrella([])
    expect(within(stats).getAllByText("Not available")).toHaveLength(4)
    expect(positions).not.toHaveTextContent("You have no Umbrella positions yet.")
  })

  it("draws grey bars while the reserves and the stake are read", () => {
    const { hero, stats, positions } = renderUmbrella([entry({ market: undefined, position: undefined })], {
      loaded: false,
    })
    expect(within(stats).getAllByTestId("umbrella-value-skeleton")).toHaveLength(4)
    expect(hero).not.toHaveTextContent("$0.00")
    expect(hero).not.toHaveTextContent("Not available")
    expect(within(positions).getAllByText("Loading your positions…").length).toBeGreaterThan(0)
  })

  it("shows a real zero as $0.00 and an empty wallet's positions with Stake", () => {
    const { hero, stats, phone, positions } = renderUmbrella([entry()])
    expect(within(stats).getAllByText("$0.00")).toHaveLength(3)
    expect(within(phone!).getAllByText("$0.00")).toHaveLength(3)
    expect(hero).not.toHaveTextContent("Not available")
    expect(within(positions).getAllByText("You have no Umbrella positions yet.").length).toBeGreaterThan(0)
    expect(within(positions).getAllByRole("button", { name: /Stake/ }).length).toBeGreaterThan(0)
  })
})

// AN-14: anvil showed $1,000 under the table's "In cooldown" while the summary counted it as Ready to unstake.
describe("Umbrella weighted APY", () => {
  const tree = (entries: UmbrellaEntry[]) => (
    <TransactAccessContext.Provider value="ready">
      <UmbrellaContext.Provider
        value={{ account: WALLET, loaded: true, entries, busy: false } as unknown as UmbrellaSession}
      >
        <UmbrellaHero />
      </UmbrellaContext.Provider>
    </TransactAccessContext.Provider>
  )

  it("reads 0.00% with nothing staked, never a dash, and follows the stake once it lands, without a reload", () => {
    // Nobody has staked yet: the reserve has no rate of its own either.
    const view = render(tree([entry({ market: { ...market, rewardApr: null } })]))
    const stats = () =>
      within(screen.getByRole("region", { name: "Umbrella portfolio summary" })).getByTestId("umbrella-hero-stats")
    expect(within(stats()).getByText("0.00%")).toBeInTheDocument()
    expect(stats()).not.toHaveTextContent("—")
    // The session's next read after the stake: the same mounted header shows the stake and its rate.
    view.rerender(tree([entry({ position: { ...emptyPosition, staked: 10n ** 19n, shares: 10n ** 19n } })]))
    expect(within(stats()).getByText("5.00%")).toBeInTheDocument()
    expect(within(stats()).getByText("$10.00")).toBeInTheDocument()
    expect(within(stats()).queryByText("0.00%")).toBeNull()
  })

  it("keeps the dash for a stake whose rate is not known", () => {
    render(
      tree([entry({ market: { ...market, rewardApr: null }, position: { ...emptyPosition, staked: 10n ** 19n } })]),
    )
    expect(within(screen.getByTestId("umbrella-hero-stats")).getByText("—")).toBeInTheDocument()
  })
})

describe("Umbrella cooldown column", () => {
  const staked = 1_000n * 10n ** 18n
  const inCooldown = (chainTime: bigint) => ({
    ...emptyPosition,
    shares: staked,
    staked,
    cooldownAssets: staked,
    cooldown: { amount: staked, endOfCooldown: 2_000, withdrawalWindow: 500 },
    chainTime,
  })

  it("names the stake ready to unstake once the cooldown has ended, as the summary does", () => {
    const { positions } = renderUmbrella([entry({ position: inCooldown(2_100n) })])
    expect(within(positions).getAllByText("Ready to unstake").length).toBeGreaterThan(0)
  })

  it("names it in cooldown while the cooldown runs", () => {
    const ready = renderUmbrella([entry({ position: inCooldown(2_100n) })])
    const readyCount = within(ready.positions).queryAllByText("In cooldown").length
    cleanup()
    const { positions } = renderUmbrella([entry({ position: inCooldown(1_500n) })])
    expect(within(positions).queryAllByText("Ready to unstake")).toHaveLength(0)
    // The header, plus the row's own caption and the phone card's row (it showed none, 22 Dec review).
    expect(within(positions).queryAllByText("In cooldown").length).toBe(readyCount + 2)
  })
})

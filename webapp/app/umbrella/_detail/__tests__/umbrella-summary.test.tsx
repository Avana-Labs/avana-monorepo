import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { UmbrellaContext, type UmbrellaActionKind, type UmbrellaEntry, type UmbrellaSession } from "@/app/lib/umbrella/session"
import { UmbrellaSidebar } from "../UmbrellaSidebar"

afterEach(cleanup)

const WALLET = "0x00000000000000000000000000000000000000aa"
const GHO = "0x0000000000000000000000000000000000000001"
const units = (tokens: number) => BigInt(tokens) * 10n ** 18n

const market = {
  symbol: "GHO",
  assetName: "GHO",
  decimals: 18,
  priceUsd8: 100_000_000n,
  active: true,
  rewardApr: 5,
  cooldown: 864_000n,
  window: 172_800n,
  staked: units(1_000),
  target: units(5_000),
  offset: units(10),
  offsetBalance: units(10),
  pending: 0n,
  deficit: 0n,
}

function position(overrides: Record<string, unknown> = {}) {
  return {
    balance: units(10),
    shares: units(4),
    maxDeposit: units(1_000_000),
    maxWithdraw: units(4),
    staked: units(4),
    cooldownAssets: 0n,
    idle: 0n,
    cooldown: { amount: 0n, endOfCooldown: 0, withdrawalWindow: 0 },
    chainTime: 1_000n,
    rewards: [],
    ...overrides,
  }
}

function entry(overrides: Record<string, unknown> = {}): UmbrellaEntry {
  return {
    id: "umbrella-gho",
    deployments: [{ chainId: 11155111, asset: GHO }],
    wallet: WALLET,
    marketError: false,
    walletError: false,
    market,
    position: position(overrides),
  } as unknown as UmbrellaEntry
}

function renderTab(tab: UmbrellaActionKind, overrides: Record<string, unknown> = {}) {
  const session = {
    account: WALLET,
    loaded: true,
    act: vi.fn(),
    refresh: vi.fn(async () => undefined),
    connect: vi.fn(),
    clearTransaction: vi.fn(),
    entries: [entry(overrides)],
    transaction: undefined,
    busy: false,
  } as unknown as UmbrellaSession
  return render(
    <UmbrellaContext.Provider value={session}>
      <UmbrellaSidebar marketId="umbrella-gho" onMarketChange={() => undefined} initialTab={tab} />
    </UmbrellaContext.Provider>,
  )
}

const labelsIn = (container: HTMLElement) =>
  within(container)
    .queryAllByTestId(/^metric-/)
    .map((row) => row.querySelector("span")?.textContent ?? "")

/** The one details line under the button (its closed text), then every row its chevron opens. */
function summaryRows() {
  const closed = screen.getByTestId("action-details-closed").textContent ?? ""
  fireEvent.click(screen.getByTestId("action-details-toggle"))
  const rows = labelsIn(screen.getByTestId("action-details-rows"))
  return { closed, rows, all: `${closed} | ${rows.join(" | ")}` }
}

const expectAll = (text: string, labels: string[]) => {
  for (const label of labels) expect(text).toContain(label)
}

const RISK = ["Staked", "Staking target", "Avana Deficits Offset", "GHO reserve deficit"]

// A12 (Josue, 3 Dec 2026): Umbrella's tabs use the same plain summary. 22 Dec: the closed line is only the cost
// (Avana fee · gas); the headline and the reserve's risk figures open from the chevron, never the fee again.
describe("Umbrella summaries", () => {
  it("Stake: the fee on the line, Reward APR behind the chevron once an amount is typed", () => {
    renderTab("stake")
    fireEvent.change(screen.getAllByRole("textbox")[0]!, { target: { value: "1" } })
    const { closed, rows, all } = summaryRows()
    expect(closed).toContain("Avana fee")
    expect(closed).not.toContain("Reward APR")
    expectAll(all, ["Reward APR", "Covered reserve", ...RISK])
    expect(rows).not.toContain("Avana Platform Fee")
  })

  it.each<UmbrellaActionKind>(["cooldown", "unstake"])("%s: the cooldown's state and the fee", (tab) => {
    renderTab(
      tab,
      tab === "unstake"
        ? { cooldownAssets: units(4), cooldown: { amount: units(4), endOfCooldown: 500, withdrawalWindow: 172_800 } }
        : {},
    )
    if (tab === "unstake") fireEvent.change(screen.getAllByRole("textbox")[0]!, { target: { value: "1" } })
    const { closed, rows, all } = summaryRows()
    expectAll(all, ["Cooldown status", "Covered reserve", ...RISK])
    expect(rows).not.toContain("Avana Platform Fee")
    // A cooldown moves nothing: a $0.00 fee and no Reward APR; an unstake has both and what it pays out.
    if (tab === "cooldown") {
      expect(closed).toContain("Avana fee $0.00")
      expect(all).not.toContain("Reward APR")
    } else {
      expect(closed).toContain("Avana fee")
      expectAll(all, ["You receive", "Reward APR"])
    }
  })

  it("Claim: the fee on the line, the claim total behind the chevron", () => {
    renderTab("claim", { rewards: [{ token: GHO, amount: units(2), decimals: 18, symbol: "GHO" }] })
    const { closed, all } = summaryRows()
    expect(closed).toContain("Avana fee")
    expectAll(all, ["Claim total", "Covered reserve", ...RISK])
  })

  // 17 Dec: the row waits for its estimate; no gas price is read here, so it is not drawn (it read a bare "—").
  it("leaves the network cost out while it cannot be read", () => {
    renderTab("stake")
    fireEvent.change(screen.getAllByRole("textbox")[0]!, { target: { value: "1" } })
    fireEvent.click(screen.getByTestId("action-details-toggle"))
    expect(screen.queryByTestId("metric-network-cost")).toBeNull()
  })
})

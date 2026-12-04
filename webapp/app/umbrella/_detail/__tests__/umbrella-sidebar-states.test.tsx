import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TransactAccessContext, type TransactAccess } from "@/app/lib/transact-access"
import {
  UmbrellaContext,
  type UmbrellaActionKind,
  type UmbrellaEntry,
  type UmbrellaSession,
} from "@/app/lib/umbrella/session"
import { WrongNetworkStateProvider } from "@/app/lib/web3/wrong-network-context"
import { UmbrellaSidebar, umbrellaSwapHref } from "../UmbrellaSidebar"

vi.mock("../UmbrellaCoverage", () => ({ UmbrellaRiskMetrics: () => null }))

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
}

function position(overrides: Record<string, unknown> = {}) {
  return {
    balance: units(10),
    shares: units(4),
    maxDeposit: units(1_000_000),
    maxWithdraw: 0n,
    staked: units(4),
    cooldownAssets: 0n,
    idle: 0n,
    cooldown: { amount: 0n, endOfCooldown: 0, withdrawalWindow: 0 },
    chainTime: 1_000n,
    rewards: [],
    ...overrides,
  }
}

function entry(overrides: Partial<Record<keyof UmbrellaEntry, unknown>> = {}): UmbrellaEntry {
  return {
    id: "umbrella-gho",
    deployments: [{ chainId: 11155111, asset: GHO }],
    wallet: WALLET,
    marketError: false,
    walletError: false,
    market,
    position: position(),
    ...overrides,
  } as unknown as UmbrellaEntry
}

function session(entries: UmbrellaEntry[], overrides: Partial<UmbrellaSession> = {}): UmbrellaSession {
  return {
    account: WALLET,
    loaded: true,
    act: vi.fn(),
    refresh: vi.fn(async () => undefined),
    connect: vi.fn(),
    clearTransaction: vi.fn(),
    entries,
    transaction: undefined,
    busy: false,
    ...overrides,
  } as unknown as UmbrellaSession
}

function renderSidebar(
  value: UmbrellaSession,
  {
    tab = "stake",
    access = "ready",
    wrap,
  }: { tab?: UmbrellaActionKind; access?: TransactAccess; wrap?: (node: ReactNode) => ReactNode } = {},
) {
  const node = (
    <TransactAccessContext.Provider value={access}>
      <UmbrellaContext.Provider value={value}>
        <UmbrellaSidebar marketId="umbrella-gho" onMarketChange={() => undefined} initialTab={tab} />
      </UmbrellaContext.Provider>
    </TransactAccessContext.Provider>
  )
  return render(<>{wrap ? wrap(node) : node}</>)
}

const statusLine = () => screen.getByTestId("action-status-line")
const mainButton = () => screen.getByTestId("action-footer-primary")

// Empty-states spec (Josue, 2 Dec 2026), sections 3 and 4, on Umbrella's action card.
describe("Umbrella action card states", () => {
  it("Stake with no GHO in the wallet buys GHO on /swap, with no line over the button and nothing under it", () => {
    renderSidebar(session([entry({ position: position({ balance: 0n }) })]))
    // C29: "Swap for GHO" says it; no "No GHO yet" line repeats it.
    expect(screen.queryByTestId("action-status-line")).not.toBeInTheDocument()
    expect(mainButton()).toHaveTextContent("Swap for GHO")
    expect(mainButton()).toHaveAttribute("href", umbrellaSwapHref("GHO"))
    expect(umbrellaSwapHref("GHO")).toBe("/swap?to=gho&return=%2Fumbrella")
    expect(mainButton().nextElementSibling).toBeNull()
    expect(screen.queryByText("Enter an amount")).not.toBeInTheDocument()
  })

  it.each<UmbrellaActionKind>(["cooldown", "unstake"])(
    "%s with nothing staked offers Stake GHO, which opens the Stake tab",
    (tab) => {
      renderSidebar(session([entry({ position: position({ shares: 0n, staked: 0n }) })]), { tab })
      expect(screen.queryByTestId("action-status-line")).not.toBeInTheDocument()
      expect(mainButton()).toHaveTextContent("Stake GHO")
      expect(screen.queryByText("Wait for cooldown")).not.toBeInTheDocument()
      fireEvent.click(mainButton())
      expect(screen.getByRole("tab", { name: "Stake" })).toHaveAttribute("aria-selected", "true")
      expect(screen.queryByTestId("action-status-line")).not.toBeInTheDocument()
      expect(mainButton()).toHaveTextContent("Enter an amount")
    },
  )

  it("keeps Wait for cooldown for a stake that is still cooling", () => {
    renderSidebar(
      session([
        entry({
          position: position({
            cooldownAssets: units(4),
            cooldown: { amount: units(4), endOfCooldown: 5_000, withdrawalWindow: 172_800 },
          }),
        }),
      ]),
      { tab: "unstake" },
    )
    expect(screen.queryByTestId("action-status-line")).not.toBeInTheDocument()
    expect(mainButton()).toHaveTextContent("Wait for cooldown")
  })

  // SQ15: the Sandbox runs concurrent cooldowns, so Cooldown takes a typed amount of the stake not already cooling.
  it("lets a Sandbox cooldown take part of the stake, defaulting to what is not already cooling", () => {
    const value = session([
      entry({
        position: position({
          shares: units(6_000),
          staked: units(6_000),
          cooldownAssets: units(2_495),
          coolableAssets: units(3_505),
          cooldown: { amount: units(2_495), endOfCooldown: 5_000, withdrawalWindow: 172_800 },
        }),
      }),
    ])
    renderSidebar(value, { tab: "cooldown" })
    const field = screen.getAllByRole("textbox")[0] as HTMLInputElement
    expect(field).not.toHaveAttribute("readonly")
    expect(field.value).toBe("3,505")
    expect(screen.getByText("2,495 GHO")).toBeInTheDocument()
    fireEvent.change(field, { target: { value: "1000" } })
    fireEvent.click(screen.getByRole("button", { name: "Review" }))
    fireEvent.click(screen.getByRole("button", { name: "Start cooldown" }))
    expect(value.act).toHaveBeenCalledWith(expect.objectContaining({ id: "umbrella-gho" }), "cooldown", units(1_000))
  })

  it("says why a Sandbox cooldown waits once all the stake is cooling", () => {
    renderSidebar(
      session([
        entry({
          position: position({
            cooldownAssets: units(4),
            coolableAssets: 0n,
            cooldown: { amount: units(4), endOfCooldown: 5_000, withdrawalWindow: 172_800 },
          }),
        }),
      ]),
      { tab: "cooldown" },
    )
    expect(statusLine()).toHaveTextContent(/^4 GHO cooling$/)
    expect(mainButton()).toHaveTextContent("Wait for cooldown")
  })

  it("keeps the chain's cooldown at the full balance and says why it waits", () => {
    renderSidebar(
      session([
        entry({
          position: position({
            cooldownAssets: units(4),
            cooldown: { amount: units(4), endOfCooldown: 5_000, withdrawalWindow: 172_800 },
          }),
        }),
      ]),
      { tab: "cooldown" },
    )
    // Read-only: the amount is text, not a field.
    expect(screen.queryAllByRole("textbox")).toHaveLength(0)
    expect(screen.getByTitle("4")).toBeInTheDocument()
    expect(statusLine()).toHaveTextContent(/^4 GHO cooling$/)
  })

  // SQ16: Claim shows what it claims, in cents for a stablecoin, and Review repeats it.
  it("shows the claimable rewards on Claim and in its review", () => {
    const reward = { token: GHO, amount: 11_429_300_000_000_000_000n, symbol: "GHO", decimals: 18 }
    renderSidebar(session([entry({ position: position({ rewards: [reward] }) })]), { tab: "claim" })
    expect(screen.getByTitle("11.43")).toBeInTheDocument()
    expect(screen.queryByText(/Staked balance/)).not.toBeInTheDocument()
    expect(screen.getByText(/Claimable rewards:/)).toHaveTextContent("Claimable rewards: 11.43")
    fireEvent.click(screen.getByRole("button", { name: "Review" }))
    expect(screen.getByText("11.43 GHO")).toBeInTheDocument()
  })

  it("shows a market read that failed inside the card, with Try again reading again", () => {
    const value = session([entry({ market: undefined, position: undefined, marketError: true })])
    renderSidebar(value)
    expect(screen.getByRole("tablist", { name: "Umbrella actions" })).toBeInTheDocument()
    expect(statusLine()).toHaveTextContent(/^Can't load$/)
    const retry = screen.getByRole("button", { name: "Try again" })
    expect(retry).toBeEnabled()
    fireEvent.click(retry)
    expect(value.refresh).toHaveBeenCalledTimes(1)
    expect(screen.queryByText("Market data is unavailable. Retrying automatically.")).not.toBeInTheDocument()
  })

  it("shows a wallet read that failed with Try again, not Enter an amount", () => {
    const value = session([entry({ position: undefined, walletError: true })])
    renderSidebar(value)
    expect(statusLine()).toHaveTextContent(/^Can't load$/)
    expect(mainButton()).toHaveTextContent("Try again")
    fireEvent.click(mainButton())
    expect(value.refresh).toHaveBeenCalledTimes(1)
  })

  // A13: the waiting form is the form, its button disabled under its own label, never "Loading…".
  it("draws the form with its button disabled until the reserve and the wallet's position are read", () => {
    const { rerender } = renderSidebar(session([entry({ market: undefined, position: undefined })], { loaded: false }))
    expect(mainButton()).toBeDisabled()
    expect(mainButton()).not.toHaveTextContent("Loading")
    expect(screen.queryByText("Can't load")).not.toBeInTheDocument()
    rerender(
      <UmbrellaContext.Provider value={session([entry({ position: undefined })])}>
        <UmbrellaSidebar marketId="umbrella-gho" onMarketChange={() => undefined} />
      </UmbrellaContext.Provider>,
    )
    expect(mainButton()).toBeDisabled()
    expect(mainButton()).not.toHaveTextContent("Loading")
  })

  it("asks a wallet on another chain to switch from the first screen, and keeps the button after a rejection", async () => {
    const switchToTargetChain = vi.fn(async () => false)
    renderSidebar(session([entry({ position: position({ balance: 0n }) })]), {
      wrap: (node) => (
        <WrongNetworkStateProvider
          value={{
            isWrongNetwork: true,
            targetChainName: "Ethereum Sepolia",
            targetChainId: 11155111,
            walletChainName: "Base",
            isSwitching: false,
            switchError: null,
            switchToTargetChain,
          }}
        >
          {node}
        </WrongNetworkStateProvider>
      ),
    })
    // C29: the button names the network, so no "Wrong network" line repeats it.
    expect(screen.queryByTestId("action-status-line")).not.toBeInTheDocument()
    expect(mainButton()).toHaveTextContent("Switch to Sepolia")
    fireEvent.click(mainButton())
    expect(switchToTargetChain).toHaveBeenCalledTimes(1)
    await Promise.resolve()
    expect(mainButton()).toHaveTextContent("Switch to Sepolia")
  })

  // The window's capture (2 Dec 2026): a guest saw "Can't load market data right now." where "Enter the testnet" goes.
  it.each<TransactAccess>(["guest", "needs-onboarding"])(
    "gives a %s Enter the testnet even when the reserve can't be read",
    (access) => {
      renderSidebar(session([entry({ market: undefined, marketError: true })], { account: undefined }), { access })
      expect(mainButton()).toHaveTextContent("Enter the testnet")
      expect(screen.queryByText("Can't load")).not.toBeInTheDocument()
      expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument()
    },
  )

  it("gives a guest the access button instead of the action", () => {
    renderSidebar(session([entry({ wallet: null, position: undefined })], { account: null }), { access: "guest" })
    expect(mainButton()).toHaveTextContent("Enter the testnet")
    expect(screen.queryByTestId("action-status-line")).not.toBeInTheDocument()
    expect(screen.queryByText("Can't load")).not.toBeInTheDocument()
  })

  it("never sends a Stake from Review once the wallet is on another chain", () => {
    const value = session([entry()])
    const network = (isWrongNetwork: boolean) => ({
      isWrongNetwork,
      targetChainName: "Ethereum Sepolia",
      targetChainId: 11155111,
      walletChainName: isWrongNetwork ? "Base" : "Ethereum Sepolia",
      isSwitching: false,
      switchError: null,
      switchToTargetChain: async () => false,
    })
    const tree = (isWrongNetwork: boolean) => (
      <WrongNetworkStateProvider value={network(isWrongNetwork)}>
        <UmbrellaContext.Provider value={value}>
          <UmbrellaSidebar marketId="umbrella-gho" onMarketChange={() => undefined} />
        </UmbrellaContext.Provider>
      </WrongNetworkStateProvider>
    )
    const { rerender } = render(tree(false))
    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "1" } })
    fireEvent.click(screen.getByRole("button", { name: "Review" }))
    const confirm = screen.getByRole("button", { name: "Stake" })
    expect(confirm).toBeEnabled()
    rerender(tree(true))
    expect(screen.getByRole("button", { name: "Stake" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "Stake" }))
    expect(value.act).not.toHaveBeenCalled()
  })
})

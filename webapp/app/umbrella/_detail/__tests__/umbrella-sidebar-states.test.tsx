import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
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
import { SEND_CANCELLED, STILL_PENDING } from "@/app/lib/routers/send-messages"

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
    live: true,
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

const mainButton = () => screen.getByTestId("action-footer-primary")

// Empty-states spec, sections 3 and 4, on Umbrella's action card.
describe("Umbrella action card states", () => {
  it("Stake with no GHO in the wallet buys GHO on Swap, with no line over the button and at most the details line under it", () => {
    renderSidebar(session([entry({ position: position({ balance: 0n }) })]))
    // "Swap for GHO" says it; no "No GHO yet" line repeats it.
    expect(screen.queryByTestId("action-status-line")).not.toBeInTheDocument()
    expect(mainButton()).toHaveTextContent("Swap for GHO")
    expect(mainButton()).toHaveAttribute("href", umbrellaSwapHref("GHO"))
    expect(umbrellaSwapHref("GHO")).toBe("/?action=swap&to=gho&return=%2Fumbrella")
    // Under the button only the one details line may follow (the Swap pattern), never a status or note.
    // It sits in the held min-h-8 slot, which is empty or holds that line alone.
    const under = mainButton().nextElementSibling
    if (under) {
      expect(under).toHaveClass("min-h-8")
      expect(under.children.length).toBeLessThanOrEqual(1)
      if (under.firstElementChild) expect(under.firstElementChild).toHaveAttribute("data-testid", "action-details-line")
    }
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
      expect(mainButton()).toHaveTextContent("Enter amount")
    },
  )

  it("says a stake still unsettled after the whole wait is pending, never that it went wrong", () => {
    const transaction = { wallet: WALLET, marketId: "umbrella-gho", action: "stake", amount: units(1), phase: "error", error: STILL_PENDING, pending: true }
    renderSidebar(session([entry()], { transaction } as unknown as Partial<UmbrellaSession>))
    expect(screen.getByText("Still pending")).toBeInTheDocument()
    expect(screen.queryByText("Something went wrong")).not.toBeInTheDocument()
  })

  it("says a stake cancelled in the wallet is cancelled, never that it went wrong", () => {
    const transaction = { wallet: WALLET, marketId: "umbrella-gho", action: "stake", amount: units(1), phase: "error", error: SEND_CANCELLED }
    renderSidebar(session([entry()], { transaction } as unknown as Partial<UmbrellaSession>))
    expect(screen.getByTestId("action-outcome-banner")).toHaveTextContent(/^Transaction cancelled$/)
    expect(screen.queryByText("Something went wrong")).not.toBeInTheDocument()
  })

  it("keeps a held stake on its card with Still pending and a link to Activity, nothing to press", () => {
    const transaction = { wallet: WALLET, marketId: "umbrella-gho", action: "stake", amount: units(1), phase: "pending", hash: `0x${"ab".repeat(32)}`, pending: true }
    renderSidebar(session([entry()], { transaction, busy: true } as unknown as Partial<UmbrellaSession>))
    const notice = screen.getByTestId("action-pending-notice")
    // Under its "Still pending" title the message does not say it twice.
    expect(notice).toHaveTextContent("Check Activity for the result.")
    expect(notice).not.toHaveTextContent(STILL_PENDING)
    expect(notice.querySelector("a")).toHaveAttribute("href", "/portfolio?tab=activity")
    expect(screen.queryByRole("button", { name: /^Stake$/ })).not.toBeInTheDocument()
  })

  it("reads a send still in flight from its flag, not from its words", () => {
    const transaction = { wallet: WALLET, marketId: "umbrella-gho", action: "stake", amount: units(1), phase: "error", error: "Noch ausstehend.", pending: true }
    renderSidebar(session([entry()], { transaction } as unknown as Partial<UmbrellaSession>))
    expect(screen.getByText("Still pending")).toBeInTheDocument()
    expect(screen.queryByText("Something went wrong")).not.toBeInTheDocument()
  })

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
    // An amount well under the stake is not over it.
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "1" } })
    expect(mainButton()).toHaveTextContent("Wait for cooldown")
  })

  // The stake token's rule, in the Sandbox too: a cooldown covers the whole stake and restarts the timer. While one
  // runs, the card shows the stake it covers and its timer; stake added since is not covered until a new cooldown.
  it("restarts a running cooldown over the whole stake, showing what the new one covers", () => {
    const value = session([
      entry({
        position: position({
          shares: units(6_000),
          staked: units(6_000),
          cooldownAssets: units(2_495),
          cooldown: { amount: units(2_495), endOfCooldown: 5_000, withdrawalWindow: 172_800 },
        }),
      }),
    ])
    renderSidebar(value, { tab: "cooldown" })
    fireEvent.click(screen.getByTestId("action-details-toggle"))
    expect(screen.getByTestId("action-details-line")).toHaveTextContent("6,000.00 GHO")
    fireEvent.click(mainButton())
    // The review says the running cooldown starts again, for the whole stake.
    expect(screen.getByText("Your cooldown starts over")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Restart cooldown" }))
    expect(value.act).toHaveBeenCalledWith(expect.objectContaining({ id: "umbrella-gho" }), "cooldown", units(6_000))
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
    expect(screen.getByTitle("4.00")).toBeInTheDocument()
    expect(screen.queryByTestId("action-status-line")).toBeNull()
  })

  // Claim shows what it claims and Review repeats it, at the precision of "You receive": in cents the claim read
  // 11.42 while 11.4137 less its 0.0114 fee arrived as 11.4023.
  it("shows the claimable rewards on Claim and in its review", () => {
    const reward = { token: GHO, amount: 11_429_300_000_000_000_000n, symbol: "GHO", decimals: 18 }
    renderSidebar(session([entry({ position: position({ rewards: [reward] }) })]), { tab: "claim" })
    expect(screen.getByTitle("11.43")).toBeInTheDocument()
    expect(screen.queryByText(/Staked balance/)).not.toBeInTheDocument()
    expect(screen.getByText(/Claimable rewards:/)).toHaveTextContent("Claimable rewards: 11.43")
    fireEvent.click(mainButton())
    // The review keeps the form's amount card, not a "Claimable rewards" row under it.
    const review = screen.getByTestId("action-review-stage")
    expect(within(review).getByTestId("action-amount-card")).toHaveTextContent("Claim")
    expect(within(review).getByTitle("11.43")).toBeInTheDocument()
    expect(within(review).queryByText("Claimable rewards")).not.toBeInTheDocument()
  })

  // The waiting form is the form, its button disabled under its own label, never "Loading…".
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

  it("waits for the chain read before a kept copy's figures can be acted on", () => {
    const { rerender } = renderSidebar(session([entry()], { live: false }))
    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "1" } })
    expect(mainButton()).toBeDisabled()
    rerender(
      <TransactAccessContext.Provider value="ready">
        <UmbrellaContext.Provider value={session([entry()])}>
          <UmbrellaSidebar marketId="umbrella-gho" onMarketChange={() => undefined} initialTab="stake" />
        </UmbrellaContext.Provider>
      </TransactAccessContext.Provider>,
    )
    expect(mainButton()).toBeEnabled()
  })

  it("keeps its own button for a wallet on another chain: no switch step", () => {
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
    // No wrong-network step: the button keeps its own label, never "Switch to …".
    expect(screen.queryByTestId("action-status-line")).not.toBeInTheDocument()
    expect(mainButton()).not.toHaveTextContent("Switch to")
    expect(switchToTargetChain).not.toHaveBeenCalled()
  })

  // The window's capture: a guest saw "Can't load market data right now." where "Enter the testnet" goes.
  it.each<TransactAccess>(["guest", "needs-onboarding"])(
    "gives a %s the access button even when the reserve can't be read",
    (access) => {
      renderSidebar(session([entry({ market: undefined, marketError: true })], { account: undefined }), { access })
      expect(mainButton()).toHaveTextContent(access === "guest" ? "Get Started" : "Enter the testnet")
      expect(screen.queryByText("Can't load")).not.toBeInTheDocument()
      expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument()
    },
  )

  it("never sends a Stake when the wallet rejects the switch to the app's chain", async () => {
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
    fireEvent.click(mainButton())
    const confirm = screen.getByRole("button", { name: "Stake" })
    expect(confirm).toBeEnabled()
    rerender(tree(true))
    fireEvent.click(screen.getByRole("button", { name: "Stake" }))
    await Promise.resolve()
    expect(value.act).not.toHaveBeenCalled()
  })
})

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SandboxTransactionAdapter } from "@sandbox/app/lib/borrow-system/sandbox-transaction-adapter"
import { sandboxBorrowState } from "@/app/lib/borrow-system/__tests__/borrow-account-fixtures"
import { borrowMarketFromSnapshot, emptyBorrowSystemState } from "@/app/lib/borrow-system/market-hydration"
import { buildPortfolioBorrowData } from "@/app/lib/borrow-system/read-model"
import {
  selectAllAvailableCollateralPools,
  selectBorrowableAssets,
  selectBorrowCollateralPools,
  selectBorrowMarketSummaries,
} from "@/app/lib/borrow-system/selectors"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model/types"

const state = vi.hoisted(() => ({
  wallet: "0x00000000000000000000000000000000000000aa",
  session: null as unknown,
  mode: null as string | null,
  convex: undefined as unknown,
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn() },
}))

vi.mock("next/navigation", () => ({
  useRouter: () => state.router,
  usePathname: () => "/borrow/collateral/uni-v3-weth-usdc",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({
  useAvanaIdentity: () => ({ walletId: state.wallet }),
  useBorrowSessionContext: () => state.session,
}))
vi.mock("@/app/lib/web3/wallet-gate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/web3/wallet-gate")>()),
  useWarmActionWallet: () => undefined,
}))
vi.mock("@/app/lib/fees/use-frontend-fee-rules", () => ({ useFrontendFeeRules: () => undefined }))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value, language: "EN" }),
}))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/network-mode/client")>()),
  useNetworkMode: () => state.mode,
  isSandboxPage: () => state.mode === "sandbox",
}))
// The market listing the venue link is read from (`collateralMarkets.list`).
vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useConvex: () => state.convex,
}))
vi.mock("@/app/components/action-page/action-flow-header", () => ({ ActionFlowHeader: () => null, ActionFlowSteps: () => null }))

import { BorrowActionPageClient } from "@/app/components/action-page/borrow-action-page-client"

const SLUG = "uni-v3-weth-usdc"
const POOL = `0x${"0".repeat(24)}${"ab".repeat(20)}`

const market = borrowMarketFromSnapshot(
  {
    slug: SLUG,
    scope: "pool",
    name: "WETH / USDC",
    symbol: "WETH/USDC",
    chainId: 1,
    spokeId: "uni-v3",
    venueLabel: "Uniswap v3",
    visuals: [
      { symbol: "WETH", shortLabel: "W", bgClassName: "", textClassName: "" },
      { symbol: "USDC", shortLabel: "U", bgClassName: "", textClassName: "" },
    ],
    lpPriceUsd: 1,
    suppliedUsd: 1_000_000,
    borrowedUsd: 0,
    availableUsd: 0,
    utilizationPct: 0,
    supplyApyPct: 2,
    borrowAprPct: 4,
    tvlUsd: 1_000_000,
    volumeUsd: 0,
    feesUsd: 0,
    maxLtvPct: 75,
    liquidationThresholdPct: 80,
  },
  [],
)

/** A session whose wallet holds no LP of the pool, or has one NFT of it pledged. */
function sessionWith({ pledged }: { pledged: boolean }) {
  const base = emptyBorrowSystemState(state.wallet)
  const borrowState: BorrowSystemState = {
    ...base,
    markets: { [SLUG]: market },
    accounts: {
      [state.wallet]: {
        ...base.accounts[state.wallet]!,
        collateralPositions: pledged
          ? [
              {
                id: "position-1",
                positionKey: `0x${"0".repeat(63)}1`,
                marketId: SLUG,
                collateralShares: 5_000n * 10n ** 18n,
                principalTokenAmount: 5_000n * 10n ** 18n,
                collateralEnabled: true,
              },
            ]
          : [],
      },
    },
  }
  return {
    state: borrowState,
    marketSummaries: selectBorrowMarketSummaries(borrowState, state.wallet),
    borrowableAssets: selectBorrowableAssets(borrowState, state.wallet),
    collateralPools: selectBorrowCollateralPools(borrowState, state.wallet),
    availableCollateralPools: selectAllAvailableCollateralPools(borrowState, state.wallet),
    getBorrowableAssetsForMarket: (id?: string) => selectBorrowableAssets(borrowState, state.wallet, id),
    transactionHistory: [],
    isPending: false,
    isHydrated: true,
    positionsLoaded: true,
    createIntent: (input: Record<string, unknown>) => ({ id: "intent-1", requestedAt: 0, ...input }),
    // Never settles: these tests read the card before any quote.
    previewTransaction: vi.fn(() => new Promise(() => undefined)),
    executeTransaction: vi.fn(),
  }
}

const listing = vi.fn(async (query: unknown) =>
  getFunctionName(query as never) === "collateralMarkets:list"
    ? [{ slug: SLUG, chainId: 1, pool: POOL, integrationKind: "uniswap-v3" }]
    : null,
)

function renderPledge() {
  return render(
    <BorrowActionPageClient kind="supply" embedded sidebar initialMarketId={SLUG} closeHref={`/borrow/collateral/${SLUG}`} />,
  )
}

beforeEach(() => {
  state.mode = null
  state.convex = { query: listing }
  listing.mockClear()
  state.router = { push: vi.fn(), replace: vi.fn(), back: vi.fn() }
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe("Borrow pool card with no LP in the wallet", () => {

  // In Sandbox, Get LP turns the wallet's tokens into this pool's LP in place.
  it("in Sandbox, Get LP mints the pool's LP through the session, then the button waits", async () => {
    state.mode = "sandbox"
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    let finish: () => void = () => undefined
    const getLp = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    state.session = { ...sessionWith({ pledged: false }), getLp }
    renderPledge()
    await act(async () => undefined)

    expect(screen.queryByTestId("action-status-line")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Get LP" }))
    expect(getLp).toHaveBeenCalledWith(SLUG)
    expect(screen.getByRole("button", { name: "Processing…" })).toHaveAttribute("aria-busy", "true")
    await act(async () => finish())
    expect(open).not.toHaveBeenCalled()
  })
})

// The Pledge card had a "USD" pill instead of the pool, and no balance or Max.
describe("Pledge with LP in the wallet", () => {
  // An LP position is pledged whole on a live chain: the amount is the wallet's LP, read-only, shown from the start
  // (a "0" there looked typeable but was not).
  it("names the pool and shows the wallet's whole LP position at once", async () => {
    const session = sessionWith({ pledged: false })
    session.state.accounts[state.wallet]!.walletLpBalancesUsd6 = { [SLUG]: 32_330_000_000n }
    state.session = session
    renderPledge()
    await act(async () => undefined)

    const card = screen.getAllByTestId("action-amount-card")[0]!
    expect(within(card).queryByRole("textbox")).toBeNull()
    // The pool's LP pill (both tokens' icons), as every LP field shows it, not a "USD" pill.
    expect(within(card).queryByText("USD")).toBeNull()
    expect(within(card).queryByText(/\bLP\b/)).toBeNull()
    expect(card.querySelectorAll("img[src*='weth'], img[src*='usdc']")).toHaveLength(2)
    expect(card).toHaveTextContent("32,330")
  })
})

describe("Remove collateral", () => {
  it("starts at 0%, not the whole pledged position", async () => {
    state.session = sessionWith({ pledged: true })
    render(<BorrowActionPageClient kind="remove" embedded sidebar initialMarketId={SLUG} closeHref={`/borrow/collateral/${SLUG}`} />)
    await act(async () => undefined)

    expect(screen.getByTestId("action-leverage-thumb")).toHaveTextContent("0%")
  })
})

// A pool page's Collect tab with nothing pledged offered "Pledge LP", as if pledging were what Collect does.
describe("Collect with nothing pledged", () => {
  it("says so on a disabled button, as Remove does", async () => {
    state.session = sessionWith({ pledged: false })
    render(<BorrowActionPageClient kind="claim" embedded sidebar initialMarketId={SLUG} closeHref={`/borrow/collateral/${SLUG}`} />)
    await act(async () => undefined)

    const button = screen.getByTestId("action-footer-primary")
    expect(button).toHaveTextContent("No LP pledged")
    expect(button).toBeDisabled()
    expect(screen.queryByRole("link", { name: "Pledge LP" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Pledge LP" })).toBeNull()
  })
})

/** A Sandbox wallet's Borrow session as the app's screens get it, quoting on the Sandbox's own engine. */
function sandboxSession(borrowState: BorrowSystemState, { hydrated = true }: { hydrated?: boolean } = {}) {
  const engine = new SandboxTransactionAdapter({ readState: () => borrowState as never, writeState: () => undefined })
  return {
    state: borrowState,
    marketSummaries: selectBorrowMarketSummaries(borrowState, state.wallet),
    borrowableAssets: selectBorrowableAssets(borrowState, state.wallet),
    collateralPools: selectBorrowCollateralPools(borrowState, state.wallet),
    availableCollateralPools: selectAllAvailableCollateralPools(borrowState, state.wallet),
    getBorrowableAssetsForMarket: (id?: string) => selectBorrowableAssets(borrowState, state.wallet, id),
    transactionHistory: [],
    isPending: false,
    // In Sandbox, false until the tab's engine has read the wallet.
    isHydrated: hydrated,
    positionsLoaded: hydrated,
    createIntent: (action: never) => engine.createIntent(action),
    previewTransaction: (intent: never) => engine.previewTransaction(intent),
    executeTransaction: vi.fn(),
  }
}

describe("Borrow in an Ask AI card with nothing pledged", () => {
  it("opens on a wallet LP that lends the asset, keeps the amount, and quotes the pledge and borrow together", async () => {
    state.mode = "sandbox"
    const borrowState = sandboxBorrowState()
    const marketId = largestAccount(borrowState)
    const assetId = borrowState.markets[marketId]!.relations.supportedBorrowAssetIds[0]!
    const account = borrowState.accounts[state.wallet]!
    borrowState.accounts[state.wallet] = {
      ...account,
      collateralPositions: [],
      debtPositions: [],
      walletLpBalancesUsd6: { [marketId]: 2_000_000_000n },
    }
    const session = sandboxSession(borrowState)
    const createIntent = vi.spyOn(session, "createIntent")
    state.session = session
    render(<BorrowActionPageClient kind="borrow" embedded pledgeInPlace closeHref="/ask" initialAssetId={assetId} initialAmount="10" />)

    const button = await screen.findByTestId("action-footer-primary")
    await waitFor(() => expect(button).toHaveAttribute("data-look", "ready"))
    expect(button).not.toHaveTextContent("Select pool")
    expect(screen.queryByRole("link", { name: "Pledge LP" })).toBeNull()
    expect(within(screen.getByTestId("action-amount-card")).getByRole("textbox")).toHaveValue("10")
    expect(createIntent).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "borrow", marketId, pledgeLpUsd6: 2_000_000_000n }),
    )
  })

  it("pledges the LP the question named in the borrow's batch, even with other LPs pledged", async () => {
    state.mode = "sandbox"
    const borrowState = sandboxBorrowState()
    const account = borrowState.accounts[state.wallet]!
    expect(account.collateralPositions.length).toBeGreaterThan(0)
    const pledgedIds = new Set(account.collateralPositions.map((position) => position.marketId))
    const named = Object.keys(borrowState.markets).find(
      (id) => !pledgedIds.has(id) && borrowState.markets[id]!.relations.supportedBorrowAssetIds.length > 0,
    )!
    const assetId = borrowState.markets[named]!.relations.supportedBorrowAssetIds[0]!
    borrowState.accounts[state.wallet] = { ...account, debtPositions: [], walletLpBalancesUsd6: { [named]: 2_000_000_000n } }
    const session = sandboxSession(borrowState)
    const createIntent = vi.spyOn(session, "createIntent")
    state.session = session
    render(
      <BorrowActionPageClient kind="borrow" embedded pledgeInPlace closeHref="/ask" initialMarketId={named} initialAssetId={assetId} initialAmount="10" />,
    )

    const button = await screen.findByTestId("action-footer-primary")
    await waitFor(() => expect(button).toHaveAttribute("data-look", "ready"))
    expect(screen.queryByRole("link", { name: "Pledge LP" })).toBeNull()
    expect(createIntent).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "borrow", marketId: named, pledgeLpUsd6: 2_000_000_000n }),
    )
  })
})

// An asset's page repays that asset: a debt in another token on the same pool is never its "Outstanding debt".
describe("Repay on an asset's page", () => {
  function debtAndOther() {
    state.mode = "sandbox"
    const borrowState = sandboxBorrowState()
    const debt = borrowState.accounts[state.wallet]!.debtPositions[0]!
    const owed = new Set(borrowState.accounts[state.wallet]!.debtPositions.map((position) => position.assetId))
    const other = borrowState.markets[debt.marketId!]!.relations.supportedBorrowAssetIds.find((id) => !owed.has(id))!
    state.session = sandboxSession(borrowState)
    return { debt, other }
  }

  it("shows no debt for an asset the wallet does not owe", async () => {
    const { debt, other } = debtAndOther()
    render(<BorrowActionPageClient kind="repay" embedded sidebar initialMarketId={debt.marketId} initialAssetId={other} closeHref="/borrow" />)
    await act(async () => undefined)
    expect(screen.queryByText(/Outstanding debt/)).toBeNull()
  })

  it("shows the debt of the asset it owes", async () => {
    const { debt } = debtAndOther()
    render(<BorrowActionPageClient kind="repay" embedded sidebar initialMarketId={debt.marketId} initialAssetId={debt.assetId} closeHref="/borrow" />)
    expect(await screen.findByText(/Outstanding debt/)).toBeInTheDocument()
  })
})

// A pool's Borrow opened from Portfolio lists the assets first; a pick opens the form at once. The address changes in
// place: a navigation to the page's own address could stay pending and hold the form back with it.
describe("Borrow's asset list on a pool's page", () => {
  it("opens the form on the picked asset without a navigation", async () => {
    state.mode = "sandbox"
    const borrowState = sandboxBorrowState()
    const marketId = largestAccount(borrowState)
    state.session = sandboxSession(borrowState)
    const replaceState = vi.spyOn(window.history, "replaceState")
    render(<BorrowActionPageClient kind="borrow" initialMarketId={marketId} closeHref="/portfolio?tab=borrow" />)

    const list = await screen.findByTestId("action-select-stage")
    const [first] = within(list).getAllByRole("button")
    await act(async () => fireEvent.click(first!))

    await waitFor(() => expect(screen.queryByTestId("action-select-stage")).toBeNull())
    expect(screen.getAllByTestId("action-amount-card").length).toBeGreaterThan(0)
    expect(state.router.replace).not.toHaveBeenCalled()
    expect(state.router.push).not.toHaveBeenCalled()
    expect(replaceState).toHaveBeenCalled()
  })

  // Back after a pick went to /borrow/borrow by a navigation that kept the form, amount and all; a second Back did nothing.
  it("goes Back to the asset list in place, on the same collateral, with the amount cleared", async () => {
    state.mode = "sandbox"
    const borrowState = sandboxBorrowState()
    const marketId = largestAccount(borrowState)
    state.session = sandboxSession(borrowState)
    const replaceState = vi.spyOn(window.history, "replaceState")
    render(<BorrowActionPageClient kind="borrow" initialMarketId={marketId} closeHref="/portfolio?tab=borrow" />)

    const [first] = within(await screen.findByTestId("action-select-stage")).getAllByRole("button")
    await act(async () => fireEvent.click(first!))
    await waitFor(() => expect(screen.queryByTestId("action-select-stage")).toBeNull())
    fireEvent.change(screen.getAllByRole("textbox")[0]!, { target: { value: "12" } })
    replaceState.mockClear()

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Back" })))
    const list = await screen.findByTestId("action-select-stage")
    expect(list).toBeTruthy()
    expect(state.router.replace).not.toHaveBeenCalled()
    const written = String(replaceState.mock.calls.at(-1)?.[2] ?? "")
    expect(written).not.toBe("/borrow/borrow")
    expect(written).toContain("action=borrow")
    expect(written).not.toContain("asset=")

    // A pick again opens the form empty.
    const [again] = within(list).getAllByRole("button")
    await act(async () => fireEvent.click(again!))
    await waitFor(() => expect(screen.queryByTestId("action-select-stage")).toBeNull())
    expect((screen.getAllByRole("textbox")[0] as HTMLInputElement).value).toBe("")
  })
})

/** The wallet's largest Borrow account, as Portfolio reads it. */
function largestAccount(borrowState: BorrowSystemState) {
  const [largest] = [...buildPortfolioBorrowData(borrowState, state.wallet).collateralPositions]
    .filter((supply) => supply.pool.collateralUsd > 0)
    .sort((a, b) => b.pool.collateralUsd - a.pool.collateralUsd)
  return largest!.pool.id
}

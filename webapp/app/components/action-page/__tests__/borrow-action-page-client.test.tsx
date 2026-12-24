import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { deserializeBorrowSystemState } from "@sandbox/app/lib/borrow-system/codec"
import { buildConvexBorrowSessionSeed } from "@sandbox/app/lib/borrow-system/demo-session"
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
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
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
const VENUE = `https://app.uniswap.org/explore/pools/ethereum/0x${"ab".repeat(20)}`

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
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe("Borrow pool card with no LP in the wallet", () => {
  // C44 (Josue 7 Dec 2026): the button names the DEX and carries its logo.
  it("on mainnet, opens the pool on its venue: Add on Uniswap, with the DEX's logo", async () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "1")
    vi.stubEnv("NEXT_PUBLIC_AVANA_BASE_CHAIN_ID", "8453")
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    state.session = sessionWith({ pledged: false })
    renderPledge()

    const button = await screen.findByRole("button", { name: "Add on Uniswap" })
    expect(button.querySelector("img")?.getAttribute("src")).toMatch(/\/uni\./)
    // C29: the button alone, no "No LP yet" line over it.
    expect(screen.queryByTestId("action-status-line")).toBeNull()
    expect(screen.queryByText("No LP yet")).toBeNull()
    expect(screen.queryByRole("button", { name: "Get test funds" })).toBeNull()
    // C20: no "Nothing to pledge" under the amount or on the button.
    expect(screen.queryByText("Nothing to pledge")).toBeNull()
    fireEvent.click(button)
    expect(open).toHaveBeenCalledWith(VENUE, "_blank", "noopener,noreferrer")
  })

  it("on the testnet, keeps Get test funds and reads no venue link", async () => {
    state.mode = "ethereum-sepolia"
    state.session = sessionWith({ pledged: false })
    renderPledge()

    expect(await screen.findByRole("button", { name: "Get test funds" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Add on Uniswap" })).toBeNull()
    expect(screen.queryByText("Nothing to pledge")).toBeNull()
    expect(listing).not.toHaveBeenCalled()
  })

  // C44 (Josue 7 Dec 2026): in Sandbox, Get LP turns the wallet's tokens into this pool's LP in place.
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

  it("in Sandbox, says so when Get LP fails, and offers it again", async () => {
    state.mode = "sandbox"
    const getLp = vi.fn(() => Promise.reject(new Error("INSUFFICIENT_BALANCE")))
    state.session = { ...sessionWith({ pledged: false }), getLp }
    renderPledge()
    await act(async () => undefined)

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Get LP" })))
    // No line on the card: the button says Try again, and runs Get LP again.
    expect(screen.queryByTestId("action-status-line")).toBeNull()
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Try again" })))
    expect(getLp).toHaveBeenCalledTimes(2)
  })

  // C20 (3 Dec 2026): a Sandbox session without Get LP shows the mainnet step. Its simulated pool has no address, so
  // the button opens the venue's own pools page.
  it("in Sandbox without Get LP, opens the venue's pools page", async () => {
    state.mode = "sandbox"
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    state.session = sessionWith({ pledged: false })
    renderPledge()
    await act(async () => undefined)

    expect(screen.queryByTestId("action-status-line")).toBeNull()
    expect(screen.queryByRole("button", { name: "Get test funds" })).toBeNull()
    expect(screen.queryByText("Nothing to pledge")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Add on Uniswap" }))
    expect(open).toHaveBeenCalledWith("https://app.uniswap.org/explore/pools", "_blank", "noopener,noreferrer")
    expect(listing).not.toHaveBeenCalled()
  })
})

// SQ19: the Pledge card had a "USD" pill instead of the pool, and no balance or Max.
describe("Pledge with LP in the wallet", () => {
  // An LP position is pledged whole on a live chain: the amount is filled with the wallet's LP and read-only.
  // S7-103, S7-110: it opens at 0 like Trade; one tap on the balance fills the whole position.
  it("names the pool, opens at 0, and one tap fills the wallet's whole LP position", async () => {
    const session = sessionWith({ pledged: false })
    session.state.accounts[state.wallet]!.walletLpBalancesUsd6 = { [SLUG]: 32_330_000_000n }
    state.session = session
    renderPledge()
    await act(async () => undefined)

    const card = screen.getAllByTestId("action-amount-card")[0]!
    expect(session.previewTransaction).not.toHaveBeenCalled()
    expect(screen.getByTestId("action-footer-primary")).toBeDisabled()
    fireEvent.click(within(card).getByRole("button", { name: /32,330|Max/ }))
    // The pool's LP pill (both tokens' icons), as every LP field shows it, not a "USD" pill.
    expect(within(card).queryByText("USD")).toBeNull()
    expect(within(card).getByText("LP")).toBeInTheDocument()
    expect(card.querySelectorAll("img[src*='weth'], img[src*='usdc']")).toHaveLength(2)
    expect(card).toHaveTextContent("32,330")
  })
})

// S7-103: a funded wallet read "Get test funds" for seconds, until its LP had been read.
describe("Pledge before the wallet's LP is read", () => {
  it.each(["ethereum-sepolia", "sandbox"])("on %s, never asks for funds or LP it may already hold", async (mode) => {
    state.mode = mode
    state.session = { ...sessionWith({ pledged: false }), getLp: vi.fn(), lpBalancesLoaded: false }
    renderPledge()
    await act(async () => undefined)

    expect(screen.queryByRole("button", { name: "Get test funds" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Get LP" })).toBeNull()
    expect(screen.getByTestId("action-footer-primary")).toBeDisabled()
  })
})

describe("Remove collateral", () => {
  it("starts at 0%, not the whole pledged position", async () => {
    state.session = sessionWith({ pledged: true })
    render(<BorrowActionPageClient kind="remove" embedded sidebar initialMarketId={SLUG} closeHref={`/borrow/collateral/${SLUG}`} />)
    await act(async () => undefined)

    expect(screen.getByTestId("action-leverage-thumb")).toHaveTextContent("0%")
  })

  // AN-8: an account with two LPs in the market had no position to remove from, and the sidebar's button sat on
  // "Enter a valid amount" whatever the percentage. It now links to the full page's position picker.
  it("with several pledged LPs in the market, links to the full page to choose one", async () => {
    const session = sessionWith({ pledged: true })
    const account = session.state.accounts[state.wallet]!
    const first = account.collateralPositions[0]!
    account.collateralPositions = [first, { ...first, id: "position-2", positionKey: `0x${"0".repeat(63)}2` }]
    state.session = session
    render(<BorrowActionPageClient kind="remove" embedded sidebar initialMarketId={SLUG} closeHref={`/borrow/collateral/${SLUG}`} />)
    await act(async () => undefined)

    expect(screen.queryByText("Multiple positions")).toBeNull()
    expect(screen.getByRole("link", { name: "Remove LP" })).toHaveAttribute(
      "href",
      `/actions/borrow/remove?market=${SLUG}&return=${encodeURIComponent(`/borrow/collateral/${SLUG}`)}`,
    )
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

/** Whether `later` comes after `earlier` in the page. */
const follows = (earlier: Element, later: Element) =>
  Boolean(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING)

describe("Borrow Review (M21)", () => {
  it("reads the title, then the Collateral card, then the Borrow card, as Deposit and Loop's reviews do", async () => {
    state.mode = "sandbox"
    const borrowState = sandboxBorrowState()
    const [largest] = [...buildPortfolioBorrowData(borrowState, state.wallet).collateralPositions]
      .filter((supply) => supply.pool.collateralUsd > 0)
      .sort((a, b) => b.pool.collateralUsd - a.pool.collateralUsd)
    const marketId = largest!.pool.id
    const assetId = borrowState.markets[marketId]!.relations.supportedBorrowAssetIds[0]!
    state.session = sandboxSession(borrowState)
    render(<BorrowActionPageClient kind="borrow" initialMarketId={marketId} initialAssetId={assetId} initialAmount="1" />)

    const reviewButton = await screen.findByTestId("action-footer-primary")
    await waitFor(() => expect(reviewButton).toHaveAttribute("data-look", "ready"))
    // The form: the Collateral card above the Borrow card.
    expect(follows(screen.getByTestId("action-context-selector-card"), screen.getByTestId("action-amount-card"))).toBe(true)
    fireEvent.click(reviewButton)

    const review = await screen.findByTestId("action-review-stage")
    // The page title stays above the review, in the same place as on the form (B1t); the review's one heading names its rows.
    expect(within(review).getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Position preview"])
    const collateral = within(review).getByTestId("action-context-selector-card")
    const amount = within(review).getByTestId("action-amount-card")
    expect(follows(collateral, amount)).toBe(true)
    expect(collateral).toHaveTextContent("Collateral")
    expect(amount).toHaveTextContent("Borrow")
    // One Collateral card.
    expect(screen.getAllByTestId("action-context-selector-card")).toHaveLength(1)
    // The two cards keep the form's gap between them.
    expect(within(review).getByTestId("action-review-context")).toHaveClass("gap-1")
  })
})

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

  it("pledges the LP the question named in the borrow's batch, even with other LPs pledged (22 Dec localhost)", async () => {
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

/** The wallet's largest Borrow account, as Portfolio reads it. */
function largestAccount(borrowState: BorrowSystemState) {
  const [largest] = [...buildPortfolioBorrowData(borrowState, state.wallet).collateralPositions]
    .filter((supply) => supply.pool.collateralUsd > 0)
    .sort((a, b) => b.pool.collateralUsd - a.pool.collateralUsd)
  return largest!.pool.id
}

const pickerRows = () =>
  within(screen.getByTestId("action-select-stage"))
    .getAllByRole("button")
    .map((row) => row.textContent)

describe("Borrow asset picker (M22)", () => {
  /** Sandbox's Borrow session before the tab's engine has read the wallet: the market catalog, no account yet. */
  const sandboxCatalog = () =>
    deserializeBorrowSystemState(buildConvexBorrowSessionSeed(state.wallet)) as unknown as BorrowSystemState

  it("in Sandbox, lists every market's borrowable assets at once, not Loading… until the wallet is read", () => {
    state.mode = "sandbox"
    const catalog = sandboxCatalog()
    state.session = sandboxSession(catalog, { hydrated: false })
    render(<BorrowActionPageClient kind="borrow" />)

    expect(screen.queryByTestId("action-session-loading")).toBeNull()
    expect(screen.queryByRole("button", { name: "Loading…" })).toBeNull()
    expect(pickerRows()).toHaveLength(Object.keys(catalog.assets).length)
  })

  it("in Sandbox, keeps every row once the wallet's accounts land", async () => {
    state.mode = "sandbox"
    state.session = sandboxSession(sandboxCatalog(), { hydrated: false })
    const { rerender } = render(<BorrowActionPageClient kind="borrow" />)
    const before = pickerRows()

    state.session = sandboxSession(sandboxBorrowState())
    rerender(<BorrowActionPageClient kind="borrow" />)
    await act(async () => undefined)

    // The same rows in the same order; the rate and liquidity on each row update once the wallet's accounts land.
    const asset = (row: string) => row.replace(/\d+\.\d+% APY.*$/, "")
    expect(pickerRows().map(asset)).toEqual(before.map(asset))
  })

  it("in Sandbox, opened once the wallet is read, still lists the assets of the wallet's largest account", async () => {
    state.mode = "sandbox"
    const borrowState = sandboxBorrowState()
    state.session = sandboxSession(borrowState)
    render(<BorrowActionPageClient kind="borrow" />)
    await act(async () => undefined)

    expect(pickerRows()).toHaveLength(selectBorrowableAssets(borrowState, state.wallet, largestAccount(borrowState)).length)
  })

  it("on a live network, still lists the assets of the wallet's largest account", async () => {
    state.mode = null
    const borrowState = sandboxBorrowState()
    state.session = sandboxSession(borrowState)
    render(<BorrowActionPageClient kind="borrow" />)
    await act(async () => undefined)

    const scoped = selectBorrowableAssets(borrowState, state.wallet, largestAccount(borrowState))
    expect(pickerRows()).toHaveLength(scoped.length)
    expect(scoped.length).toBeLessThan(Object.keys(borrowState.assets).length)
  })
})

// SW5 (5 Dec): the full Pledge page named no pool; it now leads with the Collateral card, as Borrow and Repay do. A pool
// page's sidebar is that pool's page, so it keeps no card.
describe("Pledge names its pool", () => {
  it("on the full page, in the Collateral card over the amount", async () => {
    state.session = sessionWith({ pledged: false })
    render(<BorrowActionPageClient kind="supply" initialMarketId={SLUG} closeHref="/portfolio" />)
    expect(await screen.findByText("Collateral")).toBeInTheDocument()
  })

  it("not again in a pool page's sidebar", async () => {
    state.session = sessionWith({ pledged: false })
    renderPledge()
    await screen.findByRole("button", { name: "Add on Uniswap" })
    expect(screen.queryByText("Collateral")).toBeNull()
  })
})

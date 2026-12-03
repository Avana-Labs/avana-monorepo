import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { borrowMarketFromSnapshot, emptyBorrowSystemState } from "@/app/lib/borrow-system/market-hydration"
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
  usePathname: () => "/borrow/markets/uni-v3-weth-usdc",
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
vi.mock("@/app/lib/fees/front-end-fee-sync", () => ({ useFrontendFeeRules: () => undefined }))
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
    <BorrowActionPageClient kind="supply" embedded sidebar initialMarketId={SLUG} closeHref={`/borrow/markets/${SLUG}`} />,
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
  it("on mainnet, opens the pool on its venue to add liquidity", async () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "1")
    vi.stubEnv("NEXT_PUBLIC_AVANA_BASE_CHAIN_ID", "8453")
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    state.session = sessionWith({ pledged: false })
    renderPledge()

    expect(screen.getByTestId("action-status-line")).toHaveTextContent(/^No LP yet$/)
    const button = await screen.findByRole("button", { name: "Add liquidity" })
    expect(screen.queryByRole("button", { name: "Get test funds" })).toBeNull()
    // C20: one status line and one button, no "Nothing to pledge" under the amount or on the button.
    expect(screen.queryByText("Nothing to pledge")).toBeNull()
    fireEvent.click(button)
    expect(open).toHaveBeenCalledWith(VENUE, "_blank", "noopener,noreferrer")
  })

  it("on the testnet, keeps Get test funds and reads no venue link", async () => {
    state.mode = "ethereum-sepolia"
    state.session = sessionWith({ pledged: false })
    renderPledge()

    expect(await screen.findByRole("button", { name: "Get test funds" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Add liquidity" })).toBeNull()
    expect(screen.queryByText("Nothing to pledge")).toBeNull()
    expect(listing).not.toHaveBeenCalled()
  })

  // C20 (3 Dec 2026): Sandbox shows the mainnet step. Its simulated pool has no address, so Add liquidity opens the
  // venue's own pools page.
  it("in Sandbox, opens the venue's pools page to add liquidity", async () => {
    state.mode = "sandbox"
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    state.session = sessionWith({ pledged: false })
    renderPledge()
    await act(async () => undefined)

    expect(screen.getByTestId("action-status-line")).toHaveTextContent(/^No LP yet$/)
    expect(screen.queryByRole("button", { name: "Get test funds" })).toBeNull()
    expect(screen.queryByText("Nothing to pledge")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Add liquidity" }))
    expect(open).toHaveBeenCalledWith("https://app.uniswap.org/explore/pools", "_blank", "noopener,noreferrer")
    expect(listing).not.toHaveBeenCalled()
  })
})

describe("Remove collateral", () => {
  it("starts at 0%, not the whole pledged position", async () => {
    state.session = sessionWith({ pledged: true })
    render(<BorrowActionPageClient kind="remove" embedded sidebar initialMarketId={SLUG} closeHref={`/borrow/markets/${SLUG}`} />)
    await act(async () => undefined)

    expect(screen.getByTestId("action-leverage-pill")).toHaveTextContent("0%")
  })
})

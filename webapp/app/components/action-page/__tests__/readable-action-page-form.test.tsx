// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model/types"
import {
  selectAllAvailableCollateralPools,
  selectBorrowableAssets,
  selectBorrowCollateralPools,
  selectBorrowMarketSummaries,
} from "@/app/lib/borrow-system/selectors"
import { CHAIN_MARKETS, WALLET, chainBorrowState } from "@/app/lib/borrow-system/__tests__/borrow-account-fixtures"

const state = vi.hoisted(() => ({ session: null as unknown }))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}))
vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({
  useAvanaIdentity: () => ({ walletId: WALLET }),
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
  useNetworkMode: () => null,
  isSandboxPage: () => false,
}))
vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useConvex: () => ({ query: async () => null }),
}))
vi.mock("@/app/components/action-page/action-flow-header", () => ({ ActionFlowHeader: () => null, ActionFlowSteps: () => null }))

import { ReadableActionPage } from "../readable-action-page"
import { installMarketAddresses } from "@/app/lib/market-address/book"
import { actionLinkState, resetActionLinksForTests } from "@/app/lib/action-system/action-links"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { openedActionsHere } from "@/app/lib/action-system/opened-from-app"

function sessionFor(borrowState: BorrowSystemState) {
  return {
    state: borrowState,
    marketSummaries: selectBorrowMarketSummaries(borrowState, WALLET),
    borrowableAssets: selectBorrowableAssets(borrowState, WALLET),
    collateralPools: selectBorrowCollateralPools(borrowState, WALLET),
    availableCollateralPools: selectAllAvailableCollateralPools(borrowState, WALLET),
    getBorrowableAssetsForMarket: (id?: string) => selectBorrowableAssets(borrowState, WALLET, id),
    transactionHistory: [],
    isPending: false,
    isHydrated: true,
    positionsLoaded: true,
    createIntent: (input: Record<string, unknown>) => ({ id: "intent-1", requestedAt: 0, ...input }),
    previewTransaction: vi.fn(() => new Promise(() => undefined)),
    executeTransaction: vi.fn(),
  }
}

const POOL_PAGE = "/borrow/sepolia/collateral/uniswap-v9-stable/band-pool"
const { small, large } = CHAIN_MARKETS

beforeAll(() => {
  // Two of the wallet's pledged markets as two bands of one pool, its page opening on the first.
  installMarketAddresses([
    { kind: "pool", id: small.slug, path: POOL_PAGE, range: "full" },
    { kind: "pool", id: large.slug, path: POOL_PAGE, range: "custom-0.99-1.01" },
  ])
})

afterEach(() => {
  cleanup()
  resetActionLinksForTests()
  window.sessionStorage.clear()
  window.history.replaceState(null, "", "/")
})

describe("a pool picked in the form of an action page", () => {
  it("is kept under the address the form writes, so a reload opens that band", async () => {
    state.session = sessionFor(chainBorrowState())
    const href = actionPagePath("borrow", "remove", { market: small.slug, return: "/portfolio" })
    expect(href).toBe(`${POOL_PAGE}?action=remove`)
    window.history.replaceState(null, "", href)
    render(<ReadableActionPage product="borrow" kind="remove" href={href} moves={{}} initialMarketId={small.slug} />)
    await act(async () => undefined)
    expect(screen.getByTestId("action-context-selector-card")).toHaveTextContent(small.name)

    fireEvent.click(screen.getByTestId("action-context-selector-card"))
    const dialog = screen.getByRole("dialog", { name: "Select pool" })
    const row = within(dialog)
      .getAllByRole("button")
      .find((button) => button.textContent?.includes(large.name))!
    await act(async () => fireEvent.click(row))

    const written = `${POOL_PAGE}?action=remove&range=custom`
    expect(`${window.location.pathname}${window.location.search}`).toBe(written)
    expect(openedActionsHere()).toContain(written)
    // A reload: this tab's links are gone, the kept ones are read.
    resetActionLinksForTests()
    expect(actionLinkState(written)).toMatchObject({ market: large.slug, return: "/portfolio" })
    expect(actionLinkState(href)?.market).toBe(small.slug)
  })
})

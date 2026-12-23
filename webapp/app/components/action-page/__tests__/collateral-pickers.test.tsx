import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model/types"
import { buildPortfolioBorrowData } from "@/app/lib/borrow-system/read-model"
import {
  selectAllAvailableCollateralPools,
  selectBorrowableAssets,
  selectBorrowCollateralPools,
  selectBorrowMarketSummaries,
} from "@/app/lib/borrow-system/selectors"
import {
  CHAIN_MARKETS,
  WALLET,
  chainBorrowState,
  sandboxBorrowState,
} from "@/app/lib/borrow-system/__tests__/borrow-account-fixtures"

const state = vi.hoisted(() => ({ session: null as unknown, push: vi.fn(), replace: vi.fn() }))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: state.push, replace: state.replace, back: vi.fn() }),
  usePathname: () => "/actions/borrow/borrow",
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({
  useAvanaIdentity: () => ({ walletId: "0x00000000000000000000000000000000000000aa" }),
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

import { BorrowActionPageClient } from "@/app/components/action-page/borrow-action-page-client"

/** The Borrow session the app's screens get, on chain or in Sandbox, over one wallet's state. */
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

type Kind = "borrow" | "repay" | "remove" | "claim"

async function renderAction(borrowState: BorrowSystemState, kind: Kind, initialMarketId?: string) {
  state.session = sessionFor(borrowState)
  render(<BorrowActionPageClient kind={kind} embedded closeHref="/borrow" initialMarketId={initialMarketId} />)
  await act(async () => undefined)
}

const nameOf = (borrowState: BorrowSystemState, id: string) => borrowState.markets[id]!.display.name
const card = () => screen.getByTestId("action-context-selector-card")

/** Opens the card's picker and reads its rows, top to bottom (not the dialog's Close button). */
function openPicker(title: string) {
  fireEvent.click(card())
  const dialog = screen.getByRole("dialog", { name: title })
  const rows = within(dialog)
    .queryAllByRole("button")
    // The header's Close is an icon button (named by its aria-label), not a row.
    .filter((button) => button.getAttribute("aria-label") !== "Close")
    .map((button) => button.textContent?.trim() ?? "")
    .filter((text) => text !== "Close")
  return { dialog, rows }
}

const PICKER_TITLES: Record<Kind, string> = {
  borrow: "Select pool",
  claim: "Select pool",
  remove: "Select pool",
  repay: "Select pool",
}

beforeEach(() => {
  state.push.mockReset()
  state.replace.mockReset()
})
afterEach(cleanup)

describe("C15 Borrow pickers, chain accounts", () => {
  const borrowState = chainBorrowState()
  const name = (id: string) => nameOf(borrowState, id)

  it("Borrow lists the pledges largest first, then the LP in the wallet, and links to every market", async () => {
    await renderAction(borrowState, "borrow")
    const { dialog, rows } = openPicker("Select pool")
    const listed = rows.filter((text) => /\//.test(text))
    expect(listed).toHaveLength(3)
    expect(listed[0]).toContain(name(CHAIN_MARKETS.large.slug))
    expect(listed[1]).toContain(name(CHAIN_MARKETS.small.slug))
    expect(listed[1]).toContain("Health factor 2.00")
    expect(listed[2]).toContain(name(CHAIN_MARKETS.wallet.slug))
    expect(within(dialog).getByText("In your wallet")).toBeInTheDocument()
    expect(within(dialog).queryByText(name(CHAIN_MARKETS.empty.slug))).toBeNull()
    expect(within(dialog).getByRole("link", { name: "Browse all markets" })).toHaveAttribute("href", "/borrow")
  })

  it("Borrow opens on the largest account, never a market the wallet holds nothing in", async () => {
    await renderAction(borrowState, "borrow")
    expect(card()).toHaveTextContent(name(CHAIN_MARKETS.large.slug))
    cleanup()
    await renderAction(borrowState, "borrow", CHAIN_MARKETS.empty.slug)
    expect(card()).toHaveTextContent(name(CHAIN_MARKETS.large.slug))
  })

  it("Borrow keeps a linked market the wallet holds something in", async () => {
    await renderAction(borrowState, "borrow", CHAIN_MARKETS.small.slug)
    expect(card()).toHaveTextContent(name(CHAIN_MARKETS.small.slug))
    cleanup()
    // LP in the wallet but none pledged: kept, and its next step is to pledge it.
    await renderAction(borrowState, "borrow", CHAIN_MARKETS.wallet.slug)
    expect(card()).toHaveTextContent(name(CHAIN_MARKETS.wallet.slug))
    // The button pledges it; no "No LP pledged" line repeats that (C29).
    expect(screen.queryByTestId("action-status-line")).toBeNull()
  })

  it("choosing LP in the wallet opens Pledge on its market", async () => {
    await renderAction(borrowState, "borrow")
    const { dialog } = openPicker("Select pool")
    fireEvent.click(within(dialog).getByRole("button", { name: new RegExp(name(CHAIN_MARKETS.wallet.slug)) }))
    expect(state.push).toHaveBeenCalledWith(expect.stringContaining(`/actions/borrow/supply?market=${CHAIN_MARKETS.wallet.slug}`))
  })

  it.each([
    ["remove", [CHAIN_MARKETS.large.slug, CHAIN_MARKETS.small.slug], CHAIN_MARKETS.large.slug],
    // Collect lists every pledge, the one with fees first.
    ["claim", [CHAIN_MARKETS.large.slug, CHAIN_MARKETS.small.slug], CHAIN_MARKETS.large.slug],
    ["repay", [CHAIN_MARKETS.small.slug], CHAIN_MARKETS.small.slug],
  ] as const)("%s lists only what the wallet holds there, largest first, and opens on the largest", async (kind, order, first) => {
    await renderAction(borrowState, kind)
    expect(card()).toHaveTextContent(name(first))
    const { dialog, rows } = openPicker(PICKER_TITLES[kind])
    const listed = rows.filter((text) => /\//.test(text))
    expect(listed).toHaveLength(order.length)
    order.forEach((id, index) => expect(listed[index]).toContain(name(id)))
    expect(within(dialog).queryByText(name(CHAIN_MARKETS.empty.slug))).toBeNull()
    expect(within(dialog).queryByText(name(CHAIN_MARKETS.wallet.slug))).toBeNull()
    expect(within(dialog).queryByRole("link", { name: "Browse all markets" })).toBeNull()
  })

  it.each([
    ["repay", CHAIN_MARKETS.large.slug, CHAIN_MARKETS.small.slug],
  ] as const)("%s gives up a linked market the wallet holds nothing in for its largest account", async (kind, linked, opened) => {
    await renderAction(borrowState, kind, linked)
    expect(card()).toHaveTextContent(name(opened))
  })

  // Remove opens the market its link names, pledged there or not, and says nothing is pledged there: it opened weETH /
  // ETH for a crvUSD / USDC link and rewrote the address (22 Dec review).
  it("remove keeps a linked market the wallet holds nothing in", async () => {
    await renderAction(borrowState, "remove", CHAIN_MARKETS.empty.slug)
    expect(card()).toHaveTextContent(name(CHAIN_MARKETS.empty.slug))
    expect(card()).not.toHaveTextContent(name(CHAIN_MARKETS.large.slug))
  })

  it("a wallet with nothing pledged and no LP lists nothing, links to every market, and its picker says so", async () => {
    const empty: BorrowSystemState = {
      ...borrowState,
      accounts: {
        [WALLET]: {
          ...borrowState.accounts[WALLET]!,
          walletLpBalancesUsd6: {},
          collateralPositions: [],
          debtPositions: [],
          rewardPositions: [],
        },
      },
    }
    await renderAction(empty, "borrow")
    // The card names no market: its placeholder reads 0.
    expect(card().textContent).not.toMatch(/\//)
    expect(screen.queryByTestId("action-status-line")).toBeNull()
    const { dialog } = openPicker("Select pool")
    expect(within(dialog).getByText("No LP yet")).toBeInTheDocument()
    expect(within(dialog).getByRole("link", { name: "Browse all markets" })).toBeInTheDocument()
  })
})

describe("C15 Borrow pickers, Sandbox accounts", () => {
  const borrowState = sandboxBorrowState()
  const name = (id: string) => nameOf(borrowState, id)
  const portfolio = buildPortfolioBorrowData(borrowState, WALLET)
  const accounts = [...portfolio.collateralPositions]
    .filter((supply) => supply.pool.collateralUsd > 0)
    .sort((a, b) => b.pool.collateralUsd - a.pool.collateralUsd)
  const lpMarket = Object.keys(borrowState.accounts[WALLET]!.walletLpBalancesUsd6)[0]!
  const held = new Set([...accounts.map((supply) => supply.pool.id), lpMarket])
  // Markets the wallet holds nothing in, whose names no held market shares (a pair can list on several venues).
  const heldNames = new Set([...held].map((id) => name(id)))
  const empty = Object.keys(borrowState.markets).filter((id) => !held.has(id) && !heldNames.has(name(id)))

  it("Borrow lists Portfolio's accounts largest first, then the LP in the wallet, and nothing else", async () => {
    await renderAction(borrowState, "borrow")
    const { dialog, rows } = openPicker("Select pool")
    expect(rows).toHaveLength(accounts.length + 1)
    accounts.forEach((supply, index) => expect(rows[index]).toContain(supply.pool.name))
    expect(rows.at(-1)).toContain(name(lpMarket))
    expect(empty.length).toBeGreaterThan(0)
    for (const id of empty) expect(within(dialog).queryByText(name(id))).toBeNull()
  })

  it("Borrow opens on Portfolio's largest account, also from a link to an empty market", async () => {
    await renderAction(borrowState, "borrow")
    expect(card()).toHaveTextContent(accounts[0]!.pool.name)
    cleanup()
    await renderAction(borrowState, "borrow", empty[0])
    expect(card()).toHaveTextContent(accounts[0]!.pool.name)
    cleanup()
    const smallest = accounts.at(-1)!
    await renderAction(borrowState, "borrow", smallest.pool.id)
    expect(card()).toHaveTextContent(smallest.pool.name)
  })

  it("Remove opens on the largest account and lists only the pledges", async () => {
    await renderAction(borrowState, "remove")
    expect(card()).toHaveTextContent(accounts[0]!.pool.name)
    const { rows } = openPicker("Select pool")
    expect(rows).toHaveLength(accounts.length)
    accounts.forEach((supply, index) => expect(rows[index]).toContain(supply.pool.name))
  })

  it("Repay lists the debts largest first and opens on the largest", async () => {
    const owed = new Map<string, number>()
    for (const debt of portfolio.debtPositions) owed.set(debt.pool.id, (owed.get(debt.pool.id) ?? 0) + debt.borrowedUsd)
    const debts = [...owed].sort((a, b) => b[1] - a[1])
    await renderAction(borrowState, "repay")
    expect(card()).toHaveTextContent(name(debts[0]![0]))
    const { rows } = openPicker("Select pool")
    expect(rows).toHaveLength(debts.length)
    debts.forEach(([id], index) => expect(rows[index]).toContain(name(id)))
  })
})

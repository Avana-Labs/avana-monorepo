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
  usePathname: () => "/actions/borrow",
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

beforeEach(() => {
  state.push.mockReset()
  state.replace.mockReset()
})
afterEach(cleanup)

describe("Borrow pickers, chain accounts", () => {
  const borrowState = chainBorrowState()
  const name = (id: string) => nameOf(borrowState, id)

  it("Borrow opens on the largest account, never a market the wallet holds nothing in", async () => {
    await renderAction(borrowState, "borrow")
    expect(card()).toHaveTextContent(name(CHAIN_MARKETS.large.slug))
    cleanup()
    await renderAction(borrowState, "borrow", CHAIN_MARKETS.empty.slug)
    expect(card()).toHaveTextContent(name(CHAIN_MARKETS.large.slug))
  })
})

describe("Borrow pickers, Sandbox accounts", () => {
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

import { act, cleanup, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { BorrowSystemState } from "@/app/lib/borrow-system/model/types"
import {
  selectAllAvailableCollateralPools,
  selectBorrowableAssets,
  selectBorrowCollateralPools,
  selectBorrowMarketSummaries,
} from "@/app/lib/borrow-system/selectors"
import { CHAIN_MARKETS, WALLET, chainBorrowState } from "@/app/lib/borrow-system/__tests__/borrow-account-fixtures"
import { TransactAccessContext } from "@/app/lib/transact-access"

const state = vi.hoisted(() => ({ session: null as unknown }))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/",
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
import { HomeBorrowLoadingPanel, type HomeBorrowLoadingKind } from "../home-borrow-loading"
import { HomeWorkspaceCard } from "../home-workspace-card"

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

/** The boxes in the form's stack, its button's words and whether the cost line is there. */
function formShape() {
  const stack = screen.getByTestId("swap-style-field-stack")
  return {
    boxes: [...stack.children].map((box) => box.getAttribute("data-testid")),
    labels: [...stack.children].map(
      (box) => box.querySelector(".text-muted-foreground")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
    ),
    button: screen.getByTestId("action-footer-primary").textContent,
    costLine: screen.queryAllByText(/Avana fee/).length > 0,
  }
}

const KINDS: HomeBorrowLoadingKind[] = ["borrow", "repay", "claim", "remove"]

afterEach(cleanup)

describe("Trade tab waiting forms", () => {
  state.session = sessionFor(chainBorrowState())

  for (const access of ["ready", "guest"] as const) {
    it.each(KINDS)(`%s waits as its full loaded form (${access})`, async (kind) => {
      const wrap = (node: React.ReactNode) =>
        access === "guest" ? <TransactAccessContext.Provider value="guest">{node}</TransactAccessContext.Provider> : node

      render(wrap(<HomeBorrowLoadingPanel kind={kind} />))
      const waiting = formShape()
      cleanup()

      render(wrap(<BorrowActionPageClient kind={kind} embedded layout="home" closeHref="/" />))
      await act(async () => undefined)
      const loaded = formShape()

      // Every tab waits on "Select pool"; loaded, Repay opens on the wallet's lone debt and asks for an amount.
      if (kind === "repay" && access === "ready") {
        expect(waiting).toEqual({ ...loaded, button: "Select pool" })
        expect(loaded.button).toBe("Enter amount")
      } else expect(waiting).toEqual(loaded)
      // No fee or gas line before an amount, waiting or loaded.
      expect(waiting.costLine).toBe(false)
      // Collateral and its amount or share; Collect has the Collateral box alone.
      expect(waiting.boxes).toHaveLength(kind === "claim" ? 1 : 2)
    })
  }

  it("waits on the same button on every tab, never \"Enter amount\"", () => {
    const buttons = KINDS.map((kind) => {
      render(<HomeBorrowLoadingPanel kind={kind} />)
      const text = screen.getByTestId("action-footer-primary").textContent
      cleanup()
      return text
    })
    expect(new Set(buttons)).toEqual(new Set(["Select pool"]))
  })

  it("keeps the Remove share as a slider, never an amount box", () => {
    render(<HomeBorrowLoadingPanel kind="remove" />)
    const stack = screen.getByTestId("swap-style-field-stack")
    expect(within(stack).getByTestId("action-leverage-ruler")).toBeInTheDocument()
    expect(within(stack).queryByTestId("action-amount-card")).toBeNull()
  })

  it.each(KINDS)("%s keeps its one main button in the bar pinned below lg, as Swap does", async (kind) => {
    render(
      <HomeWorkspaceCard mode={kind} onModeChange={() => undefined}>
        <BorrowActionPageClient kind={kind} embedded layout="home" closeHref="/" />
      </HomeWorkspaceCard>,
    )
    await act(async () => undefined)
    const bars = screen.getAllByTestId("action-footer")
    expect(bars).toHaveLength(1)
    expect(bars[0]).toHaveAttribute("data-pinned", "true")
    expect(bars[0]!.className).toContain("max-lg:fixed")
    expect(screen.getByTestId("home-pinned-button-room").className).toContain("lg:hidden")
  })
})

// Each tab is its own form: a tab switch opens the next one on the pool the last one was on, whenever the wallet holds something there for it.
describe("the home card's pool across its tabs", () => {
  const card = () => screen.getByTestId("home-workspace-card").textContent ?? ""
  const renderTab = (kind: HomeBorrowLoadingKind, kept?: string) =>
    render(
      <HomeWorkspaceCard mode={kind} onModeChange={() => undefined}>
        <BorrowActionPageClient kind={kind} embedded layout="home" closeHref="/" keptMarketId={kept} />
      </HomeWorkspaceCard>,
    )

  it.each(["remove", "claim"] as const)("%s opens on the kept pool", async (kind) => {
    state.session = sessionFor(chainBorrowState())
    renderTab(kind, CHAIN_MARKETS.large.slug)
    await act(async () => undefined)
    expect(card()).toContain(CHAIN_MARKETS.large.name)
    expect(screen.getByTestId("action-footer-primary").textContent).not.toBe("Select pool")
  })

  it("stays on Select pool for a pool the wallet holds nothing in", async () => {
    state.session = sessionFor(chainBorrowState())
    renderTab("remove", CHAIN_MARKETS.empty.slug)
    await act(async () => undefined)
    expect(card()).not.toContain(CHAIN_MARKETS.empty.name)
    expect(screen.getByTestId("action-footer-primary").textContent).toBe("Select pool")
  })

  it("repays the kept pool's debt when the wallet owes in more than one", async () => {
    const borrowState = chainBorrowState()
    const account = borrowState.accounts[WALLET]!
    const [debt] = account.debtPositions
    account.debtPositions = [
      debt!,
      { ...debt!, id: "debt-2", marketId: CHAIN_MARKETS.large.slug, debtSharesUsd6: 7_000_000_000n, principalBorrowedUsd6: 7_000_000_000n },
    ]
    state.session = sessionFor(borrowState)
    renderTab("repay", CHAIN_MARKETS.large.slug)
    await act(async () => undefined)
    expect(card()).toContain(CHAIN_MARKETS.large.name)
    console.warn("CARD", card())
    expect(card()).toMatch(/Outstanding debt: \$7,000\.00/)
  })
})

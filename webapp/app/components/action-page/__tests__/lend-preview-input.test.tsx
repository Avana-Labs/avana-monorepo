import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

const fixture = vi.hoisted(() => {
  const market = { marketId: "usdc", asset: { symbol: "USDC" }, assetPriceUsd: 1 }
  const tsla = { marketId: "tsla", asset: { symbol: "TSLA" }, assetPriceUsd: 300 }
  const pending: ((value: unknown) => void)[] = []
  return {
    pending,
    warmActionWallet: vi.fn(),
    replaceActionAddress: vi.fn(),
    session: {
      state: { markets: { usdc: market, tsla }, positions: {}, walletBalances: { alice: { usdc: 100, tsla: 1 } } },
      transactionHistory: [],
      createIntent: (action: unknown) => action,
      previewTransaction: vi.fn(() => new Promise((resolve) => pending.push(resolve))),
    },
  }
})

vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({
  useAvanaIdentity: () => ({ walletId: "alice" }),
  useLendSessionContext: () => fixture.session,
}))
vi.mock("@/app/lib/action-system/action-links", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/action-system/action-links")>()),
  replaceActionAddress: fixture.replaceActionAddress,
}))
vi.mock("@/app/lib/fees/use-frontend-fee-rules", () => ({ useFrontendFeeRules: () => undefined }))
vi.mock("@/app/lib/web3/wallet-gate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/web3/wallet-gate")>()),
  useWarmActionWallet: fixture.warmActionWallet,
}))
vi.mock("@/app/lib/web3/use-action-network-guard", () => ({ useActionNetworkGuard: () => ({ isWrongNetwork: false }) }))
vi.mock("@/app/lib/lend-system/resolve-lend-context", () => ({
  lendDepositSelectItems: () => [],
  lendWithdrawSelectItems: () => [],
}))
vi.mock("@/app/lib/prices/token-prices-context", () => ({ useCanonicalPriceFor: () => () => 1 }))
vi.mock("@/app/lib/action-system/adapters/lend-preview-mapper", () => ({
  mapLendDepositPreviewToActionUi: () => ({ allowed: true, metrics: [] }),
  mapLendWithdrawPreviewToActionUi: () => ({ allowed: true, metrics: [] }),
  depositAmountToSend: (typed: number) => typed,
}))
vi.mock("@/app/components/action-page/action-page-shell", () => ({
  ActionPageShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
vi.mock("@/app/components/action-page/action-review-stage", () => ({
  ActionReviewStage: () => <div>Review opened</div>,
}))
vi.mock("@/app/components/action-page/action-configure-stage", () => ({
  ActionConfigureStage: ({
    amount,
    onAmountChange,
    preview,
    onPrimary,
    onAssetSelect,
  }: {
    amount: string
    onAmountChange: (value: string) => void
    preview: { allowed: boolean } | null
    onPrimary: () => void
    onAssetSelect?: (id: string) => void
  }) => (
    <>
      <button onClick={() => onAssetSelect?.("tsla")}>Pick TSLA</button>
      <input aria-label="Amount" value={amount} onChange={(event) => onAmountChange(event.target.value)} />
      <button disabled={!preview?.allowed} onClick={onPrimary}>
        Review
      </button>
    </>
  ),
}))

import { LendActionPageClient } from "../lend-action-page-client"

afterEach(() => {
  cleanup()
  fixture.pending.length = 0
  vi.clearAllMocks()
})

describe("deposit preview attribution", () => {
  it("revokes Review immediately and rejects a late preview for the previous input", async () => {
    render(<LendActionPageClient kind="deposit" embedded initialMarketId="usdc" initialAmount="1" />)
    await waitFor(() => expect(fixture.pending).toHaveLength(1))
    await act(async () => fixture.pending[0]!({}))
    expect(screen.getByRole("button", { name: "Review" })).toBeEnabled()
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "2" } })
    expect(screen.getByRole("button", { name: "Review" })).toBeDisabled()
    await waitFor(() => expect(fixture.pending).toHaveLength(2))
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "0" } })
    await act(async () => fixture.pending[1]!({}))
    expect(screen.getByRole("button", { name: "Review" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "Review" }))
    expect(screen.queryByText("Review opened")).toBeNull()
  })
})

// A full deposit page names its asset in the address: picking another one there writes it, so a reload keeps it.
describe("deposit asset picker", () => {
  it("writes the picked asset into the full page's address", () => {
    render(<LendActionPageClient kind="deposit" initialMarketId="usdc" />)
    fireEvent.click(screen.getByRole("button", { name: "Pick TSLA" }))
    expect(fixture.replaceActionAddress).toHaveBeenCalledWith(expect.stringMatching(/tsla/))
  })

  it("leaves the address alone for a form inside another page", () => {
    render(<LendActionPageClient kind="deposit" embedded initialMarketId="usdc" />)
    fireEvent.click(screen.getByRole("button", { name: "Pick TSLA" }))
    expect(fixture.replaceActionAddress).not.toHaveBeenCalled()
  })
})

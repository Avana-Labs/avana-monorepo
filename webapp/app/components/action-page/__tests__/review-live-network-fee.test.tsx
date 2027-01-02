import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"

// The cost row shows the gas it was given, so the test reads which figure the review used.
vi.mock("@/app/lib/action-system/network-cost", async (original) => {
  const actual = await original<typeof import("@/app/lib/action-system/network-cost")>()
  return {
    ...actual,
    useNetworkCostLabel: (action: Parameters<typeof actual.actionGasUnits>[0] | undefined, options: Parameters<typeof actual.actionGasUnits>[1]) =>
      action ? `${actual.actionGasUnits(action, options)} gas` : undefined,
    useEthShortfall: () => false,
  }
})

import { ACTION_GAS_UNITS } from "@/app/lib/action-system/network-cost"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { ActionConfigureStage } from "@/app/components/action-page/action-configure-stage"

const preview: ActionPreviewUi = {
  allowed: true,
  amountLabel: "100 USDC",
  amountUsdLabel: "$100.00",
  rateLabel: "Borrow APY",
  rateValue: "5.20%",
  marketLabel: "Market",
  marketValue: "USDC · Core",
  balanceLabel: "Available to Borrow",
  balanceValue: "$5,000.00",
  maxAmount: 5000,
  metrics: [],
  platformFeeLabel: "$0.00",
  risk: null,
  blockedReason: null,
  validationErrors: [],
  warnings: [],
}

afterEach(cleanup)

function deferred() {
  let resolve!: (units: number | null) => void
  const promise = new Promise<number | null>((done) => (resolve = done))
  return { promise, resolve }
}

describe("the review's network fee", () => {
  it("shows the action's usual gas while the live read loads, then the gas of the calls the wallet will get", async () => {
    const read = deferred()
    const liveGas = vi.fn(() => read.promise)
    render(<ActionReviewStage title="Review" preview={{ ...preview, liveGas }} networkCost="borrow" onPrimary={() => undefined} />)
    expect(screen.getByText(`${ACTION_GAS_UNITS.borrow} gas`)).toBeInTheDocument()
    await act(async () => read.resolve(412_345))
    expect(screen.getByText("412345 gas")).toBeInTheDocument()
    expect(liveGas).toHaveBeenCalledTimes(1)
  })

  it("keeps the usual gas when the live read fails, never a zero", async () => {
    const liveGas = vi.fn(async () => {
      throw new Error("node down")
    })
    render(<ActionReviewStage title="Review" preview={{ ...preview, liveGas }} networkCost="borrow" onPrimary={() => undefined} />)
    await act(async () => undefined)
    expect(screen.getByText(`${ACTION_GAS_UNITS.borrow} gas`)).toBeInTheDocument()
  })

  it("keeps the usual gas when the chain cannot tell", async () => {
    render(<ActionReviewStage title="Review" preview={{ ...preview, liveGas: async () => null }} networkCost="borrow" onPrimary={() => undefined} />)
    await act(async () => undefined)
    expect(screen.getByText(`${ACTION_GAS_UNITS.borrow} gas`)).toBeInTheDocument()
  })

  it("keeps the last live figure while a refreshed quote's read loads, so the row never jumps back", async () => {
    const next = deferred()
    const { rerender } = render(<ActionReviewStage title="Review" preview={preview} liveGas={async () => 2_400_000} networkCost="loop-open" onPrimary={() => undefined} />)
    await act(async () => undefined)
    expect(screen.getByText("2400000 gas")).toBeInTheDocument()
    rerender(<ActionReviewStage title="Review" preview={preview} liveGas={() => next.promise} networkCost="loop-open" onPrimary={() => undefined} />)
    expect(screen.getByText("2400000 gas")).toBeInTheDocument()
    await act(async () => next.resolve(2_500_000))
    expect(screen.getByText("2500000 gas")).toBeInTheDocument()
  })

  it("reads nothing for an action without a network cost (a signed swap order)", () => {
    const liveGas = vi.fn(async () => 1)
    render(<ActionReviewStage title="Review" preview={{ ...preview, liveGas }} onPrimary={() => undefined} />)
    expect(liveGas).not.toHaveBeenCalled()
  })
})

// The form read the action's usual gas ($1.20) while its review read the calls' own ($1.09).
describe("the form's network fee", () => {
  it("shows the review's live gas, from one shared read", async () => {
    const read = deferred()
    const liveGas = vi.fn(() => read.promise)
    const shown = { ...preview, liveGas }
    render(
      <ActionConfigureStage stage="configure" verb="Borrow" amount="100" onAmountChange={() => undefined} preview={shown} assetSymbol="USDC" networkCost="borrow" onPrimary={() => undefined} />,
    )
    await act(async () => read.resolve(412_345))
    expect(screen.getAllByText(/412345 gas/).length).toBeGreaterThan(0)
    cleanup()
    render(<ActionReviewStage title="Review" preview={shown} networkCost="borrow" onPrimary={() => undefined} />)
    await act(async () => undefined)
    expect(screen.getByText("412345 gas")).toBeInTheDocument()
    expect(liveGas).toHaveBeenCalledTimes(1)
  })
})

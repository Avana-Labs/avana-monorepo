import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { ActionWalletSteps } from "@/app/components/action-page/action-wallet-steps"
import { refreshAtomicBatching, setAtomicBatchProbe } from "@/app/lib/routers/atomic-batch"
import { reportWalletStep, resetWalletStepProgress, type WalletStep } from "@/app/lib/routers/wallet-steps"

const USDT = "0x00000000000000000000000000000000000000e2" as const

const firstRepay: WalletStep[] = [
  { kind: "reset", token: USDT, symbol: "USDT", oneTime: true },
  { kind: "approve", token: USDT, symbol: "USDT", oneTime: true },
  { kind: "signature" },
  { kind: "transaction" },
]

beforeEach(() => setAtomicBatchProbe(async () => false))

afterEach(async () => {
  cleanup()
  resetWalletStepProgress()
  await act(() => refreshAtomicBatching())
  setAtomicBatchProbe(undefined)
})

describe("ActionWalletSteps", () => {
  it("lists every wallet prompt in order, tagging the one-time setup", () => {
    render(<ActionWalletSteps steps={firstRepay} actionLabel="Repay" />)
    const lines = screen.getAllByTestId("action-wallet-step").map((line) => line.textContent)
    expect(lines).toEqual([
      "1One-time setup · Reset USDT allowanceOne-time",
      "2One-time setup · Allow USDT for Permit2One-time",
      "3Sign · Authorise this transfer (no gas)",
      "4Confirm · Repay",
    ])
    expect(screen.getAllByRole("button", { name: "More information about One-time" })).toHaveLength(2)
  })

  it("shows one line, Confirm in wallet, for a wallet that sends atomic batches", async () => {
    setAtomicBatchProbe(async () => true)
    render(<ActionWalletSteps steps={firstRepay} actionLabel="Repay" live />)
    expect(await screen.findByText("Confirm in wallet")).toBeInTheDocument()
    const lines = () => screen.getAllByTestId("action-wallet-step")
    expect(lines().map((line) => line.textContent)).toEqual(["Confirm in walletPending"])
    act(() => reportWalletStep({ kind: "transaction", phase: "waiting" }))
    expect(lines()[0]!.dataset.status).toBe("waiting")
  })

  it("shows nothing when the plan is only the transaction", () => {
    render(<ActionWalletSteps steps={[{ kind: "transaction" }]} actionLabel="Repay" />)
    expect(screen.queryByTestId("action-wallet-steps")).not.toBeInTheDocument()
  })

  it("marks each prompt pending, waiting for the wallet, or done while the action runs", () => {
    render(<ActionWalletSteps steps={firstRepay} actionLabel="Repay" live />)
    const statuses = () => screen.getAllByTestId("action-wallet-step").map((line) => line.dataset.status)
    expect(statuses()).toEqual(["pending", "pending", "pending", "pending"])
    act(() => {
      reportWalletStep({ kind: "reset", token: USDT, phase: "waiting" })
      reportWalletStep({ kind: "reset", token: USDT, phase: "done" })
      reportWalletStep({ kind: "approve", token: USDT, phase: "waiting" })
    })
    expect(statuses()).toEqual(["done", "waiting", "pending", "pending"])
    expect(screen.getByText("Waiting for wallet")).toBeInTheDocument()
  })
})

import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ActionMetricsBlock } from "@/app/components/action-page/action-metrics"
import { ActionSuccessStage } from "@/app/components/action-page/action-success-stage"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { syntheticBlockFromTime } from "@/app/lib/action-system/synthetic-receipt"
import { resetIntentTokenHintsForTests } from "@/app/lib/activity/intent-token-hints"

// The receipt reads no chain here: block and date stay empty.
vi.mock("@/app/lib/chain/public-client", () => ({ chainPublicClient: () => null }))

// jsdom does not advance performance.now() inside its rAF loop, so mount
// animations (AnimatedTextValue) never settle. Drive rAF with a far-future
// timestamp so the animation completes in a single frame.
beforeEach(() => {
  vi.stubGlobal(
    "requestAnimationFrame",
    (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now() + 100000), 0) as unknown as number,
  )
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("ActionMetricsBlock", () => {
  it("renders health factor rows with heart styling on after value", async () => {
    render(
      <ActionMetricsBlock
        rows={[
          {
            id: "health-factor",
            label: "Health factor",
            value: "6.59 → 1.08",
            before: "6.59",
            after: "1.08",
            tone: "warning",
          },
        ]}
      />,
    )

    expect(screen.getByTestId("action-health-factor-bar")).toBeInTheDocument()
    expect(screen.getByTestId("action-health-factor-card")).toBeInTheDocument()
    // The after value animates from the before value on mount, so wait for it to settle.
    await waitFor(() => expect(screen.getAllByText("1.08").length).toBeGreaterThan(0))
  })
})

describe("ActionSuccessStage", () => {
  it("renders receipt card when receipt context is provided", async () => {
    render(
      <DisplayPreferencesProvider>
        <ActionSuccessStage
          closeHref="/borrow"
          success={{
            title: "Borrow successful",
            description: "$1,000 processed.",
            receiptHash: "sim-123",
            metrics: [],
            primaryCtaLabel: "View borrow dashboard",
            primaryCtaHref: "/borrow",
            secondaryCtaLabel: "Done",
            receiptContext: {
              verb: "Borrow",
              amountLabel: "1000.00 USDC",
              rateLabel: "Borrow APY",
              rateValue: "7.04%",
              marketValue: "USDC · Core",
            },
          }}
        />
      </DisplayPreferencesProvider>,
    )

    expect(screen.getByTestId("action-success-stage")).toBeInTheDocument()
    expect(screen.getByText("Confirmed")).toBeInTheDocument()
    // amountLabel animates on mount; wait for the final value to settle.
    await waitFor(() => expect(screen.getByText("1000.00 USDC")).toBeInTheDocument())
  })

  it("omits the rate receipt row when the action has no rate (pledge)", async () => {
    render(
      <DisplayPreferencesProvider>
        <ActionSuccessStage
          closeHref="/borrow"
          success={{
            title: "Pledge successful",
            // The long receipt, which only an action that asks for it still gets.
            compactReceipt: false,
            description: "1.000000 ETH processed.",
            receiptHash: "sim-456",
            metrics: [],
            primaryCtaLabel: "View borrow dashboard",
            primaryCtaHref: "/borrow",
            secondaryCtaLabel: "Done",
            receiptContext: {
              verb: "Pledge",
              amountLabel: "1.000000 ETH",
              rateLabel: "",
              rateValue: "",
              marketValue: "ETH · USDC",
              platformFeeUsd: 0.4,
            },
          }}
        />
      </DisplayPreferencesProvider>,
    )

    // The verb and market rows render; the empty rate row (no label/value, stray
    // info icon) must not.
    await waitFor(() => expect(screen.getByText("1.000000 ETH")).toBeInTheDocument())
    expect(screen.getByText("Pledge")).toBeInTheDocument()
    // Every row shows, with no Show more (#34).
    expect(screen.getByText("Market")).toBeInTheDocument()
    // Three info-row tooltips (amount + market + fee) — no orphan "rate" tooltip row.
    expect(screen.getAllByRole("button", { name: /more info/i })).toHaveLength(3)
  })

  it("lists a repeated rate row once and leaves the before -> after comparison to Configure and Review", async () => {
    render(
      <DisplayPreferencesProvider>
        <ActionSuccessStage
          closeHref="/borrow"
          success={{
            title: "Repay successful",
            // The long receipt, which only an action that asks for it still gets.
            compactReceipt: false,
            description: "10,000 USDC processed.",
            receiptHash: "sim-789",
            metrics: [
              { id: "remaining-debt", label: "Remaining debt", value: "$17,000 → $7,000", before: "$17,000", after: "$7,000" },
              { id: "wallet-received", label: "Wallet received", value: "5 USDC" },
            ],
            primaryCtaLabel: "View borrow dashboard",
            primaryCtaHref: "/borrow",
            secondaryCtaLabel: "Done",
            receiptContext: {
              verb: "Repay",
              amountUsd: 10000,
              amountLabel: "10,000 USDC",
              rateLabel: "Repay amount",
              rateValue: "10,000 USDC",
              marketValue: "USDC / USDT",
            },
          }}
        />
      </DisplayPreferencesProvider>,
    )

    await waitFor(() => expect(screen.getByText("10,000 USDC")).toBeInTheDocument())
    expect(screen.queryByText("Repay amount")).not.toBeInTheDocument()
    expect(screen.getByText("Value")).toBeInTheDocument()
    expect(screen.queryByText("Remaining debt")).not.toBeInTheDocument()
    expect(screen.getByText("Wallet received")).toBeInTheDocument()
  })
})

describe("syntheticBlockFromTime", () => {
  it("puts later Sandbox transactions in later blocks", () => {
    const deposit = syntheticBlockFromTime(Date.UTC(2026, 11, 1, 10, 0, 0))
    const borrow = syntheticBlockFromTime(Date.UTC(2026, 11, 1, 10, 1, 0))
    const repay = syntheticBlockFromTime(Date.UTC(2026, 11, 1, 10, 2, 0))
    expect(borrow - deposit).toBe(5)
    expect(repay - borrow).toBe(5)
    expect(syntheticBlockFromTime(Date.UTC(2026, 0, 1))).toBe(25_000_000)
  })
})

describe("ActionSuccessStage explorer link", () => {
  const MINED = `0x${"a0d8".padEnd(60, "0")}03ab`
  const success = (receiptHash: string, receiptChainId?: number) => ({
    title: "Deposit successful",
    description: "100 GHO processed.",
    receiptHash,
    ...(receiptChainId ? { receiptChainId } : {}),
    metrics: [],
    primaryCtaLabel: "View portfolio",
    primaryCtaHref: "/portfolio",
    secondaryCtaLabel: "Done",
    receiptContext: { verb: "Supply", amountLabel: "100 GHO", rateLabel: "", rateValue: "", marketValue: "GHO" },
  })

  beforeEach(() => resetIntentTokenHintsForTests())

  it("links a mined hash to its transaction page, Etherscan on the button, and remembers its token", async () => {
    render(
      <DisplayPreferencesProvider>
        <ActionSuccessStage success={success(MINED, 11155111)} />
      </DisplayPreferencesProvider>,
    )
    const button = await screen.findByRole("link", { name: /View on Etherscan/ })
    expect(button).toHaveAttribute("href", `https://sepolia.etherscan.io/tx/${MINED}`)
    expect(button).toHaveAttribute("target", "_blank")
    const hashLinks = screen.getAllByTitle(MINED).filter((node) => node.tagName === "A")
    expect(hashLinks.length).toBeGreaterThan(0)
    // #30: the hash opens Avana's own transaction page; the Explorer button still goes out to Etherscan.
    for (const link of hashLinks) expect(link).toHaveAttribute("href", `/transactions/${MINED}`)
    const stored = JSON.parse(window.localStorage.getItem("avana:intent-token-hints") ?? "{}")
    expect(stored[MINED]).toMatchObject({ symbol: "GHO", amountLabel: "100 GHO" })
  })

  it("names both tokens of a removed LP's payout, on the receipt and for its Activity row", async () => {
    const removed = {
      ...success(MINED, 11155111),
      title: "Remove successful",
      receiptContext: {
        verb: "Remove",
        amountLabel: "250.03 USDC + 249.94 USDT",
        rateLabel: "",
        rateValue: "",
        marketValue: "USDC / USDT",
      },
    }
    render(
      <DisplayPreferencesProvider>
        <ActionSuccessStage success={removed} />
      </DisplayPreferencesProvider>,
    )
    expect(await screen.findByText("250.03 USDC + 249.94 USDT")).toBeInTheDocument()
    const stored = JSON.parse(window.localStorage.getItem("avana:intent-token-hints") ?? "{}")
    expect(stored[MINED]).toMatchObject({ symbol: "USDC", pairSymbol: "USDT" })
  })

  it("heads a Loop's receipt with its pair, though its amount is the debt token", async () => {
    const loop = {
      ...success(MINED, 11155111),
      title: "Loop successful",
      receiptContext: {
        verb: "Debt added",
        amountLabel: "41.24 GHO",
        rateLabel: "Borrow APR",
        rateValue: "3.90%",
        marketValue: "",
        iconPair: "USDC / GHO",
      },
    }
    render(
      <DisplayPreferencesProvider>
        <ActionSuccessStage success={loop} />
      </DisplayPreferencesProvider>,
    )
    expect(await screen.findByText("41.24 GHO")).toBeInTheDocument()
    const stored = JSON.parse(window.localStorage.getItem("avana:intent-token-hints") ?? "{}")
    expect(stored[MINED]).toMatchObject({ symbol: "USDC", pairSymbol: "GHO" })
  })

  it("gives a simulated Sandbox hash no explorer link", async () => {
    render(
      <DisplayPreferencesProvider>
        <ActionSuccessStage success={success("sim-123")} />
      </DisplayPreferencesProvider>,
    )
    await waitFor(() => expect(screen.getByText("100 GHO")).toBeInTheDocument())
    expect(screen.queryByRole("link", { name: /View on Etherscan|Explorer/ })).toBeNull()
  })
})

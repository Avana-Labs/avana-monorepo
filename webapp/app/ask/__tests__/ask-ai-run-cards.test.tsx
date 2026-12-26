import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { buildPositionContext, type PositionSnapshotInput } from "@/convex/lib/askAI/positionContext"
import { buildReturnsRun, buildRiskRun, buildStressRun } from "@/convex/lib/askAI/modeRun"
import { AskAiRunCards, RUN_CARD_LABELS } from "../components/ask-ai-run-cards"

afterEach(cleanup)

const base: PositionSnapshotInput = {
  positionId: "pos_1",
  product: "borrow",
  collateralValueUsd: 10_000,
  debtValueUsd: 5_000, // HF = 10000*0.65/5000 = 1.30 (risky, triggers actions)
  maxLtvPct: 55,
  liquidationThresholdPct: 65,
  borrowApyPct: 5,
  lpFeeApr7dPct: 18.25,
  constituents: [
    { symbol: "ETH", weight: 0.5, feeApr7dPct: 20, inRange: true },
    { symbol: "USDC", weight: 0.5, feeApr7dPct: 4, inRange: true },
  ],
  lastUpdatedAt: 1_700_000_000_000,
}
const ctx = buildPositionContext(base, 1_700_000_100_000)
const opts = { queryText: "am I safe?", provenance: "connected_wallet" }

describe("AskAiRunCards", () => {
  it("renders a risk run as plain tables: the health factor, the buffer and defensive actions", () => {
    const { container } = render(<AskAiRunCards run={buildRiskRun(ctx, opts)} />)
    expect(screen.getByTestId("ask-ai-run-cards")).toHaveAttribute("data-mode", "risk")
    expect(screen.getByRole("columnheader", { name: "Position risk" })).toBeInTheDocument()
    expect(screen.getByRole("row", { name: /Health factor\s*1\.30/ })).toBeInTheDocument()
    expect(screen.getByText("Liquidation buffer")).toBeInTheDocument()
    expect(screen.getByRole("columnheader", { name: "Collateral breakdown" })).toBeInTheDocument()
    expect(screen.getByRole("columnheader", { name: "Suggested actions" })).toBeInTheDocument()
    expect(screen.getByText(/Repay \$/)).toBeInTheDocument()
    // No card chrome around a table: no box, no shadow, no tile grid.
    expect(container.querySelector(".rounded-2xl, .shadow-elev-1, .grid, [class*='border-border/50 rounded']")).toBeNull()
    for (const table of screen.getAllByTestId("ask-ai-fit-table")) expect(table.className).not.toMatch(/\bborder\b|rounded/)
  })

  it("renders a returns run with net carry and ranked comparable LPs", () => {
    const run = buildReturnsRun(ctx, {
      ...opts,
      comparableCandidates: [
        { id: "a", label: "ETH / USDC 0.05%", feeApr7dPct: 13, borrowApyPct: 5 },
        { id: "b", label: "ETH / USDC 0.3%", feeApr7dPct: 20, borrowApyPct: 5 },
      ],
    })
    render(<AskAiRunCards run={run} />)
    expect(screen.getByText("Net carry")).toBeInTheDocument()
    expect(screen.getByText("Comparable LPs")).toBeInTheDocument()
    expect(screen.getByText("ETH / USDC 0.3%")).toBeInTheDocument()
  })

  it("renders stress tiles and flags liquidation on the deepest shock", () => {
    render(<AskAiRunCards run={buildStressRun(ctx, opts)} />)
    expect(screen.getByRole("columnheader", { name: "Price-shock scenarios" })).toBeInTheDocument()
    expect(screen.getAllByTestId("ask-ai-stress-row").length).toBeGreaterThan(1)
    expect(screen.getAllByText(/Liquidated/).length).toBeGreaterThan(0)
    // Every column is named.
    expect(screen.getByRole("columnheader", { name: "Status" })).toBeInTheDocument()
    for (const header of screen.getAllByRole("columnheader")) expect(header.textContent?.trim()).not.toBe("")
  })

  it.each(["ar", "de", "es", "fr", "hi", "id", "ja", "ko", "nl", "pt", "ru", "tr", "zh"])("every label is translated in %s", async (lang) => {
    const { default: dict } = (await import(`@/app/lib/i18n/locales/${lang}.ts`)) as { default: Record<string, string | undefined> }
    expect(RUN_CARD_LABELS.filter((label) => !dict[label])).toEqual([])
  })

  it("omits fee and carry cards when their inputs are unavailable", () => {
    const noFee = buildPositionContext(
      { ...base, lpFeeApr7dPct: undefined, borrowApyPct: undefined, constituents: [{ symbol: "ETH", weight: 1 }] },
      1,
    )
    render(<AskAiRunCards run={buildReturnsRun(noFee, opts)} />)
    expect(screen.queryByText("Net carry")).not.toBeInTheDocument()
    expect(screen.queryByText("Fees vs interest per day")).not.toBeInTheDocument()
  })
})

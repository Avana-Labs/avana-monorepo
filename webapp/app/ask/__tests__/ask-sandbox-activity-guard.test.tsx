import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({ useAvanaIdentity: () => ({ walletId: "w" }) }))
vi.mock("@/app/portfolio-2/use-portfolio-figures", () => ({
  usePortfolioFigures: () => ({
    summary: { ready: true, walletBalanceUsd: 10 },
    lend: { loaded: true, data: { investments: [] } },
    borrow: { loaded: true, groups: [], session: { state: { accounts: {}, markets: {} } } },
    loops: { rows: [] },
    wallet: { loaded: true, holdings: [{ symbol: "GHO", balance: 10, valueUsd: 10 }] },
    umbrella: { rows: [], totalUsd: 0, loaded: true },
    figures: {},
  }),
}))
const read = vi.fn()
vi.mock("@/app/lib/activity/use-session-activity-rows", () => ({ useSessionActivityRows: () => read() }))

import { SandboxPortfolioSnapshotSource } from "../sandbox-portfolio-snapshot"

afterEach(cleanup)

describe("Ask AI Sandbox snapshot", () => {
  it("still carries the positions when the Activity read fails", () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    read.mockImplementation(() => {
      throw new Error("[CONVEX Q(sandbox/transactions:getActivity)] Server Error")
    })
    const ref = { current: null as unknown }
    expect(() => render(<SandboxPortfolioSnapshotSource snapshotRef={ref as never} />)).not.toThrow()
    expect(ref.current).not.toBeNull()
  })
})

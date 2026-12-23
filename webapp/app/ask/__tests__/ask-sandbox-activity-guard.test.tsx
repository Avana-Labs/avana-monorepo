import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({ useAvanaIdentity: () => ({ walletId: "w" }) }))
const hero = { pending: false }
vi.mock("@/app/portfolio-2/use-portfolio-figures", () => ({
  usePortfolioFigures: () => ({
    summary: { ready: true, walletBalanceUsd: 10 },
    lend: { loaded: true, data: { investments: [] } },
    borrow: { loaded: true, groups: [], session: { state: { accounts: {}, markets: {} } } },
    loops: { rows: [] },
    wallet: { loaded: true, holdings: [{ symbol: "GHO", balance: 10, valueUsd: 10 }] },
    umbrella: { rows: [], totalUsd: 0, loaded: true },
    // The live sum while a part is still loading, and what the Portfolio's hero shows meanwhile.
    figures: { netValueUsd: 4_128 },
    heroFigures: { netValueUsd: 218_025.4 },
    figuresPending: hero.pending,
    // Settled once every part has read: the hero's figure is the whole one (23 Dec review: a part sent as the whole).
    figuresSettled: !hero.pending,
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

  it("carries the net value the Portfolio's hero shows, and names it as loading while the hero has none", () => {
    read.mockReturnValue({ rows: [] })
    const snapshot = () => {
      cleanup()
      const ref = { current: null as { netValueUsd: number; notReadYet?: string[] } | null }
      render(<SandboxPortfolioSnapshotSource snapshotRef={ref as never} />)
      return ref.current
    }
    expect(snapshot()).toMatchObject({ netValueUsd: 218_025.4 })
    expect(snapshot()?.notReadYet ?? []).not.toContain("net value")
    hero.pending = true
    expect(snapshot()?.notReadYet).toContain("net value")
    hero.pending = false
  })
})

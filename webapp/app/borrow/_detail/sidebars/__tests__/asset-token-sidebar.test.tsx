import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AssetDetail } from "@/app/lib/borrow-detail"
const state = vi.hoisted(() => ({ session: null as null | { marketSummaries: never[]; collateralPools: never[] } }))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({
  useBorrowSessionContextOptional: () => state.session,
  useOptionalAvanaSessions: () => null,
}))
vi.mock("@/app/lib/avana-session/use-markets-load-state", () => ({ useMarketsLoadState: () => "loading" }))
vi.mock("@/app/components/action-page/responsive-borrow-action", () => ({
  ResponsiveBorrowAction: ({ kind, asset }: { kind: string; asset: string }) => (
    <input aria-label={`${kind} amount`} data-asset={asset} />
  ),
}))
import { AssetTokenSidebar } from "../AssetTokenSidebar"
const detail = { id: "gho", row: { id: "gho", marketIds: [] }, hero: { symbol: "GHO" } } as unknown as AssetDetail
afterEach(() => {
  cleanup()
  state.session = null
})
describe("Borrow debt-asset sidebar", () => {
  it("keeps an inline loading rail while the product runtime starts", () => {
    render(<AssetTokenSidebar detail={detail} />)
    expect(screen.getByRole("tab", { name: "Borrow" })).toBeVisible()
    expect(screen.getByRole("status")).toHaveTextContent("Loading wallet position")
    expect(document.querySelector('a[href^="/actions/"]')).toBeNull()
  })
  it("mounts the inline form before the asynchronous market catalog arrives", () => {
    state.session = { marketSummaries: [], collateralPools: [] }
    render(<AssetTokenSidebar detail={detail} />)
    expect(screen.getByRole("textbox", { name: "borrow amount" })).toHaveAttribute("data-asset", "gho")
    expect(document.querySelector('a[href^="/actions/"]')).toBeNull()
  })
})

import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
const state = vi.hoisted(() => ({ desktop: true, session: null as object | null }))
vi.mock("@/app/lib/use-media-query", () => ({ useMediaQuery: () => state.desktop }))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({ useOptionalAvanaSessions: () => state.session }))
vi.mock("@/app/components/action-page/action-page-launch-cta", () => ({
  // A plain anchor stands in for the launch CTA in this mock.
  // eslint-disable-next-line @next/next/no-html-link-for-pages
  ActionPageLaunchCta: () => <a href="/actions/borrow/borrow">Borrow</a>,
}))
import { ResponsiveDetailAction } from "../responsive-detail-action"
const rail = () => (
  <ResponsiveDetailAction product="borrow" kind="borrow" closeHref="/borrow" sidebar>
    <input aria-label="Borrow amount" />
  </ResponsiveDetailAction>
)
afterEach(() => {
  cleanup()
  state.desktop = true
  state.session = null
})
describe("desktop detail action hydration", () => {
  it("keeps the action inline instead of offering a separate screen while its runtime loads", () => {
    const view = render(rail())
    expect(screen.getByRole("status")).toHaveTextContent("Loading wallet position")
    expect(screen.queryByRole("link")).toBeNull()
    state.session = {}
    view.rerender(rail())
    expect(screen.getByRole("textbox", { name: "Borrow amount" })).toBeVisible()
  })
  // S7-110: Loop waited as one card, so its button jumped 250px up and back as the form landed.
  it("waits for Loop with the form's own boxes: collateral, debt and leverage", () => {
    render(
      <ResponsiveDetailAction product="loop" kind="loop" closeHref="/loop" loadingLabel="Collateral" sidebar>
        <span />
      </ResponsiveDetailAction>,
    )
    expect(screen.getAllByTestId("action-amount-card")).toHaveLength(2)
    expect(screen.getByTestId("action-leverage-ruler")).toBeInTheDocument()
  })
  it("keeps the mobile full-screen action entry", () => {
    state.desktop = false
    render(rail())
    expect(screen.getByRole("link", { name: "Borrow" })).toHaveAttribute("href", "/actions/borrow/borrow")
    expect(screen.queryByRole("textbox")).toBeNull()
  })
})

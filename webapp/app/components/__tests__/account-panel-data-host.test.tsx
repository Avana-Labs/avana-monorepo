import { act, cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const auth = vi.hoisted(() => ({ isSignedIn: true }))

vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweAuth: () => auth }))
vi.mock("next/dynamic", () => ({ default: () => () => <span data-testid="panel-data" /> }))

import { AccountPanelDataHost } from "@/app/components/account-panel-data-host"
import { resetAccountPanelWarmForTests } from "@/app/components/site-chrome/account-panel-slots"

beforeEach(() => {
  auth.isSignedIn = true
  resetAccountPanelWarmForTests()
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

// UX8 (Josue, 5 Dec): the first open still waited behind the placeholder, so the total settles before any click.
describe("account panel data host", () => {
  it("starts settling a signed-in wallet's total once the page is idle, with the panel closed", () => {
    const view = render(<AccountPanelDataHost />)
    expect(view.queryByTestId("panel-data")).toBeNull()
    act(() => {
      vi.advanceTimersByTime(3_000)
    })
    expect(view.getByTestId("panel-data")).toBeInTheDocument()
  })

  it("loads nothing for a wallet that is not signed in", () => {
    auth.isSignedIn = false
    const view = render(<AccountPanelDataHost />)
    act(() => {
      vi.advanceTimersByTime(3_000)
    })
    expect(view.queryByTestId("panel-data")).toBeNull()
  })
})

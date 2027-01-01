import { cleanup, render, screen } from "@testing-library/react"
import type { ComponentType, ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { HomeMode } from "@/app/lib/home-view-model"

// Every split-off part draws its fallback, as on a first click after a reload before the code is in.
vi.mock("@/app/components/preloaded-component", () => ({
  preloadedComponent: (_load: () => Promise<ComponentType>, fallback: (props: Record<string, unknown>) => ReactNode) =>
    Object.assign((props: Record<string, unknown>) => <>{fallback(props)}</>, {
      preload: async () => undefined,
      useLoaded: () => false,
    }),
}))
vi.mock("@/app/lib/avana-session/avana-sessions-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/avana-session/avana-sessions-context")>()),
  useBorrowSessionContext: () => ({ availableCollateralPools: [] }),
}))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value, language: "EN" }),
}))

import { HomePageWorkspaceRuntime } from "../home-page-workspace-runtime"
import { HomeWorkspaceLoading } from "../home-page-guest-workspace"

const TABS: Array<{ mode: Exclude<HomeMode, "swap">; boxes: string[] }> = [
  { mode: "borrow", boxes: ["swap-style-field", "action-amount-card"] },
  { mode: "repay", boxes: ["swap-style-field", "action-amount-card"] },
  { mode: "claim", boxes: ["swap-style-field"] },
  { mode: "remove", boxes: ["swap-style-field", "action-leverage-ruler"] },
]

function waitingBoxes() {
  const stack = screen.getByTestId("swap-style-field-stack")
  return [...stack.children].map((box) => box.getAttribute("data-testid"))
}

afterEach(cleanup)

describe("Trade tabs before their code is in", () => {
  it.each(TABS)("the signed-in $mode tab draws its full form at once", ({ mode, boxes }) => {
    render(<HomePageWorkspaceRuntime initialMode={mode} />)
    expect(waitingBoxes()).toEqual(boxes)
    expect(screen.getByTestId("action-footer-primary")).toBeInTheDocument()
    // No fee or gas line before an amount: only its held room under the button.
    expect(screen.queryByText(/Avana fee/)).toBeNull()
    expect(screen.getByTestId("action-cost-slot")).toBeInTheDocument()
  })

  it.each(TABS)("the guest $mode tab draws its full form at once", ({ mode, boxes }) => {
    render(<HomeWorkspaceLoading mode={mode} />)
    expect(waitingBoxes()).toEqual(boxes)
    expect(screen.getByTestId("action-footer-primary")).toBeInTheDocument()
    // No fee or gas line before an amount: only its held room under the button.
    expect(screen.queryByText(/Avana fee/)).toBeNull()
    expect(screen.getByTestId("action-cost-slot")).toBeInTheDocument()
  })
})

import { cleanup, render, screen } from "@testing-library/react"
import { lazy, Suspense, type ComponentType, type ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ desktop: true, session: null as object | null }))
vi.mock("@/app/lib/use-media-query", () => ({ useMediaQuery: () => state.desktop }))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({ useOptionalAvanaSessions: () => state.session }))
vi.mock("next/dynamic", () => ({
  default: (load: () => Promise<ComponentType<{ children: ReactNode }>>) => {
    const Component = lazy(async () => ({ default: await load() }))
    return ({ children }: { children: ReactNode }) => (
      <Suspense fallback={null}>
        <Component>{children}</Component>
      </Suspense>
    )
  },
}))
vi.mock("@/app/components/avana-session-providers", () => ({
  ProductSessionRuntime: ({ children }: { children: ReactNode }) => (
    <div data-testid="session-providers">{children}</div>
  ),
}))

import { DetailSidebarSession } from "../detail-sidebar-session"

afterEach(() => {
  cleanup()
  state.desktop = true
  state.session = null
})

describe("DetailSidebarSession", () => {
  it("gives a guest's desktop sidebar its own session", async () => {
    render(<DetailSidebarSession>sidebar</DetailSidebarSession>)
    expect(await screen.findByTestId("session-providers")).toHaveTextContent("sidebar")
  })

  it("reuses the page session when one is mounted", () => {
    state.session = {}
    render(<DetailSidebarSession>sidebar</DetailSidebarSession>)
    expect(screen.getByText("sidebar")).toBeInTheDocument()
    expect(screen.queryByTestId("session-providers")).toBeNull()
  })

  it("mounts no session below the desktop breakpoint", () => {
    state.desktop = false
    render(<DetailSidebarSession>sidebar</DetailSidebarSession>)
    expect(screen.queryByTestId("session-providers")).toBeNull()
  })
})

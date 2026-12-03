import { act, cleanup, render, screen } from "@testing-library/react"
import { useEffect, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ desktop: true, session: null as object | null, sessionDrawn: true, mounts: 0 }))

/** The session's code, held until a test lets it in. */
const runtime = vi.hoisted(() => {
  let release: () => void = () => undefined
  const loaded = new Promise<void>((resolve) => {
    release = () => resolve()
  })
  return { loaded, release: () => release() }
})

vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({ useOptionalAvanaSessions: () => state.session }))
vi.mock("@/app/components/action-page/product-session-runtime-loader", () => ({
  DETAIL_SIDEBAR_QUERY: "(min-width: 1024px)",
  preloadProductSessionRuntime: () => undefined,
  loadProductSessionRuntime: () =>
    runtime.loaded.then(() => ({
      // As the Sandbox's session tree does while its engine starts, the session draws nothing until it is ready.
      ProductSessionRuntime: ({ children }: { children: ReactNode }) =>
        state.sessionDrawn ? <div data-testid="session-providers">{children}</div> : null,
    })),
}))

import { DetailSidebarSession } from "../detail-sidebar-session"

function Card() {
  useEffect(() => {
    state.mounts += 1
  }, [])
  return <div data-testid="card">card</div>
}

function visibleCards() {
  return screen.queryAllByTestId("card").filter((card) => {
    for (let node: HTMLElement | null = card; node; node = node.parentElement) {
      if (node.style.display === "none") return false
    }
    return true
  })
}

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: state.desktop,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  })
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, "matchMedia")
  state.desktop = true
  state.session = null
  state.sessionDrawn = true
  state.mounts = 0
})

// T3 (3 Dec 2026): on a first visit a guest's desktop sidebar vanished while its session's code loaded and dropped in
// late. It is on screen from the first render, at its boxes, and the session's copy takes its place once drawn.
describe("DetailSidebarSession", () => {
  it("keeps the sidebar on screen while the session's code loads, then hands it to the session", async () => {
    render(
      <DetailSidebarSession>
        <Card />
      </DetailSidebarSession>,
    )
    expect(visibleCards()).toHaveLength(1)
    expect(screen.queryByTestId("session-providers")).toBeNull()

    await act(async () => {
      runtime.release()
      await runtime.loaded
    })
    expect(await screen.findByTestId("session-providers")).toHaveTextContent("card")
    const shown = visibleCards()
    expect(shown).toHaveLength(1)
    expect(screen.getByTestId("session-providers")).toContainElement(shown[0] ?? null)
  })

  it("keeps the sidebar without a session until the session draws it, never re-mounting it", async () => {
    state.sessionDrawn = false
    const view = render(
      <DetailSidebarSession>
        <Card />
      </DetailSidebarSession>,
    )
    await act(async () => {
      await runtime.loaded
    })
    view.rerender(
      <DetailSidebarSession>
        <Card />
      </DetailSidebarSession>,
    )
    expect(visibleCards()).toHaveLength(1)
    expect(screen.queryByTestId("session-providers")).toBeNull()
    expect(state.mounts).toBe(1)

    state.sessionDrawn = true
    view.rerender(
      <DetailSidebarSession>
        <Card />
      </DetailSidebarSession>,
    )
    const shown = visibleCards()
    expect(shown).toHaveLength(1)
    expect(screen.getByTestId("session-providers")).toContainElement(shown[0] ?? null)
  })

  it("reuses the page session when one is mounted", () => {
    state.session = {}
    render(<DetailSidebarSession>sidebar</DetailSidebarSession>)
    expect(screen.getByText("sidebar")).toBeInTheDocument()
    expect(screen.queryByTestId("session-providers")).toBeNull()
  })

  it("mounts no session below the desktop breakpoint", () => {
    state.desktop = false
    render(
      <DetailSidebarSession>
        <Card />
      </DetailSidebarSession>,
    )
    expect(visibleCards()).toHaveLength(1)
    expect(screen.queryByTestId("session-providers")).toBeNull()
  })
})

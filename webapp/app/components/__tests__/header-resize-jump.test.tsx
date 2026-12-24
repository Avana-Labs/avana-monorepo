import type { AnchorHTMLAttributes } from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const navigation = vi.hoisted(() => ({ pathname: "/" }))

vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweAuth: () => ({ isSignedIn: false }), useHydrated: () => true }))
vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}))
vi.mock("next/link", () => ({
  default: ({ prefetch: _prefetch, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: unknown }) => (
    <a {...props} />
  ),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))
vi.mock("@/app/lib/network-mode/use-network-menu", () => ({
  useNetworkMenu: () => ({ current: "Ethereum", options: [], select: vi.fn(), switching: false }),
}))
vi.mock("@/app/components/lazy-search-command", () => ({ LazySearchCommand: () => null, LazySearchCommandIconOnly: () => null }))
vi.mock("@/app/components/wallet-control", () => ({ WalletControl: () => null }))
vi.mock("@/app/components/site-chrome/deferred-panels", () => ({
  DeferredLanguageMenu: () => null,
  DeferredSettingsMenu: () => null,
  NotificationsButton: () => null,
}))
vi.mock("@/app/components/theme-provider", () => ({ useTheme: () => ({ resolvedTheme: "light", setTheme: vi.fn() }) }))

import { DesktopHeader } from "@/app/components/site-chrome/desktop-header"
import { PillTabStrip } from "@/app/components/tab-primitives"

/** Every ResizeObserver the components make, so a test can say "this box changed size". */
let observers: Array<() => void> = []
class CapturingResizeObserver {
  constructor(callback: () => void) {
    observers.push(callback)
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}
const resizeAll = () => act(() => observers.forEach((callback) => callback()))

beforeEach(() => {
  observers = []
  navigation.pathname = "/"
  vi.stubGlobal("ResizeObserver", CapturingResizeObserver)
  // A frame runs at once, so the first placement settles inside the render.
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0)
    return 1
  })
  vi.stubGlobal("cancelAnimationFrame", () => undefined)
})
afterEach(cleanup)

const words = (element: Element | null) => (element?.getAttribute("class") ?? "").split(/\s+/)

// Josue, 23 Dec 2026: dragging the window narrower made the header's pill and underline glide and bounce behind their
// tab. A resize moves them at once; only a new page or tab glides.
describe("the header's brand underline on a resize", () => {
  const underline = () => document.querySelector('[data-nav-underline="current"]')

  it("jumps on a window resize, then glides again to a page opened from the menu", () => {
    const view = render(<DesktopHeader isSignedIn={false} />)
    expect(screen.getByRole("link", { name: "Trade" })).toHaveAttribute("aria-current", "page")
    // First placement and a link's glide: the transition is on.
    expect(words(underline())).toContain("transition-[transform,width]")
    expect(words(underline())).not.toContain("transition-none")

    act(() => {
      fireEvent(window, new Event("resize"))
    })
    expect(words(underline())).toContain("transition-none")

    navigation.pathname = "/earn"
    view.rerender(<DesktopHeader isSignedIn={false} />)
    expect(screen.getByRole("link", { name: "Earn" })).toHaveAttribute("aria-current", "page")
    expect(words(underline())).not.toContain("transition-none")
  })

  it("jumps when the menu itself changes width, but not on the observer's first call", () => {
    render(<DesktopHeader isSignedIn={false} />)
    // The first call is the observe itself: a click's glide is not cut short.
    resizeAll()
    expect(words(underline())).not.toContain("transition-none")
    // Then a real change (the network switch showing its words from 1440px) moves the bar at once.
    resizeAll()
    expect(words(underline())).toContain("transition-none")
  })
})

describe("a sliding pill on a resize", () => {
  const items = [
    { id: "a", label: "Swap" },
    { id: "b", label: "Limit" },
  ] as const
  const pill = (container: HTMLElement) => container.querySelector(".sliding-indicator")!

  it("jumps when its row resizes and slides when another tab is picked", () => {
    const view = render(<PillTabStrip items={items} value="a" onChange={() => {}} ariaLabel="Trade tabs" />)
    // Settled after its first placement: a move from here slides.
    expect(pill(view.container)).not.toHaveAttribute("data-instant")

    resizeAll()
    expect(pill(view.container)).toHaveAttribute("data-instant", "true")

    view.rerender(<PillTabStrip items={items} value="b" onChange={() => {}} ariaLabel="Trade tabs" />)
    expect(pill(view.container)).not.toHaveAttribute("data-instant")
  })

  it("jumps when the page's language or direction flips", async () => {
    const view = render(<PillTabStrip items={items} value="a" onChange={() => {}} ariaLabel="Trade tabs" />)
    expect(pill(view.container)).not.toHaveAttribute("data-instant")
    await act(async () => {
      document.documentElement.setAttribute("dir", "rtl")
      // MutationObserver callbacks run as a microtask.
      await Promise.resolve()
    })
    expect(pill(view.container)).toHaveAttribute("data-instant", "true")
    document.documentElement.removeAttribute("dir")
  })
})

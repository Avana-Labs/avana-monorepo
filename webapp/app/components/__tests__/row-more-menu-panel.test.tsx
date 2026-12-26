import type { AnchorHTMLAttributes } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { RowMoreMenuPanel } from "../row-more-menu-panel"

vi.mock("next/navigation", () => ({
  usePathname: () => "/portfolio",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("next/link", () => ({
  default: ({
    prefetch: _prefetch,
    transitionTypes: _transitionTypes,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: unknown; transitionTypes?: unknown }) => <a {...props} />,
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("RowMoreMenuPanel", () => {
  it("opens without scrolling the page: every focus it moves keeps the page still", async () => {
    const focus = vi.spyOn(HTMLElement.prototype, "focus")
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    render(<RowMoreMenuPanel label="Manage GHO / USDC" items={[{ label: "Repay", icon: "repay", href: "/borrow/gho-usdc/repay" }]} />)
    const button = screen.getByTestId("row-more-menu")
    await act(async () => {
      fireEvent.pointerDown(button, { button: 0, ctrlKey: false, pointerType: "mouse" })
    })
    const menu = await screen.findByRole("menu")
    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true))
    expect(focus.mock.calls.length).toBeGreaterThan(0)
    for (const [options] of focus.mock.calls) expect(options).toEqual({ preventScroll: true })
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it("gives focus back to its button on close without scrolling the page", async () => {
    render(<RowMoreMenuPanel label="Manage GHO / USDC" items={[{ label: "Repay", icon: "repay", href: "/borrow/gho-usdc/repay" }]} defaultOpen />)
    const button = screen.getByTestId("row-more-menu")
    const focus = vi.spyOn(button, "focus")
    const menu = await screen.findByRole("menu")
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? menu, { key: "Escape" })
    })
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    await waitFor(() => expect(focus).toHaveBeenCalledWith({ preventScroll: true }))
    expect(focus).not.toHaveBeenCalledWith()
  })
})

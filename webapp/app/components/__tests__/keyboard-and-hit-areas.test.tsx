import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({ usePathname: () => "/borrow" }))
vi.mock("next/dynamic", () => ({ default: () => () => null }))
vi.mock("@/app/components/header", () => ({ Header: () => <button type="button">Menu</button> }))
vi.mock("@/app/components/wrong-network-banner", () => ({ WrongNetworkBanner: () => null }))
vi.mock("@/app/components/network-mode/network-switch-banner", () => ({ NetworkSwitchBanner: () => null }))
vi.mock("@/app/components/network-mode/network-notice", () => ({ NetworkNoticeSlot: () => null, PageNoticeStrip: () => null }))

import { ConditionalSiteChrome } from "../conditional-site-chrome"

afterEach(cleanup)

describe("Skip to content", () => {
  it("is the page's first link and moves the focus past the header, leaving the address alone", () => {
    const { container } = render(
      <ConditionalSiteChrome>
        <main data-testid="page" />
      </ConditionalSiteChrome>,
    )
    const skip = screen.getByRole("link", { name: "Skip to content" })
    expect(container.querySelector("a, button")).toBe(skip)
    expect(skip).toHaveClass("sr-only", "focus:not-sr-only")
    fireEvent.click(skip)
    const content = container.querySelector("#page-content")!
    expect(content).toHaveFocus()
    expect(content).toContainElement(screen.getByTestId("page"))
    expect(window.location.hash).toBe("")
    // A later click on the page's empty space focuses nothing.
    fireEvent.blur(content)
    expect(content).not.toHaveAttribute("tabindex")
  })
})

describe("hit areas", () => {
  const globals = readFileSync(resolve(__dirname, "../../globals.css"), "utf8")

  it("are at least 24px under a mouse and 44px under a finger, whatever the control's size", () => {
    const [mouse, touch] = globals.slice(globals.indexOf(".tap-area::after")).split("@media (pointer: coarse)")
    expect(mouse).toMatch(/width: max\(100%, 24px\);\s*height: max\(100%, 24px\);/)
    expect(touch).toMatch(/height: max\(100%, var\(--tap-min, 44px\)\);/)
  })

  it("cover the footer's small links, X's 14px icon included", () => {
    render(
      <ConditionalSiteChrome>
        <main />
      </ConditionalSiteChrome>,
    )
    for (const link of document.querySelectorAll("footer a")) expect(link, link.textContent ?? "").toHaveClass("tap-area", "relative")
  })
})

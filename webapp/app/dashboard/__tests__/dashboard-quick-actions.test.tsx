// @vitest-environment jsdom
import type { AnchorHTMLAttributes } from "react"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { actionLinkState, resetActionLinksForTests } from "@/app/lib/action-system/action-links"
import { DashboardQuickActions } from "../dashboard-quick-actions"

vi.mock("next/link", () => ({
  default: ({ prefetch: _prefetch, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: unknown }) => <a {...props} />,
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

afterEach(() => {
  cleanup()
  resetActionLinksForTests()
})

describe("the Rewards and Portfolio quick actions", () => {
  it("keep the way back out of an action's address, for its Close to read", () => {
    render(<DashboardQuickActions />)
    for (const [name, href] of [
      ["Deposit", "/earn/deposit"],
      ["Borrow", "/borrow/borrow"],
    ] as const) {
      const link = screen.getByRole("link", { name })
      expect(link.getAttribute("href")).toBe(href)
      expect(actionLinkState(href)?.return).toBe("/portfolio")
    }
    expect(screen.getByRole("link", { name: "Swap" }).getAttribute("href")).toBe("/actions/swap?return=%2Fportfolio")
  })
})

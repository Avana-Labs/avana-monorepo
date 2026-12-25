import { type ReactNode } from "react"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))
const visit = vi.hoisted(() => ({ bfcacheId: "first", clearTransaction: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ bfcacheId: visit.bfcacheId }) }))
vi.mock("@/app/lib/umbrella/session", () => ({
  useUmbrella: () => ({ entries: [], loaded: true, busy: false, clearTransaction: visit.clearTransaction }),
}))
vi.mock("@/app/components/detail-page-primitives", () => ({
  DeferredDetailContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  detailSectionStackClass: "",
  MobileDetailActionBar: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))
vi.mock("@/app/umbrella/_detail/UmbrellaHero", () => ({ UmbrellaHero: () => null }))
vi.mock("@/app/umbrella/_detail/UmbrellaPositions", () => ({ UmbrellaPositions: () => null }))
vi.mock("@/app/umbrella/_detail/UmbrellaCooldown", () => ({ UmbrellaCooldown: () => null }))
vi.mock("@/app/umbrella/_detail/UmbrellaCoverage", () => ({ UmbrellaOverview: () => null, UmbrellaSurfaceDetails: () => null }))
vi.mock("@/app/umbrella/_detail/UmbrellaLearn", () => ({ UmbrellaLearn: () => null }))
vi.mock("@/app/umbrella/_detail/SuppliedShares", () => ({ UmbrellaSuppliedShares: () => null }))
vi.mock("@/app/umbrella/_detail/UmbrellaSidebar", () => ({
  UmbrellaSidebar: ({ initialTab, initialAmount }: { initialTab: string; initialAmount?: string }) => (
    <div data-testid="sidebar" data-tab={initialTab} data-amount={initialAmount ?? ""} />
  ),
}))
vi.mock("@/app/umbrella/_detail/UmbrellaMobileSidebarSheet", () => ({
  UmbrellaMobileSidebarSheet: ({ open, initialTab }: { open: boolean; initialTab: string }) => (
    <div data-testid="sheet" data-open={String(open)} data-tab={initialTab} />
  ),
}))

import { parseUmbrellaTab, umbrellaTabPath } from "@/app/lib/umbrella/tab-param"
import { UmbrellaWorkspace } from "@/app/umbrella/umbrella-workspace"

const desktopWidth = window.innerWidth

afterEach(() => {
  cleanup()
  visit.bfcacheId = "first"
  visit.clearTransaction.mockClear()
  Object.defineProperty(window, "innerWidth", { value: desktopWidth, configurable: true })
})

describe("/umbrella ?tab=", () => {
  it("accepts the sidebar's four tabs and nothing else", () => {
    for (const tab of ["stake", "cooldown", "unstake", "claim"]) expect(parseUmbrellaTab(tab)).toBe(tab)
    for (const value of [undefined, null, "", "Cooldown", "stakeSupply", ["cooldown"]]) {
      expect(parseUmbrellaTab(value as never)).toBeUndefined()
    }
    expect(umbrellaTabPath("cooldown")).toBe("/umbrella?tab=cooldown")
  })

  it("opens the sidebar on the linked tab, and on Stake without one", () => {
    render(<UmbrellaWorkspace initialAction="cooldown" />)
    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-tab", "cooldown")
    expect(screen.getByTestId("sheet")).toHaveAttribute("data-open", "false")
    cleanup()
    render(<UmbrellaWorkspace />)
    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-tab", "stake")
  })

  it("opens a later link on its own tab and amount, with the last receipt gone", () => {
    const view = render(<UmbrellaWorkspace />)
    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-tab", "stake")
    expect(visit.clearTransaction).not.toHaveBeenCalled()
    // The page stayed mounted while hidden; Portfolio's "Unstake" link brings it back.
    visit.bfcacheId = "second"
    view.rerender(<UmbrellaWorkspace initialAction="unstake" initialAsset="USDC" initialAmount="100" />)
    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-tab", "unstake")
    expect(screen.getByTestId("sidebar")).toHaveAttribute("data-amount", "100")
    expect(visit.clearTransaction).toHaveBeenCalledTimes(1)
    // Rendering the same visit again (back and forward) keeps it.
    view.rerender(<UmbrellaWorkspace initialAction="unstake" initialAsset="USDC" initialAmount="100" />)
    expect(visit.clearTransaction).toHaveBeenCalledTimes(1)
  })
})

import type { ReactNode } from "react"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))
vi.mock("@/app/lib/umbrella/session", () => ({
  useUmbrella: () => ({ entries: [], loaded: true, busy: false, clearTransaction: vi.fn() }),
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
  UmbrellaSidebar: ({ initialTab }: { initialTab: string }) => <div data-testid="sidebar" data-tab={initialTab} />,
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

  it("opens the phone sheet on the linked tab", () => {
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true })
    render(<UmbrellaWorkspace initialAction="unstake" />)
    expect(screen.getByTestId("sheet")).toHaveAttribute("data-open", "true")
    expect(screen.getByTestId("sheet")).toHaveAttribute("data-tab", "unstake")
  })
})

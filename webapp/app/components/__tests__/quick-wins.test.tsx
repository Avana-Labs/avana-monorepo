import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/components/display-preferences", () => ({
  useAmountDisplayPreferences: () => ({ showDollarAmounts: true }),
  useDisplayPreferences: () => ({ showDollarAmounts: true }),
}))
vi.mock("@/app/lib/currency/use-currency", () => ({
  useCurrency: () => ({ compact: (value: number) => `$${value}`, exact: (value: number) => `$${value}` }),
}))
vi.mock("@/app/components/network-badge", () => ({ NetworkBadge: () => null }))
vi.mock("@/app/components/how-it-works", () => ({ HowItWorks: () => null }))
vi.mock("@/app/components/action-page/action-metric-help", () => ({ ActionMetricHelp: () => null }))
vi.mock("@/app/components/network-mode/network-notice", () => ({ networkNoticeText: () => null }))
vi.mock("@/app/lib/network-mode/client", () => ({ useNetworkMode: () => "anvil" }))
// A connected wallet: a guest's "Your Umbrella" stats are one line instead (empty-states spec, section 5).
vi.mock("@/app/lib/umbrella/session", () => ({
  useUmbrella: () => ({ entries: [], account: "0x00000000000000000000000000000000000000aa", loaded: true }),
  assetAmount: () => 0,
}))

import { headerEndRect } from "@/app/components/site-chrome/settings-menu"
import { LendHero } from "@/app/earn/components/lend-hero"
import { UmbrellaHero } from "@/app/umbrella/_detail/UmbrellaHero"

afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
})

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { x: left, y: top, left, top, width, height, right: left + width, bottom: top + height, toJSON: () => ({}) }
}

describe("header Settings panel", () => {
  it("opens with its corner at the header's right edge, at the gear's height", () => {
    document.body.innerHTML =
      '<div data-header-end><button data-header-trigger="settings"></button><span>wallet</span></div>'
    const end = document.querySelector<HTMLElement>("[data-header-end]")!
    const gear = document.querySelector<HTMLElement>("button")!
    end.getBoundingClientRect = () => rect(980, 10, 420, 44)
    gear.getBoundingClientRect = () => rect(1180, 14, 36, 36)
    expect(headerEndRect(gear)).toMatchObject({ left: 1400, right: 1400, top: 14, bottom: 50, width: 0 })
  })

  it("opens at the header's left edge in a right-to-left page", () => {
    document.body.innerHTML = '<div data-header-end style="direction: rtl"><button></button></div>'
    const end = document.querySelector<HTMLElement>("[data-header-end]")!
    const gear = document.querySelector<HTMLElement>("button")!
    end.getBoundingClientRect = () => rect(24, 10, 420, 44)
    gear.getBoundingClientRect = () => rect(141, 14, 36, 36)
    expect(headerEndRect(gear)).toMatchObject({ x: 24, left: 24, right: 24, width: 0 })
  })

  it("falls back to the gear itself outside the header", () => {
    document.body.innerHTML = "<button></button>"
    const gear = document.querySelector<HTMLElement>("button")!
    gear.getBoundingClientRect = () => rect(600, 20, 36, 36)
    expect(headerEndRect(gear)).toMatchObject({ right: 636, top: 20 })
  })
})

describe("labels (Josue, 2 Dec 2026)", () => {
  it("names the Lend averages without '(deposit-weighted)'", () => {
    const { container } = render(<LendHero markets={[]} />)
    expect(screen.getAllByText("Avg APY").length).toBeGreaterThan(0)
    expect(screen.getAllByText("Avg Utilization").length).toBeGreaterThan(0)
    expect(container.textContent).not.toMatch(/deposit-weighted/)
  })

  it("calls Umbrella's total Net value", () => {
    const { container } = render(<UmbrellaHero />)
    // The desktop row and a phone's large figure (C27) both carry the label.
    expect(screen.getAllByText("Net value").length).toBeGreaterThan(0)
    expect(container.textContent).not.toMatch(/Total position value/)
  })
})

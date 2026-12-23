import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/components/action-page/action-metric-help", () => ({ ActionMetricHelp: () => null }))
vi.mock("@/app/lib/umbrella/session", () => ({
  useUmbrella: () => ({ account: "0x00000000000000000000000000000000000000aa", busy: false, act: vi.fn() }),
}))

import { UmbrellaSuppliedShares } from "../SuppliedShares"

afterEach(cleanup)

const gho = (idle: bigint) =>
  ({
    id: "umbrella-gho",
    market: { symbol: "GHO", decimals: 18, active: true },
    position: { idle, maxDeposit: 10n ** 24n },
  }) as never

// Josue, 2 Dec 2026: the "Supplied, not staked" card leaves the action column for the page body, by the stake summary.
describe("Umbrella's Supplied, not staked card", () => {
  it("renders in the page body when the wallet holds GHO supplied but not staked, with Withdraw and Stake", () => {
    render(<UmbrellaSuppliedShares entries={[gho(5n * 10n ** 18n)]} />)
    const card = screen.getByTestId("umbrella-supplied-shares")
    expect(card).toHaveTextContent("Deposited, not staked")
    expect(card).toHaveTextContent("GHO")
    expect(screen.getByRole("button", { name: /Stake/ })).toBeEnabled()
    expect(screen.getByRole("button", { name: /Withdraw/ })).toBeEnabled()
  })

  it("renders nothing without idle supply", () => {
    const { container } = render(<UmbrellaSuppliedShares entries={[gho(0n)]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it("leaves the sidebar with the tabs and the action card alone, and sits in the main column", () => {
    const sidebar = readFileSync(resolve(__dirname, "../UmbrellaSidebar.tsx"), "utf8")
    expect(sidebar).not.toMatch(/SuppliedShares/)
    const workspace = readFileSync(resolve(__dirname, "../../umbrella-workspace.tsx"), "utf8")
    const body = workspace.indexOf("<UmbrellaSuppliedShares")
    expect(body).toBeGreaterThan(workspace.indexOf("<UmbrellaHero />"))
    expect(body).toBeLessThan(workspace.indexOf("<aside"))
  })
})

import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))

import { HealthChip } from "../tabs/group-primitives"

afterEach(cleanup)

// P12: every Spoke group on the Borrow tab carries a health pill, one that owes nothing included.
describe("HealthChip", () => {
  it("names a group's health factor and band", () => {
    render(<HealthChip value={1.74} />)
    expect(screen.getByTestId("health-chip")).toHaveTextContent(/^Health 1\.74 · /)
  })

  it("says Lowest health for several accounts", () => {
    render(<HealthChip value={2.11} lowest />)
    expect(screen.getByTestId("health-chip")).toHaveTextContent(/^Lowest health 2\.11 · /)
  })

  it("reads No debt, in the safe band's tint, for a group that owes nothing", () => {
    render(<HealthChip value={null} />)
    const chip = screen.getByTestId("health-chip")
    expect(chip).toHaveTextContent("No debt")
    expect(chip.className).toMatch(/emerald/)
  })
})

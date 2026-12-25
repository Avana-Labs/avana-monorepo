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
})

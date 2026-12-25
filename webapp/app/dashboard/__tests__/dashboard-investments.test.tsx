import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DashboardInvestments } from "@/app/dashboard/dashboard-investments"

vi.mock("@/app/components/display-preferences", () => ({
  useAmountDisplayPreferences: () => ({ showDollarAmounts: true }),
  // useTranslation() reads this; the component renders in English (t(key) === key).
  useOptionalLocaleDisplayPreferences: () => ({ language: "EN", currency: "USD" }),
}))

afterEach(() => cleanup())

describe("DashboardInvestments", () => {

  it("shows claimable lend rewards and runs the claim action", () => {
    const onClaimRewards = vi.fn()

    render(
      <DashboardInvestments
        investments={[]}
        rewardsSummary={{ claimableUsd: 64, totalEarnedUsd: 64 }}
        onClaimRewards={onClaimRewards}
        isClaimingRewards={false}
      />,
    )

    expect(screen.getByRole("heading", { name: "Assets" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Claim $64.00" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Claim $64.00" }))
    expect(onClaimRewards).toHaveBeenCalledTimes(1)
  })
})

import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { PoolBorrowActions } from "@/app/borrow/_detail/sidebars/PoolBorrowSidebar"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value }),
}))

vi.mock("@/app/components/action-page/action-page-launch-cta", () => ({
  ActionPageLaunchCta: ({ kind }: { kind: string }) => <div>launch:{kind}</div>,
}))

const detail = {
  id: "uni-v3-bluechip-weth-usdc",
  hero: {
    name: "WETH / USDC",
    venue: "Uniswap v3",
    feeTier: "0.3%",
    visuals: [
      { symbol: "WETH", shortLabel: "W", bgClass: "bg-black", textClass: "text-white" },
      { symbol: "USDC", shortLabel: "U", bgClass: "bg-blue-500", textClass: "text-white" },
    ],
  },
  row: { collateralExampleUsd: 1000, ltv: 76.5, aprMin: 4, aprMax: 7 },
} as never

describe("PoolBorrowSidebar", () => {
  it("a collateral-pool detail exposes Pledge, Remove, and Collect fees (not Borrow/Repay)", () => {
    render(<PoolBorrowActions detail={detail} />)
    expect(screen.getByRole("tab", { name: "Pledge" })).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Remove" })).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Collect fees" })).toBeInTheDocument()
    expect(screen.queryByRole("tab", { name: "Borrow" })).not.toBeInTheDocument()
    expect(screen.queryByRole("tab", { name: "Repay" })).not.toBeInTheDocument()
  })

  // Empty-states spec, decision 3: no grey box replaces the card; the card's own button pledges.
  it("Remove and Collect fees keep their card when the wallet has no pledge in this pool", () => {
    render(<PoolBorrowActions detail={detail} />)
    fireEvent.click(screen.getAllByRole("tab", { name: "Remove" })[0])
    expect(screen.queryByText("Nothing to withdraw")).not.toBeInTheDocument()
    expect(screen.getAllByText("launch:remove").length).toBeGreaterThan(0)
    fireEvent.click(screen.getAllByRole("tab", { name: "Collect fees" })[0])
    expect(screen.queryByText("Nothing to claim")).not.toBeInTheDocument()
    expect(screen.getAllByText("launch:claim").length).toBeGreaterThan(0)
  })
})

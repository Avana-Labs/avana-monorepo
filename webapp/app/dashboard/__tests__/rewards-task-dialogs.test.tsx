import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import {
  RewardsEducationDialog,
  RewardsPinMarketDialog,
  RewardsReferralDialog,
} from "@/app/dashboard/_rewards-components/rewards-task-dialogs"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value, language: "EN" }),
}))

describe("rewards task dialogs", () => {
  it("records the risk primer when it is finished, and closes", async () => {
    const onComplete = vi.fn(async () => {})
    const onOpenChange = vi.fn()
    render(<RewardsEducationDialog open onOpenChange={onOpenChange} onComplete={onComplete} />)
    expect(screen.getByText("Risk primer")).toBeTruthy()
    fireEvent.click(screen.getByText("I read it"))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(onComplete).toHaveBeenCalledTimes(1)
  })

  it("pins the market that is picked, and closes", async () => {
    const onPin = vi.fn(async () => {})
    const onOpenChange = vi.fn()
    render(
      <RewardsPinMarketDialog
        open
        onOpenChange={onOpenChange}
        markets={[
          { id: "usdc-usdt", label: "USDC / USDT", symbols: ["USDC", "USDT"], detail: "Uniswap v3 · 0.01%" },
          { id: "usdc-usdt-v4", label: "USDC / USDT", symbols: ["USDC", "USDT"], detail: "Uniswap v4 · 0.01% · Loop" },
          { id: "weth-usdc", label: "WETH / USDC" },
        ]}
        onPin={onPin}
      />,
    )
    // Same-pair pools read apart by venue and fee, each with its pair's icons.
    const rows = screen.getAllByTestId("pin-market-row")
    expect(rows[0]).toHaveTextContent("Uniswap v3 · 0.01%")
    expect(rows[1]).toHaveTextContent("Uniswap v4 · 0.01% · Loop")
    expect(rows[0]!.querySelectorAll("img, svg, [data-token-icon]").length).toBeGreaterThan(0)
    fireEvent.click(screen.getByText("WETH / USDC"))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(onPin).toHaveBeenCalledWith("weth-usdc")
  })

  it("says so when there is no market to pin", () => {
    render(<RewardsPinMarketDialog open onOpenChange={() => {}} markets={[]} onPin={async () => {}} />)
    expect(screen.getByText("No markets to pin yet.")).toBeTruthy()
  })

  it("shows the invite link and the counts, and records the copy", async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
    const onCopy = vi.fn(async () => {})
    render(
      <RewardsReferralDialog
        open
        onOpenChange={() => {}}
        link="https://app.example.com/?ref=abcd2345"
        invited={3}
        active={1}
        onCopy={onCopy}
      />,
    )
    expect(screen.getByText("https://app.example.com/?ref=abcd2345")).toBeTruthy()
    expect(screen.getByText("3 invited · 1 active")).toBeTruthy()
    fireEvent.click(screen.getByText("Copy link"))
    await waitFor(() => expect(screen.getByText("Copied")).toBeTruthy())
    expect(writeText).toHaveBeenCalledWith("https://app.example.com/?ref=abcd2345")
    expect(onCopy).toHaveBeenCalledTimes(1)
  })

  it("cannot copy before the link is ready", () => {
    render(
      <RewardsReferralDialog open onOpenChange={() => {}} link={null} invited={0} active={0} onCopy={async () => {}} />,
    )
    expect(screen.getByText("Getting your link…")).toBeTruthy()
    expect((screen.getByText("Copy link") as HTMLButtonElement).disabled).toBe(true)
  })

  it("opens every pop-up at the Trade picker's width, and wraps a market's long line instead of cutting it", () => {
    const detail = "Uniswap v3 · Custom range · Uniswap v3 Stable"
    const { unmount } = render(
      <RewardsPinMarketDialog open onOpenChange={() => {}} onPin={async () => {}} markets={[{ id: "m1", label: "USDC / USDT", detail }]} />,
    )
    const popup = screen.getByRole("dialog")
    expect(popup.className).toContain("max-w-[380px]")
    expect(within(popup).getByText(detail).className).toContain("break-words")
    expect(within(popup).getByTestId("pin-market-row").innerHTML).not.toContain("truncate")
    unmount()
    for (const popup of [
      <RewardsEducationDialog key="primer" open onOpenChange={() => {}} onComplete={async () => {}} />,
      <RewardsReferralDialog key="invite" open onOpenChange={() => {}} link="https://app.example.com/?ref=abcd2345" invited={0} active={0} onCopy={async () => {}} />,
    ]) {
      const shown = render(popup)
      expect(screen.getByRole("dialog").className).toContain("w-[calc(100vw-24px)] max-w-[380px]")
      shown.unmount()
    }
  })

  it("names the old demo environment nowhere", () => {
    const { baseElement } = render(
      <>
        <RewardsEducationDialog open onOpenChange={() => {}} onComplete={async () => {}} />
        <RewardsPinMarketDialog open onOpenChange={() => {}} markets={[]} onPin={async () => {}} />
      </>,
    )
    expect(baseElement.textContent ?? "").not.toMatch(/sand\s?box/i)
  })
})

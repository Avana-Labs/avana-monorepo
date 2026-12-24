import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  push: vi.fn(),
  rewards: undefined as unknown,
  redeem: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({
    ok: true,
    points: 1000,
    bps: 2,
    endsAt: 1_900_000_000_000,
  })),
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: state.push }),
  usePathname: () => "/actions/rewards/claim",
}))
vi.mock("@/app/lib/avana-session/avana-sessions-provider", () => ({
  useAvanaSessions: () => ({ walletId: "0x00000000000000000000000000000000000000aa" }),
}))
vi.mock("@/app/lib/rewards/use-wallet-rewards", () => ({ useWalletRewards: () => state.rewards }))
vi.mock("@/app/lib/rewards/redeem-points", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/rewards/redeem-points")>()),
  redeemPoints: (...args: unknown[]) => state.redeem(...args),
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value, language: "EN" }),
}))
vi.mock("@/app/components/action-page/action-flow-header", () => ({ ActionFlowHeader: () => null, ActionFlowSteps: () => null }))
vi.mock("@/app/components/action-page/processing-narration", () => ({
  ProcessingNarration: () => null,
  useActionSigned: () => false,
}))

import { RewardsActionPageClient } from "@/app/components/action-page/rewards-action-page-client"
import { formatDisplayDate } from "@/app/lib/format"

const RULES = { pointsPerStep: 1000, bpsPerStep: 2, days: 30, maxBps: 2 }
const wallet = (over: Record<string, unknown> = {}) => ({
  earnedPoints: 1300,
  completedQuests: new Set<string>(),
  historyChecked: true,
  availablePoints: 1300,
  redemption: RULES,
  activeRedemptions: [],
  ...over,
})

beforeEach(() => {
  // jsdom does not advance performance.now() inside its rAF loop, so mount animations never settle: finish in one frame.
  vi.stubGlobal(
    "requestAnimationFrame",
    (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now() + 100000), 0) as unknown as number,
  )
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>))
  state.push.mockReset()
  state.redeem.mockClear()
  state.rewards = wallet()
})
afterEach(cleanup)

const amount = () => screen.getByRole("textbox") as HTMLInputElement
const primary = () => screen.getByTestId("action-footer-primary") as HTMLButtonElement
const type = (value: string) => fireEvent.change(amount(), { target: { value } })

describe("the redeem page", () => {
  // S7-103: the page drew a loading card, then a filled form 50 px lower. It is one form from the first paint.
  it("opens at 0 with its own form before the rewards are known, and stays empty when they arrive", () => {
    state.rewards = undefined
    const view = render(<RewardsActionPageClient />)
    expect(screen.queryByTestId("action-session-loading")).toBeNull()
    expect(amount().value).toBe("")
    expect(primary()).toHaveTextContent("Enter amount")
    expect(primary().disabled).toBe(true)
    state.rewards = wallet()
    view.rerender(<RewardsActionPageClient />)
    expect(amount().value).toBe("")
    expect(primary()).toHaveTextContent("Enter amount")
    expect(screen.getByRole("button", { name: /Redeemable: 1,300/ })).toBeTruthy()
  })

  it("fills the largest amount it can redeem from the balance, in whole blocks", async () => {
    render(<RewardsActionPageClient />)
    fireEvent.click(screen.getByRole("button", { name: /Redeemable: 1,300/ }))
    expect(amount().value).toBe("1,000")
    expect(primary().disabled).toBe(false)
  })

  // Run 7: typing 250 left the field at 250 while the button redeemed 200. A pause settles it on whole blocks.
  it("settles a typed amount between blocks on the block it redeems once typing stops", async () => {
    render(<RewardsActionPageClient />)
    type("1250")
    expect(amount().value).toBe("1,250")
    await waitFor(() => expect(amount().value).toBe("1,000"), { timeout: 2000 })
  })

  // QA #57: the note went away the moment the field snapped, so 150 → 100 read as a silent change.
  it("keeps the blocks note after the field snaps, until the next key", async () => {
    render(<RewardsActionPageClient />)
    type("1250")
    expect(screen.getByText("AVA redeems in blocks of 1,000: 1,000 AVA")).toBeTruthy()
    await waitFor(() => expect(amount().value).toBe("1,000"), { timeout: 2000 })
    expect(screen.getByText("AVA redeems in blocks of 1,000: 1,000 AVA")).toBeTruthy()
    type("1000")
    expect(screen.queryByText("AVA redeems in blocks of 1,000: 1,000 AVA")).toBeNull()
  })

  it("goes configure → review → receipt and redeems the typed AVA", async () => {
    const user = userEvent.setup()
    render(<RewardsActionPageClient closeHref="/portfolio?tab=wallet" />)
    type("1000")
    await user.click(primary())

    expect(screen.getByTestId("action-review-stage")).toBeTruthy()
    expect(screen.getByTestId("metric-fee-discount").textContent).toContain("2 bps off")
    expect(screen.getByTestId("metric-valid-until").textContent).toMatch(/[A-Z][a-z]{2} \d{1,2}, \d{4}/)
    expect(screen.getByTestId("metric-ava-left").textContent).toContain("300 AVA")
    // Nothing goes on chain, so no fee and no network cost.
    expect(screen.queryByTestId("metric-avana-fee")).toBeNull()
    expect(screen.queryByTestId("metric-network-cost")).toBeNull()
    // The review's send button is hold-to-confirm for a pointer; the keyboard's Enter sends at once.
    screen.getByRole("button", { name: "Redeem" }).focus()
    await user.keyboard("{Enter}")

    await waitFor(() => expect(screen.getByTestId("action-success-stage")).toBeTruthy())
    expect(state.redeem).toHaveBeenCalledWith(1)
    const receipt = screen.getByTestId("action-success-stage").textContent ?? ""
    expect(receipt).toContain("Redeem successful")
    expect(receipt).toContain("1,000 AVA")
    expect(receipt).toContain("2 bps off")
    expect(receipt).toContain(formatDisplayDate(1_900_000_000_000))
  })

  it("goes back from the review without redeeming", async () => {
    const user = userEvent.setup()
    render(<RewardsActionPageClient />)
    type("1000")
    await user.click(primary())
    await user.click(screen.getByText("Back"))
    expect(screen.queryByTestId("action-review-stage")).toBeNull()
    expect(state.redeem).not.toHaveBeenCalled()
  })

  it("stays on the review when the redemption did not happen, and spends nothing more", async () => {
    state.redeem.mockResolvedValueOnce({ ok: false })
    const user = userEvent.setup()
    render(<RewardsActionPageClient />)
    type("1000")
    await user.click(primary())
    // The review's send button is hold-to-confirm for a pointer; the keyboard's Enter sends at once.
    screen.getByRole("button", { name: "Redeem" }).focus()
    await user.keyboard("{Enter}")
    await waitFor(() => expect(state.redeem).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByTestId("action-review-stage")).toBeTruthy())
    expect(screen.queryByTestId("action-success-stage")).toBeNull()
  })

  it("cannot continue without enough AVA, or under one block", () => {
    state.rewards = wallet({ availablePoints: 400 })
    render(<RewardsActionPageClient />)
    type("1000")
    expect(primary().disabled).toBe(true)
    expect(primary()).toHaveTextContent("Not enough AVA")
    type("300")
    expect(primary().disabled).toBe(true)
    expect(primary()).toHaveTextContent("Min 1,000 AVA")
  })

  it("cannot continue at the discount limit", () => {
    state.rewards = wallet({ availablePoints: 9000, activeRedemptions: [{ bps: 2, endsAt: 1_900_000_000_000 }] })
    render(<RewardsActionPageClient />)
    type("1000")
    expect(primary().disabled).toBe(true)
    expect(primary()).toHaveTextContent("Discount limit reached")
  })
})

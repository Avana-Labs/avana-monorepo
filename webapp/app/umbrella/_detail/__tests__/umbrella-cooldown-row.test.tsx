import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { UmbrellaEntry } from "@/app/lib/umbrella/session"

const DAY = 86_400n
const END = 1_000n * DAY
const state = vi.hoisted(() => ({ entries: [] as UmbrellaEntry[] }))

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))
vi.mock("@/app/lib/umbrella/session", () => ({ useUmbrella: () => ({ entries: state.entries }) }))

import { UmbrellaCooldown } from "../UmbrellaCooldown"

/** A GHO stake whose cooldown ends at END, read at `chainTime`. */
function coolingEntry(chainTime: bigint): UmbrellaEntry {
  return {
    id: "gho",
    market: { symbol: "GHO", cooldown: 20n * DAY, window: 2n * DAY },
    position: {
      cooldownAssets: 50n,
      maxWithdraw: 50n,
      chainTime,
      cooldown: { amount: 50n, endOfCooldown: Number(END), withdrawalWindow: Number(2n * DAY) },
    },
  } as unknown as UmbrellaEntry
}

afterEach(cleanup)

// M25: at 1280 and 1440 an equal third left the status 87px, so "In cooldown" (91px) read "In cooldow…".
describe("Umbrella cooldown row", () => {
  it("keeps the status whole and sizes the reserve's column to fit it", () => {
    state.entries = [coolingEntry(END - 9n * DAY)]
    render(<UmbrellaCooldown onAction={vi.fn()} />)
    const status = screen.getByText("In cooldown")
    expect(status.className).toContain("whitespace-nowrap")
    expect(status.className).not.toContain("truncate")
    expect(status.closest("li")?.firstElementChild?.className).toContain(
      "sm:grid-cols-[minmax(max-content,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]",
    )
    expect(screen.getByText("9d 0h")).toBeTruthy()
  })

  // Phone rule: no button inside a card below lg (the pinned bar's Manage holds Unstake), and two words at most.
  it("keeps its button out of the card below lg, labelled without the countdown", () => {
    state.entries = [coolingEntry(END - 9n * DAY)]
    render(<UmbrellaCooldown onAction={vi.fn()} />)
    const button = screen.getByRole("button", { name: "Unstake" })
    expect(button.className).toContain("max-lg:hidden")
    expect(button).toBeDisabled()
  })
})

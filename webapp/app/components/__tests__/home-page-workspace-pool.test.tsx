import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const seen = vi.hoisted(() => [] as Array<{ kind: string; kept?: string }>)

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (value: string) => value, language: "EN" }) }))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({
  useBorrowSessionContext: () => ({ availableCollateralPools: [{ id: "pool" }] }),
}))
vi.mock("@/app/components/home/home-swap-action", () => ({ HomeSwapAction: () => null }))
vi.mock("@/app/components/home/home-borrow-loading", () => ({ HomeBorrowLoadingPanel: () => null }))
// The form itself: it names the pool it opened on, and its Pick button moves it to another, as the pool picker does.
vi.mock("@/app/components/action-page/borrow-action-page-client", () => ({
  BorrowActionPageClient: ({
    kind,
    keptMarketId,
    onMarketChange,
  }: {
    kind: string
    keptMarketId?: string
    onMarketChange?: (id: string) => void
  }) => {
    seen.push({ kind, kept: keptMarketId })
    return (
      <button type="button" onClick={() => onMarketChange?.(`${kind}-pool`)}>
        Pick
      </button>
    )
  },
}))

import { HomePageWorkspaceRuntime } from "../home-page-workspace-runtime"

afterEach(() => {
  cleanup()
  seen.length = 0
})

describe("the home card's tabs", () => {
  it("open each tab on the pool the last tab was on", async () => {
    render(<HomePageWorkspaceRuntime initialMode="borrow" />)
    fireEvent.click(await screen.findByRole("button", { name: "Pick" }))
    fireEvent.click(screen.getByRole("tab", { name: "Collect" }))
    await act(async () => undefined)
    expect(seen.filter((entry) => entry.kind === "claim").at(-1)?.kept).toBe("borrow-pool")

    fireEvent.click(await screen.findByRole("button", { name: "Pick" }))
    fireEvent.click(screen.getByRole("tab", { name: "Remove" }))
    await act(async () => undefined)
    expect(seen.filter((entry) => entry.kind === "remove").at(-1)?.kept).toBe("claim-pool")
  })

  it("opens the first tab on no pool", async () => {
    render(<HomePageWorkspaceRuntime initialMode="repay" />)
    await screen.findByRole("button", { name: "Pick" })
    expect(seen.at(-1)).toEqual({ kind: "repay", kept: undefined })
  })
})

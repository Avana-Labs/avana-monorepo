import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  profile: undefined as undefined | null | { preferences?: { name?: string } },
  save: vi.fn(async (_mutation: unknown, _args: unknown) => undefined),
}))

// The tab's personal reads (tab-state.ts) through the mocked reads below.
vi.mock("@/app/lib/convex/tab-state", async () => ({ useTabRead: (await import("@/app/lib/convex/shared-client-query")).useSharedQuery, tabPartOf: () => null }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({
  useSiweAuth: () => ({ isSignedIn: true, authedWallet: "0x0000000000000000000000000000000000000a11" }),
  useHydrated: () => true,
}))
vi.mock("@/app/lib/convex/shared-client-query", () => ({
  useSharedQuery: () => state.profile,
  sharedMutation: state.save,
}))

import { DisplayNameRow } from "../site-chrome/settings-sections"

beforeEach(() => {
  state.profile = undefined
  state.save.mockClear()
})
afterEach(cleanup)

// S7-125: the row read "Not set" while the name was loading, and saving from there erased it.
describe("the display name in Settings", () => {
  it("shows neither 'Not set' nor a way to edit until the stored name is in", () => {
    const view = render(<DisplayNameRow />)
    expect(screen.queryByText("Not set")).toBeNull()
    expect(screen.queryByRole("button")).toBeNull()
    state.profile = { preferences: { name: "Josue" } }
    view.rerender(<DisplayNameRow />)
    expect(screen.getByRole("button").textContent).toBe("Josue")
  })

  it("says 'Not set' once the server answers that there is none", () => {
    state.profile = null
    render(<DisplayNameRow />)
    expect(screen.getByRole("button").textContent).toBe("Not set")
  })

  it("sends nothing when the name did not change, and the new name when it did", async () => {
    state.profile = { preferences: { name: "Josue" } }
    render(<DisplayNameRow />)
    fireEvent.click(screen.getByRole("button"))
    expect(screen.getByRole("textbox")).toHaveValue("Josue")
    expect(screen.getByText("5/10")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    expect(state.save).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button"))
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "JM" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(state.save).toHaveBeenCalledTimes(1))
    expect(state.save.mock.calls[0]![1]).toEqual({ preferences: { name: "JM" } })
  })
})

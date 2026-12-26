import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"
import { loadLocale } from "@/app/lib/i18n/locale-loader"
import { StillPendingError } from "@/app/lib/routers/send-messages"

const WALLET = "0x00000000000000000000000000000000000000aa" as const
const ROW = {
  chainId: 1,
  router: "borrow",
  token: "0x00000000000000000000000000000000000000c1",
  spender: "0x00000000000000000000000000000000000000d1",
  symbol: "USDC",
}

vi.mock("@/app/lib/routers/router-approvals-cache", () => ({
  cachedRouterApprovals: () => [ROW],
  loadRouterApprovals: async () => [ROW],
  setCachedRouterApprovals: () => undefined,
}))
vi.mock("@/app/lib/chain/public-client", () => ({ chainPublicClient: () => ({}) }))
vi.mock("@/app/lib/borrow-system/chain-execution-viem", () => ({
  connectedBorrowWallet: async () => ({ account: WALLET }),
  viemRouterChain: () => ({}),
}))
vi.mock("@/app/lib/routers/router-allowances", () => ({
  revokeRouterAllowance: async () => Promise.reject(new StillPendingError(`0x${"ab".repeat(32)}`)),
}))

import { RouterApprovals } from "../router-approvals"

describe("a revoke still pending after the long wait", () => {
  beforeAll(async () => {
    await loadLocale("DE")
  })
  afterEach(cleanup)

  it("says so in the page's language", async () => {
    render(
      <DisplayPreferencesProvider initialLanguage="DE">
        <RouterApprovals wallet={WALLET} />
      </DisplayPreferencesProvider>,
    )
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button").at(-1)!)
    })
    await vi.waitFor(() => expect(screen.getByRole("status").textContent).toContain("Noch ausstehend"))
    expect(screen.getByRole("status").textContent).not.toContain("Still pending")
  })
})

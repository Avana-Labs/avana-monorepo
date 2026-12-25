import type { ReactNode } from "react"
import { renderHook } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { AvanaIdentityContext, LendSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { TransactAccessContext } from "@/app/lib/transact-access"
import { useDetailWalletBalances } from "../detail-wallet-balances"

vi.mock("@/app/lib/network-mode/client", async (original) => ({ ...(await original<object>()), useSandboxPage: () => true }))
vi.mock("@/app/lib/sandbox-mode/wallet-balances", () => ({
  useSandboxWalletBalances: () => [
    { id: "1", walletId: "w1", assetId: "eth", amount: 3.55, valueUsd: 1, sourceType: "wallet" },
    { id: "2", walletId: "w1", assetId: "weth", amount: 5, valueUsd: 1, sourceType: "wallet" },
  ],
}))

it("reads WETH and ETH as the two balances the Sandbox wallet holds", () => {
  const lend = { state: { markets: { eth: { marketId: "eth", asset: { symbol: "ETH" } } }, walletBalances: { w1: { eth: 3.55 } } } }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <TransactAccessContext.Provider value="ready">
      <AvanaIdentityContext.Provider value={{ walletId: "w1", walletAddress: "0x1" }}>
        <LendSessionContext.Provider value={lend as never}>{children}</LendSessionContext.Provider>
      </AvanaIdentityContext.Provider>
    </TransactAccessContext.Provider>
  )
  const { result } = renderHook(() => useDetailWalletBalances(), { wrapper })
  expect(result.current.token("WETH").amount).toBe(5)
  expect(result.current.token("ETH").amount).toBe(3.55)
})

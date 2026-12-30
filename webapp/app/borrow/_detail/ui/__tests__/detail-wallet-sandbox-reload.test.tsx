import type { ReactNode } from "react"
import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AvanaIdentityContext, BorrowSessionContext, LendSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { TokenPricesContext } from "@/app/lib/prices/token-prices-context"
import { TransactAccessContext } from "@/app/lib/transact-access"
import { useDetailWalletBalances } from "../detail-wallet-balances"

vi.mock("@/app/lib/network-mode/client", async (original) => ({ ...(await original<object>()), useSandboxPage: () => true }))
vi.mock("@/app/lib/sandbox-mode/wallet-balances", () => ({ useSandboxWalletBalances: () => undefined }))

const WALLET = "0x0000000000000000000000000000000000000a11"

afterEach(() => {
  window.sessionStorage.clear()
  window.localStorage.clear()
})

function wrapper({ read, usdc, lpUsd6 }: { read: boolean; usdc?: number; lpUsd6?: bigint }) {
  const lend = {
    positionsLoaded: read,
    state: {
      markets: { usdc: { marketId: "usdc", asset: { symbol: "USDC" } } },
      walletBalances: { [WALLET]: usdc === undefined ? {} : { usdc } },
      positions: {},
    },
  }
  const borrow = {
    positionsLoaded: read,
    state: { accounts: { [WALLET]: { walletLpBalancesUsd6: lpUsd6 === undefined ? {} : { "usdc-usdt": lpUsd6 } } } },
  }
  return function Wrap({ children }: { children: ReactNode }) {
    return (
      <TransactAccessContext.Provider value="ready">
        <AvanaIdentityContext.Provider value={{ walletId: WALLET, walletAddress: WALLET }}>
          <LendSessionContext.Provider value={lend as never}>
            <BorrowSessionContext.Provider value={borrow as never}>
              <TokenPricesContext.Provider value={{ usdc: 1 }}>{children}</TokenPricesContext.Provider>
            </BorrowSessionContext.Provider>
          </LendSessionContext.Provider>
        </AvanaIdentityContext.Provider>
      </TransactAccessContext.Provider>
    )
  }
}

describe("Sandbox Wallet balance cells on a reload", () => {
  it("show the tab's last balances while the Sandbox engine starts", () => {
    renderHook(() => useDetailWalletBalances(), { wrapper: wrapper({ read: true, usdc: 25_000, lpUsd6: 8_080_000_000n }) }).unmount()
    const { result } = renderHook(() => useDetailWalletBalances(), { wrapper: wrapper({ read: false }) })
    expect(result.current.loading).toBe(false)
    expect(result.current.token("USDC").amount).toBe(25_000)
    expect(result.current.lpLoading).toBe(false)
    expect(result.current.lpUsd("usdc-usdt")).toBe(8_080)
  })

  it("wait in a new tab instead of reading the LPs as none", () => {
    const { result } = renderHook(() => useDetailWalletBalances(), { wrapper: wrapper({ read: false }) })
    expect(result.current.loading).toBe(true)
    expect(result.current.lpLoading).toBe(true)
  })

  it("read the live balances once the wallet is read", () => {
    renderHook(() => useDetailWalletBalances(), { wrapper: wrapper({ read: true, usdc: 25_000 }) }).unmount()
    const { result } = renderHook(() => useDetailWalletBalances(), { wrapper: wrapper({ read: true, usdc: 24_000 }) })
    expect(result.current.token("USDC").amount).toBe(24_000)
  })
})

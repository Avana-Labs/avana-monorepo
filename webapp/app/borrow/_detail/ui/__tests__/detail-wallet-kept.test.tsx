import type { ReactNode } from "react"
import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { AvanaIdentityContext, BorrowSessionContext, LendSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { saveDeviceCopy, WALLET_LP_COPY } from "@/app/lib/chain/device-copy"
import { TokenPricesContext } from "@/app/lib/prices/token-prices-context"
import { TransactAccessContext } from "@/app/lib/transact-access"
import { useDetailWalletBalances } from "../detail-wallet-balances"

const WALLET = "0x00000000000000000000000000000000000000aa"

afterEach(() => window.localStorage.clear())

function wrapper(balances: Record<string, number>) {
  const lend = {
    positionsLoaded: false,
    state: { markets: { "chain-1-core-usdc": { marketId: "chain-1-core-usdc", asset: { symbol: "USDC" } } }, walletBalances: { [WALLET]: balances }, positions: {} },
  }
  const borrow = { lpBalancesLoaded: false, state: { accounts: { [WALLET]: { walletLpBalancesUsd6: {} } } } }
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

describe("Wallet balance cells while the wallet is read again", () => {
  it("show the balances already known instead of a skeleton", () => {
    saveDeviceCopy(WALLET_LP_COPY, WALLET, { "gho-usdc": 12_500_000n })
    const { result } = renderHook(() => useDetailWalletBalances(), { wrapper: wrapper({ "chain-1-core-usdc": 40 }) })
    expect(result.current.loading).toBe(false)
    expect(result.current.token("USDC").amount).toBe(40)
    expect(result.current.lpLoading).toBe(false)
    expect(result.current.lpUsd("gho-usdc")).toBe(12.5)
    expect(result.current.lpMarketIn(["gho-usdc", "other"])).toBe("gho-usdc")
  })

  it("wait on a first visit, when nothing is known yet", () => {
    const { result } = renderHook(() => useDetailWalletBalances(), { wrapper: wrapper({}) })
    expect(result.current.loading).toBe(true)
    expect(result.current.lpLoading).toBe(true)
  })
})

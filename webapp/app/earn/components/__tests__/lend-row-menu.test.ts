import { describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/earn",
}))

import type { DetailWalletBalances } from "@/app/borrow/_detail/ui/detail-wallet-balances"
import { lendRowMenu } from "../lend-asset-spokes"

function wallet(deposits: readonly string[] = []): DetailWalletBalances {
  return {
    connected: deposits.length > 0,
    loading: false,
    lpLoading: false,
    token: () => ({ amount: 0, usd: 0 }),
    lpUsd: () => 0,
    lpMarketIn: () => null,
    hasDeposit: (id) => deposits.includes(id),
    pledgedIn: () => null,
    debtIn: () => null,
  }
}

const labels = (items: ReturnType<typeof lendRowMenu>) => items.map((item) => item.label)
const t = (text: string) => text

describe("Earn row menu", () => {
  it("offers no Withdraw to a guest or a wallet with nothing deposited", () => {
    expect(labels(lendRowMenu(t, wallet(), "USDC", "usdc", "/earn/usdc"))).not.toContain("Withdraw")
  })

  it("offers Withdraw once the wallet holds a deposit in the market", () => {
    expect(labels(lendRowMenu(t, wallet(["usdc"]), "USDC", "usdc", "/earn/usdc"))).toContain("Withdraw")
  })
})

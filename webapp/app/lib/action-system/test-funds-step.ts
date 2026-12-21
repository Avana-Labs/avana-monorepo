import { isSandboxPage } from "@/app/lib/network-mode/client"
import { chainKey } from "@/app/lib/chains"
import { refreshWalletBalances } from "@/app/lib/swap-system/use-convex-wallet-balances"
import { refreshBorrowAccountsAfterFunding } from "@/app/lib/borrow-system/chain-refs"
import { fundTestnetWallet, TESTNET_GRANT_URL } from "@/app/lib/onboarding/testnet-funding"

/**
 * The testnet's "Get test funds" next step for a wallet that lacks a card's token or LP: the faucet grant, which
 * includes LP and is safe to repeat (the faucet grants each network once). None in the Sandbox, whose simulated wallet
 * never shows wallet funding (empty-states spec, Josue 2 Dec 2026), or without a wallet.
 */
export function testFundsStep(wallet: string | null | undefined, label: string): { label: string; onSelect: () => void } | null {
  if (!wallet || !/^0x[0-9a-fA-F]{40}$/.test(wallet) || isSandboxPage()) return null
  return { label, onSelect: () => void fundTestnetWallet(wallet) }
}

/**
 * "Get LP" on the testnet: the faucet mints the wallet one LP of this market (`POST /api/faucet/grant { chain, lp }`),
 * for a funded wallet whose grant covered other pools, so a Pledge or Loop card never ends on "No LP yet" (Sepolia run,
 * 20 Dec 2026). Resolves once the LP is minted and the wallet's LPs are read again; rejects when the faucet refused.
 */
export async function grantMarketLp(wallet: string, market: { chainId: number; integrationId?: number; marketId: string }) {
  const chain = chainKey(market.chainId)
  if (!chain || market.integrationId === undefined) throw new Error("no faucet for this market")
  const res = await fetch(TESTNET_GRANT_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chain, lp: `${market.integrationId}-${market.marketId}` }),
  })
  if (!res.ok) throw new Error(`faucet answered ${res.status}`)
  // The wallet's LP NFTs are read again now (the Pledge picker and Loop card read them), and its Borrow accounts.
  refreshWalletBalances()
  refreshBorrowAccountsAfterFunding(wallet)
}

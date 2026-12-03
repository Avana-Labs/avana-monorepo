import { isSandboxPage } from "@/app/lib/network-mode/client"
import { fundTestnetWallet } from "@/app/lib/onboarding/testnet-funding"

/**
 * The testnet's "Get test funds" next step for a wallet that lacks a card's token or LP: the faucet grant, which
 * includes LP and is safe to repeat (the faucet grants each network once). None in the Sandbox, whose simulated wallet
 * never shows wallet funding (empty-states spec, Josue 2 Dec 2026), or without a wallet.
 */
export function testFundsStep(wallet: string | null | undefined, label: string): { label: string; onSelect: () => void } | null {
  if (!wallet || !/^0x[0-9a-fA-F]{40}$/.test(wallet) || isSandboxPage()) return null
  return { label, onSelect: () => void fundTestnetWallet(wallet) }
}

import { parseAbi, type Address } from "viem"
import type { RouterReads } from "./pull"

/**
 * Whether the wallet can pay an action's app fee. A pledge, a removal and a loop take their fee from the wallet in a
 * token the user may never have held (GHO in a GHO-only market), so the form names it before Review.
 */

const ERC20 = parseAbi(["function balanceOf(address owner) view returns (uint256)"])

/** The wallet's balance of `token`; null when it cannot be read (the simulation decides then). */
export async function walletBalance(chain: RouterReads, owner: Address, token: Address): Promise<bigint | null> {
  try {
    return (await chain.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [owner] })) as bigint
  } catch {
    return null
  }
}

const FEE_NEEDED = /^You need (\S+) (\S+) in your wallet for the fee\.$/

/** "You need 1.98 GHO in your wallet for the fee.", rounded up so that holding what it says is enough. */
export function feeNeededMessage(units: bigint, decimals: number, symbol: string): string {
  const amount = Number(units) / 10 ** decimals
  const places = amount >= 0.01 ? 2 : 6
  const rounded = Math.ceil(amount * 10 ** places - 1e-9) / 10 ** places
  return `You need ${rounded.toLocaleString("en-US", { maximumFractionDigits: places })} ${symbol} in your wallet for the fee.`
}

/** The amount and token of a `feeNeededMessage`; null for any other text. */
export function parseFeeNeeded(message: string | null | undefined): { amount: string; symbol: string } | null {
  const match = message ? FEE_NEEDED.exec(message) : null
  return match ? { amount: match[1]!, symbol: match[2]! } : null
}

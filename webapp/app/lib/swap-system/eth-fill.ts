import { encodeAbiParameters, type Address, type Hex } from "viem"
import type { UniswapRoute } from "@/app/lib/swap-system/providers/uniswap"

/**
 * #4 (Josue: "Build keeper fill"): Sepolia's WETH is a test token with no deposit(), so ETH cannot be wrapped and swapped.
 * Selling ETH sends ONE plain transaction to the keeper instead: the ETH, and an order naming the route the app quoted,
 * the token wanted and the least the wallet accepts. The keeper prices it on its own quoter and pays the token from its
 * stock, or refunds the ETH (services/keeper/src/ethFill.ts reads the same layout).
 */
export const ETH_FILL_TAG = "0x6176666c" as const

/** The keeper that fills ETH sells; null when the deployment has none (ETH sells then stay unavailable). */
export function ethFillKeeper(): Address | null {
  const value = process.env.NEXT_PUBLIC_ETH_FILL_KEEPER
  return value && /^0x[0-9a-fA-F]{40}$/.test(value) ? (value as Address) : null
}

const V4_PATH_KEYS = {
  type: "tuple[]",
  components: [
    { name: "intermediateCurrency", type: "address" },
    { name: "fee", type: "uint24" },
    { name: "tickSpacing", type: "int24" },
    { name: "hooks", type: "address" },
    { name: "hookData", type: "bytes" },
  ],
} as const

export function encodeEthFillOrder(route: UniswapRoute, tokenOut: Address, minOut: bigint): Hex {
  const body = encodeAbiParameters(
    [{ type: "uint8" }, { type: "bytes" }, V4_PATH_KEYS, { type: "address" }, { type: "uint256" }],
    route.venue === "uniswap-v3" ? [3, route.path, [], tokenOut, minOut] : [4, "0x", route.path, tokenOut, minOut],
  )
  return `${ETH_FILL_TAG}${body.slice(2)}` as Hex
}

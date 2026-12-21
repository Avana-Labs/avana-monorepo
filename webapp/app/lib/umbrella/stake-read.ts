import { erc20Abi, formatUnits, parseAbi, type Address } from "viem"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { umbrellaDeployments, type UmbrellaDeployment } from "./deployment"

/** The Umbrella deployments this build is configured with; none when the record is missing or unreadable. */
export function chainUmbrellaDeployments(): UmbrellaDeployment[] {
  try {
    return umbrellaDeployments(process.env.NEXT_PUBLIC_AVANA_UMBRELLA_DEPLOYMENTS ?? "[]")
  } catch {
    return []
  }
}

const stakeAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function convertToAssets(uint256) view returns (uint256)",
  "function getStakerCooldown(address) view returns ((uint192 amount, uint32 endOfCooldown, uint32 withdrawalWindow))",
])

/** A wallet's stake in one Umbrella reserve, in the staked asset's own units. */
export type UmbrellaStake = {
  id: string
  symbol: string
  amount: number
  inCooldown: boolean
  /** The cooldown's end and its withdrawal window's end, ms; absent with no cooldown (and on older device copies). */
  cooldownEndsAt?: number
  windowEndsAt?: number
}

/** One stake token per reserve, however many Spokes it covers. */
export function stakeTokens(deployments: readonly UmbrellaDeployment[]): UmbrellaDeployment[] {
  return [...new Map(deployments.map((d) => [`${d.chainId}:${d.stakeToken.toLowerCase()}`, d])).values()]
}

/**
 * The wallet's Umbrella stakes, for the Portfolio and Ask AI: the stake token balance turned into the staked asset
 * (stake shares → supply shares → asset). The first four reads of every reserve leave in one Multicall3 call; a
 * reserve the wallet does not stake in costs no more. The full position (rewards, limits) is the Umbrella page's read.
 */
export async function readUmbrellaStakes(deployments: readonly UmbrellaDeployment[], account: Address): Promise<UmbrellaStake[]> {
  const rows = await Promise.all(
    stakeTokens(deployments).map(async (config): Promise<UmbrellaStake | null> => {
      const client = chainPublicClient(config.chainId)
      if (!client) throw new Error("RPC unavailable for this chain.")
      const stake = { address: config.stakeToken, abi: stakeAbi } as const
      const [shares, cooldown, symbol, decimals] = await Promise.all([
        client.readContract({ ...stake, functionName: "balanceOf", args: [account] }),
        client.readContract({ ...stake, functionName: "getStakerCooldown", args: [account] }),
        client.readContract({ address: config.asset, abi: erc20Abi, functionName: "symbol" }),
        client.readContract({ address: config.asset, abi: erc20Abi, functionName: "decimals" }),
      ])
      if (shares === 0n) return null
      const supplyShares = await client.readContract({ ...stake, functionName: "convertToAssets", args: [shares] })
      const assets = await client.readContract({
        address: config.tokenizationSpoke,
        abi: stakeAbi,
        functionName: "convertToAssets",
        args: [supplyShares],
      })
      return {
        id: `${config.chainId}:${config.stakeToken.toLowerCase()}`,
        symbol,
        amount: Number(formatUnits(assets, decimals)),
        inCooldown: BigInt(cooldown.amount) > 0n,
        ...(BigInt(cooldown.amount) > 0n
          ? {
              cooldownEndsAt: Number(cooldown.endOfCooldown) * 1000,
              windowEndsAt: (Number(cooldown.endOfCooldown) + Number(cooldown.withdrawalWindow)) * 1000,
            }
          : {}),
      }
    }),
  )
  return rows.filter((row): row is UmbrellaStake => row !== null)
}

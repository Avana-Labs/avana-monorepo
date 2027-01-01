import { erc20Abi, formatUnits, parseAbi, type Address } from "viem"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import type { UmbrellaDeployment } from "./deployment"
import { stakeInCooldown, stakeTokens, type UmbrellaStake } from "./stake-read"

// The chain read of the stakes, with the viem code it needs: loaded only where a chain wallet is read.

const stakeAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function convertToAssets(uint256) view returns (uint256)",
  "function getStakerCooldown(address) view returns ((uint192 amount, uint32 endOfCooldown, uint32 withdrawalWindow))",
])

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
      const cooling = BigInt(cooldown.amount) > 0n
      const cooldownEndsAt = Number(cooldown.endOfCooldown) * 1000
      const windowEndsAt = (Number(cooldown.endOfCooldown) + Number(cooldown.withdrawalWindow)) * 1000
      const inCooldown = stakeInCooldown({ inCooldown: cooling, windowEndsAt }, Date.now())
      return {
        id: `${config.chainId}:${config.stakeToken.toLowerCase()}`,
        symbol,
        amount: Number(formatUnits(assets, decimals)),
        inCooldown,
        ...(inCooldown ? { cooldownEndsAt, windowEndsAt } : {}),
      }
    }),
  )
  return rows.filter((row): row is UmbrellaStake => row !== null)
}

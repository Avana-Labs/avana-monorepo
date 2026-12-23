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

/**
 * Whether a stake is in cooldown now: from `cooldown()` until its unstake window closes (the stake token's
 * `_maxWithdrawable`: `endOfCooldown + withdrawalWindow` inclusive). `getStakerCooldown` keeps the snapshot after
 * the window closes, so the amount alone read a long-expired cooldown as running.
 */
export function stakeInCooldown(stake: Pick<UmbrellaStake, "inCooldown" | "windowEndsAt">, now: number): boolean {
  return stake.inCooldown && (stake.windowEndsAt === undefined || now <= stake.windowEndsAt)
}

/**
 * The Sandbox stake's cooldown, from its tranches (the engine's source of truth): the earliest tranche whose unstake
 * window is still open, the one an unstake consumes first. None open: no cooldown.
 */
export function sandboxStakeCooldown(
  tranches: ReadonlyArray<{ endsAt?: number; windowEndsAt?: number; amountUsd?: number }> | undefined,
  now: number,
): Pick<UmbrellaStake, "inCooldown" | "cooldownEndsAt" | "windowEndsAt"> {
  const open = (tranches ?? [])
    .flatMap(({ endsAt, windowEndsAt, amountUsd }) =>
      typeof endsAt === "number" && typeof windowEndsAt === "number" && now < windowEndsAt && (amountUsd ?? 1) > 0
        ? [{ endsAt, windowEndsAt }]
        : [],
    )
    .sort((a, b) => a.endsAt - b.endsAt)[0]
  return open ? { inCooldown: true, cooldownEndsAt: open.endsAt, windowEndsAt: open.windowEndsAt } : { inCooldown: false }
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

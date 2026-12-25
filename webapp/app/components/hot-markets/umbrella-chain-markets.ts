import { erc20Abi, isAddress, isAddressEqual, parseAbi, zeroAddress } from "viem"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"
import type { UmbrellaDeployment } from "@/app/lib/umbrella/deployment"
import { umbrellaStakeUsd } from "./hot-markets-model"
import type { UmbrellaMarketFigures } from "./use-umbrella-markets"

/**
 * Hot markets' Umbrella figures on a chain: each stake market's reward APY and the value staked in it, with only the
 * views they take. The Umbrella page's reader (app/lib/umbrella/chain.ts) also brings the action router, its permits
 * and fees, which a list page never sends, so this module is loaded on its own, after the page, and only on a chain.
 * Its formulas are that reader's: staked = the stake token's total assets as Hub asset units; reward APY = a year of
 * the current emissions over the staked amount, compounded, when every reward is paid in the staked asset.
 */

const stakeAbi = parseAbi(["function totalAssets() view returns (uint256)"])
const sharesAbi = parseAbi(["function convertToAssets(uint256) view returns (uint256)"])
const rewardsAbi = parseAbi([
  "function getAllRewards(address) view returns (address[])",
  "function calculateCurrentEmission(address asset, address reward) view returns (uint256)",
])
const umbrellaAbi = parseAbi(["function isSpokeCovered(address hub, uint256 assetId, address spoke) view returns (bool)"])
const riskAbi = parseAbi([
  "function liquidationFeeRecipient(address spoke, uint256 reserveId) view returns (address)",
  "function deficitSettler(address spoke, uint256 reserveId) view returns (address)",
])
const spokeAbi = parseAbi(["function ORACLE() view returns (address)"])
const priceAbi = parseAbi(["function getReservePrice(uint256 reserveId) view returns (uint256)"])
const YEAR_SECONDS = 31_536_000n

/** A stake market's reward APY (percent) as the Umbrella page shows it, null without a reward in the staked asset. */
export function umbrellaRewardApy(annualReward: bigint | null, staked: bigint): number | null {
  return annualReward !== null && staked > 0n ? aprToApyPct(Number((annualReward * 10_000n) / staked) / 100) : null
}

/** One stake market from its first covered Spoke; its reads go out as one multicall (`chainPublicClient`). */
async function readStakeMarket(id: string, config: UmbrellaDeployment): Promise<UmbrellaMarketFigures> {
  const client = chainPublicClient(config.chainId)
  if (!client) throw new Error("RPC unavailable for this chain.")
  const { asset, stakeToken, rewardsController, umbrella, hub, spoke, riskModule } = config
  const reserveId = BigInt(config.debtReserveId)
  const [symbol, decimals, shares, rewardTokens, covered, oracle, recipient, settler] = await Promise.all([
    client.readContract({ address: asset, abi: erc20Abi, functionName: "symbol" }),
    client.readContract({ address: asset, abi: erc20Abi, functionName: "decimals" }),
    client.readContract({ address: stakeToken, abi: stakeAbi, functionName: "totalAssets" }),
    client.readContract({ address: rewardsController, abi: rewardsAbi, functionName: "getAllRewards", args: [stakeToken] }),
    client.readContract({
      address: umbrella,
      abi: umbrellaAbi,
      functionName: "isSpokeCovered",
      args: [hub, BigInt(config.assetId), spoke],
    }),
    client.readContract({ address: spoke, abi: spokeAbi, functionName: "ORACLE" }),
    client.readContract({ address: riskModule, abi: riskAbi, functionName: "liquidationFeeRecipient", args: [spoke, reserveId] }),
    client.readContract({ address: riskModule, abi: riskAbi, functionName: "deficitSettler", args: [spoke, reserveId] }),
  ])
  const paidInAsset = rewardTokens.every((token) => isAddressEqual(token, asset))
  const [staked, priceUsd8, emissions] = await Promise.all([
    shares
      ? client.readContract({ address: config.tokenizationSpoke, abi: sharesAbi, functionName: "convertToAssets", args: [shares] })
      : Promise.resolve(0n),
    client.readContract({ address: oracle, abi: priceAbi, functionName: "getReservePrice", args: [reserveId] }),
    paidInAsset
      ? Promise.all(
          rewardTokens.map((token) =>
            client.readContract({
              address: rewardsController,
              abi: rewardsAbi,
              functionName: "calculateCurrentEmission",
              args: [stakeToken, token],
            }),
          ),
        )
      : Promise.resolve(null),
  ])
  const annualReward = emissions ? emissions.reduce((total, next) => total + next, 0n) * YEAR_SECONDS : null
  return {
    id,
    symbol,
    // Rewards paid in another token than the staked one have no APY here: the market is left out of the ranking.
    apyPct: umbrellaRewardApy(annualReward, staked) ?? Number.NaN,
    tvlUsd: umbrellaStakeUsd(staked, decimals, priceUsd8),
    // Live coverage, as the Umbrella page reads it: covered, its fee routed to the offset, its deficits settled here.
    active: covered && isAddressEqual(recipient, config.offsetWallet) && isAddressEqual(settler, umbrella),
    chainId: config.chainId,
    hub,
    assetId: config.assetId,
  }
}

const ADDRESS_FIELDS = [
  "umbrella",
  "rewardsController",
  "stakeToken",
  "tokenizationSpoke",
  "hub",
  "asset",
  "spoke",
  "riskModule",
  "offsetWallet",
] as const

/**
 * The deployment records' shape (the Umbrella page checks it with its zod schema, app/lib/umbrella/deployment.ts); a
 * plain check here keeps zod out of every list page. A record that does not fit is skipped.
 */
export function parseUmbrellaDeployments(raw: string): UmbrellaDeployment[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  const isId = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0
  return (Array.isArray(parsed) ? parsed : [parsed]).filter((entry): entry is UmbrellaDeployment => {
    if (!entry || typeof entry !== "object") return false
    const record = entry as Record<string, unknown>
    return (
      isId(record.chainId) &&
      (record.chainId as number) > 0 &&
      isId(record.assetId) &&
      isId(record.debtReserveId) &&
      ADDRESS_FIELDS.every((field) => {
        const value = record[field]
        return typeof value === "string" && isAddress(value) && value !== zeroAddress
      })
    )
  })
}

/**
 * The stake markets of one chain's Umbrella deployments (the build's public records, which the Umbrella page reads
 * too): one per stake token, several covered Spokes of one token being one market. A market whose read fails is left
 * out.
 */
export async function readUmbrellaChainMarkets(chainId: number): Promise<UmbrellaMarketFigures[]> {
  const deployments = parseUmbrellaDeployments(process.env.NEXT_PUBLIC_AVANA_UMBRELLA_DEPLOYMENTS ?? "[]")
  const byStakeToken = new Map<string, UmbrellaDeployment>()
  for (const deployment of deployments) {
    if (deployment.chainId !== chainId) continue
    const key = `${deployment.chainId}:${deployment.stakeToken.toLowerCase()}`
    if (!byStakeToken.has(key)) byStakeToken.set(key, deployment)
  }
  const markets = await Promise.all(
    [...byStakeToken].map(([id, deployment]) => readStakeMarket(id, deployment).then((market) => [market], () => [])),
  )
  return markets.flat()
}

import { encodeFunctionData, erc20Abi, isAddressEqual, parseAbi, type Address, type Hex } from "viem"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import type { UmbrellaDeployment } from "./deployment"

const stakeAbi = parseAbi([
  "function asset() view returns (address)",
  "function totalAssets() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function convertToAssets(uint256) view returns (uint256)",
  "function maxDeposit(address) view returns (uint256)",
  "function maxWithdraw(address) view returns (uint256)",
  "function getCooldown() view returns (uint256)",
  "function getUnstakeWindow() view returns (uint256)",
  "function getStakerCooldown(address) view returns ((uint192 amount, uint32 endOfCooldown, uint32 withdrawalWindow))",
  "function deposit(uint256 assets, address receiver) returns (uint256)",
  "function cooldown()",
  "function withdraw(uint256 assets, address receiver, address owner) returns (uint256)",
])
const umbrellaAbi = parseAbi([
  "function isSpokeCovered(address hub, uint256 assetId, address spoke) view returns (bool)",
  "function getDeficitOffset(address hub, uint256 assetId, address spoke) view returns (uint256)",
  "function getPendingDeficit(address hub, uint256 assetId, address spoke) view returns (uint256)",
])
const hubAbi = parseAbi(["function getSpokeDeficitRay(uint256 assetId, address spoke) view returns (uint256)"])
const feeAbi = parseAbi(["function liquidationFeeRecipient(address spoke, uint256 reserveId) view returns (address)"])
const spokeAbi = parseAbi(["function ORACLE() view returns (address)"])
const priceAbi = parseAbi(["function getReservePrice(uint256 reserveId) view returns (uint256)"])
const RAY = 1_000_000_000_000_000_000_000_000_000n
const rewardsAbi = parseAbi([
  "function getAssetData(address) view returns ((uint256 targetLiquidity, uint256 lastUpdateTimestamp))",
  "function getAllRewards(address) view returns (address[])",
  "function calculateCurrentEmission(address asset, address reward) view returns (uint256)",
  "function calculateCurrentUserRewards(address asset, address user) view returns (address[], uint256[])",
  "function claimAllRewards(address asset, address receiver) returns (address[], uint256[])",
])

function readClient(chainId: number) {
  const client = chainPublicClient(chainId)
  if (!client) throw new Error("RPC unavailable for this chain.")
  return client
}

/** Reads the configured Aave V4 coverage scope and its live stake and deficit balances. */
export async function readUmbrellaMarket(config: UmbrellaDeployment) {
  const client = readClient(config.chainId)
  const { asset, stakeToken, umbrella, rewardsController, hub, spoke } = config
  const assetId = BigInt(config.assetId)
  const scope = { address: umbrella, abi: umbrellaAbi, args: [hub, assetId, spoke] as const }
  const [
    symbol,
    decimals,
    stakingAsset,
    staked,
    cooldown,
    window,
    rewardSettings,
    rewardTokens,
    offset,
    pending,
    deficitRay,
    covered,
    feeWallet,
    offsetBalance,
    assetName,
    priceUsd8,
  ] = await Promise.all([
    client.readContract({ address: asset, abi: erc20Abi, functionName: "symbol" }),
    client.readContract({ address: asset, abi: erc20Abi, functionName: "decimals" }),
    client.readContract({ address: stakeToken, abi: stakeAbi, functionName: "asset" }),
    client.readContract({ address: stakeToken, abi: stakeAbi, functionName: "totalAssets" }),
    client.readContract({ address: stakeToken, abi: stakeAbi, functionName: "getCooldown" }),
    client.readContract({ address: stakeToken, abi: stakeAbi, functionName: "getUnstakeWindow" }),
    client.readContract({
      address: rewardsController,
      abi: rewardsAbi,
      functionName: "getAssetData",
      args: [stakeToken],
    }),
    client.readContract({
      address: rewardsController,
      abi: rewardsAbi,
      functionName: "getAllRewards",
      args: [stakeToken],
    }),
    client.readContract({ ...scope, functionName: "getDeficitOffset" }),
    client.readContract({ ...scope, functionName: "getPendingDeficit" }),
    client.readContract({ address: hub, abi: hubAbi, functionName: "getSpokeDeficitRay", args: [assetId, spoke] }),
    client.readContract({ ...scope, functionName: "isSpokeCovered" }),
    client.readContract({
      address: config.riskModule,
      abi: feeAbi,
      functionName: "liquidationFeeRecipient",
      args: [spoke, BigInt(config.debtReserveId)],
    }),
    client.readContract({ address: asset, abi: erc20Abi, functionName: "balanceOf", args: [config.offsetWallet] }),
    client.readContract({ address: asset, abi: erc20Abi, functionName: "name" }),
    client.readContract({ address: spoke, abi: spokeAbi, functionName: "ORACLE" }).then((oracle) =>
      client.readContract({
        address: oracle,
        abi: priceAbi,
        functionName: "getReservePrice",
        args: [BigInt(config.debtReserveId)],
      }),
    ),
  ])
  if (!isAddressEqual(stakingAsset, asset)) throw new Error("This deployment requires a separate staking asset.")
  if (priceUsd8 <= 0n) throw new Error("The coverage asset price is unavailable.")
  const annualReward = rewardTokens.every((token) => isAddressEqual(token, asset))
    ? await Promise.all(
        rewardTokens.map((token) =>
          client.readContract({
            address: rewardsController,
            abi: rewardsAbi,
            functionName: "calculateCurrentEmission",
            args: [stakeToken, token],
          }),
        ),
      ).then((emissions) => emissions.reduce((total, next) => total + next, 0n) * 31_536_000n)
    : null
  return {
    symbol,
    assetName,
    decimals,
    priceUsd8,
    staked,
    cooldown,
    window,
    target: rewardSettings.targetLiquidity,
    offset,
    pending,
    offsetBalance,
    deficit: (deficitRay + RAY - 1n) / RAY,
    active: covered && isAddressEqual(feeWallet, config.offsetWallet),
    rewardApr: annualReward !== null && staked > 0n ? Number((annualReward * 10_000n) / staked) / 100 : null,
  }
}

/** Reads shared stake data once and adds each covered Spoke's deficit ledger once. */
export async function readUmbrellaMarketGroup(configs: UmbrellaDeployment[]) {
  if (!configs.length) throw new Error("A staking reserve must have a coverage scope.")
  const unique = [
    ...new Map(
      configs.map((config) => [`${config.hub.toLowerCase()}:${config.assetId}:${config.spoke.toLowerCase()}`, config]),
    ).values(),
  ]
  const [base, ...remaining] = unique
  if (
    unique.some(
      (config) =>
        config.chainId !== base.chainId ||
        !isAddressEqual(config.stakeToken, base.stakeToken) ||
        !isAddressEqual(config.asset, base.asset) ||
        !isAddressEqual(config.umbrella, base.umbrella) ||
        !isAddressEqual(config.rewardsController, base.rewardsController),
    )
  ) {
    throw new Error("Coverage scopes must share one staking asset and deployment.")
  }
  const client = readClient(base.chainId)
  const market = await readUmbrellaMarket(base)
  const scopes = await Promise.all(
    remaining.map(async (config) => {
      const args = [config.hub, BigInt(config.assetId), config.spoke] as const
      const [offset, pending, deficitRay, covered, recipient] = await Promise.all([
        client.readContract({ address: config.umbrella, abi: umbrellaAbi, functionName: "getDeficitOffset", args }),
        client.readContract({ address: config.umbrella, abi: umbrellaAbi, functionName: "getPendingDeficit", args }),
        client.readContract({
          address: config.hub,
          abi: hubAbi,
          functionName: "getSpokeDeficitRay",
          args: [BigInt(config.assetId), config.spoke],
        }),
        client.readContract({ address: config.umbrella, abi: umbrellaAbi, functionName: "isSpokeCovered", args }),
        client.readContract({
          address: config.riskModule,
          abi: feeAbi,
          functionName: "liquidationFeeRecipient",
          args: [config.spoke, BigInt(config.debtReserveId)],
        }),
      ])
      return {
        offset,
        pending,
        deficit: (deficitRay + RAY - 1n) / RAY,
        active: covered && isAddressEqual(recipient, config.offsetWallet),
      }
    }),
  )
  const otherWallets = [...new Set(remaining.map((config) => config.offsetWallet.toLowerCase()))].filter(
    (wallet) => wallet !== base.offsetWallet.toLowerCase(),
  )
  const otherBalances = await Promise.all(
    otherWallets.map((wallet) =>
      client.readContract({
        address: base.asset,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [wallet as Address],
      }),
    ),
  )
  return {
    ...market,
    offset: scopes.reduce((total, scope) => total + scope.offset, market.offset),
    pending: scopes.reduce((total, scope) => total + scope.pending, market.pending),
    deficit: scopes.reduce((total, scope) => total + scope.deficit, market.deficit),
    offsetBalance: otherBalances.reduce((total, balance) => total + balance, market.offsetBalance),
    active: market.active && scopes.every((scope) => scope.active),
  }
}

/** Reads the wallet's staking position and claimable rewards from the protocol. */
export async function readUmbrellaPosition(config: UmbrellaDeployment, account: Address) {
  const client = readClient(config.chainId)
  const stake = { address: config.stakeToken, abi: stakeAbi, args: [account] as const }
  const [balance, shares, maxDeposit, maxWithdraw, cooldown, chainTime, [rewardTokens, rewardAmounts]] =
    await Promise.all([
      client.readContract({ address: config.asset, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
      client.readContract({ ...stake, functionName: "balanceOf" }),
      client.readContract({ ...stake, functionName: "maxDeposit" }),
      client.readContract({ ...stake, functionName: "maxWithdraw" }),
      client.readContract({ ...stake, functionName: "getStakerCooldown" }),
      client.getBlock().then((block) => block.timestamp),
      client.readContract({
        address: config.rewardsController,
        abi: rewardsAbi,
        functionName: "calculateCurrentUserRewards",
        args: [config.stakeToken, account],
      }),
    ])
  const cooldownShares = BigInt(cooldown.amount) < shares ? BigInt(cooldown.amount) : shares
  const [staked, cooldownAssets, rewards] = await Promise.all([
    shares
      ? client.readContract({
          address: config.stakeToken,
          abi: stakeAbi,
          functionName: "convertToAssets",
          args: [shares],
        })
      : 0n,
    cooldownShares
      ? client.readContract({
          address: config.stakeToken,
          abi: stakeAbi,
          functionName: "convertToAssets",
          args: [cooldownShares],
        })
      : 0n,
    Promise.all(
      rewardTokens.map(async (token, index) => ({
        token,
        amount: rewardAmounts[index] ?? 0n,
        symbol: await client.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }),
        decimals: await client.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }),
      })),
    ),
  ])
  return { balance, shares, maxDeposit, maxWithdraw, staked, cooldownAssets, cooldown, chainTime, rewards }
}

export type UmbrellaAction = "stake" | "cooldown" | "unstake" | "claim"

class UmbrellaWalletUnavailable extends Error {
  constructor() {
    super("Connect the signed-in wallet on this market's network.")
    this.name = "UmbrellaWalletUnavailable"
  }
}

/** Sends the approved wallet's transaction and waits for the chain before refreshing balances. */
export async function sendUmbrellaAction(
  config: UmbrellaDeployment,
  account: Address,
  action: UmbrellaAction,
  amount: bigint,
  onHash: (hash: Hex, step: string) => void,
) {
  const client = readClient(config.chainId)
  const { connectedBorrowWallet } = await import("@/app/lib/borrow-system/chain-execution-viem")
  const wallet = await connectedBorrowWallet(config.chainId)
  if (!wallet || !isAddressEqual(wallet.account, account)) throw new UmbrellaWalletUnavailable()

  const send = async (to: Address, data: Hex, step: string) => {
    const hash = await wallet.sendTransaction({ to, data })
    onHash(hash, step)
    const receipt = await client.waitForTransactionReceipt({ hash })
    if (receipt.status !== "success") throw new Error("The transaction reverted.")
    return hash
  }

  switch (action) {
    case "stake": {
      const allowance = await client.readContract({
        address: config.asset,
        abi: erc20Abi,
        functionName: "allowance",
        args: [account, config.stakeToken],
      })
      if (allowance < amount) {
        await send(
          config.asset,
          encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [config.stakeToken, amount] }),
          "Approval",
        )
      }
      return send(
        config.stakeToken,
        encodeFunctionData({ abi: stakeAbi, functionName: "deposit", args: [amount, account] }),
        "Stake",
      )
    }
    case "cooldown":
      return send(config.stakeToken, encodeFunctionData({ abi: stakeAbi, functionName: "cooldown" }), "Cooldown")
    case "unstake":
      return send(
        config.stakeToken,
        encodeFunctionData({ abi: stakeAbi, functionName: "withdraw", args: [amount, account, account] }),
        "Unstake",
      )
    case "claim":
      return send(
        config.rewardsController,
        encodeFunctionData({ abi: rewardsAbi, functionName: "claimAllRewards", args: [config.stakeToken, account] }),
        "Rewards claim",
      )
  }
}

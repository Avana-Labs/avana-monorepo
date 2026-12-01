import {
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  maxUint256,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem"
import { trackEvent } from "@/app/lib/analytics/track-event"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { buildActionBatch, sendActionBatch, type BatchChain, type Call } from "@/app/lib/fees/fee-batch"
import { viemBatchChain } from "@/app/lib/fees/fee-batch-viem"
import { frontendFeeAmount, frontendFeeRules } from "@/app/lib/fees/front-end-fee"
import type { UmbrellaDeployment } from "./deployment"
import { UMBRELLA_FEE_ACTIONS, type UmbrellaAction } from "./fees"

/** Aave's UmbrellaStakeToken: an ERC-4626 vault over TokenizationSpoke shares, with a cooldown. */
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
/** Aave V4's TokenizationSpoke: Hub supply as ERC-4626 shares, earning the Hub's supply interest. */
const sharesAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function convertToAssets(uint256) view returns (uint256)",
  "function convertToShares(uint256) view returns (uint256)",
  "function previewDeposit(uint256) view returns (uint256)",
  "function previewRedeem(uint256) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function deposit(uint256 assets, address receiver) returns (uint256)",
  "function redeem(uint256 shares, address receiver, address owner) returns (uint256)",
])
const umbrellaAbi = parseAbi([
  "function isSpokeCovered(address hub, uint256 assetId, address spoke) view returns (bool)",
  "function getDeficitOffset(address hub, uint256 assetId, address spoke) view returns (uint256)",
  "function getPendingDeficit(address hub, uint256 assetId, address spoke) view returns (uint256)",
  "function getEscrowAssets(address hub, uint256 assetId) view returns (uint256)",
])
const hubAbi = parseAbi(["function getSpokeDeficitRay(uint256 assetId, address spoke) view returns (uint256)"])
const riskAbi = parseAbi([
  "function liquidationFeeRecipient(address spoke, uint256 reserveId) view returns (address)",
  "function deficitSettler(address spoke, uint256 reserveId) view returns (address)",
])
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

type Client = ReturnType<typeof readClient>

/** Hub asset units of `shares` TokenizationSpoke shares; zero needs no read. */
function sharesToAssets(client: Client, config: UmbrellaDeployment, shares: bigint) {
  return shares
    ? client.readContract({
        address: config.tokenizationSpoke,
        abi: sharesAbi,
        functionName: "convertToAssets",
        args: [shares],
      })
    : Promise.resolve(0n)
}

/** Whether a Spoke's coverage is live: covered, its fee routed to the offset and its deficits settled by this Umbrella. */
async function scopeActive(client: Client, config: UmbrellaDeployment, covered: boolean) {
  if (!covered) return false
  const args = [config.spoke, BigInt(config.debtReserveId)] as const
  const [recipient, settler] = await Promise.all([
    client.readContract({ address: config.riskModule, abi: riskAbi, functionName: "liquidationFeeRecipient", args }),
    client.readContract({ address: config.riskModule, abi: riskAbi, functionName: "deficitSettler", args }),
  ])
  return isAddressEqual(recipient, config.offsetWallet) && isAddressEqual(settler, config.umbrella)
}

/** Reads the configured Aave V4 coverage scope and its live stake, escrow and deficit balances, in hub asset units. */
export async function readUmbrellaMarket(config: UmbrellaDeployment) {
  const client = readClient(config.chainId)
  const { asset, stakeToken, umbrella, rewardsController, hub, spoke } = config
  const assetId = BigInt(config.assetId)
  const scope = { address: umbrella, abi: umbrellaAbi, args: [hub, assetId, spoke] as const }
  const [
    symbol,
    decimals,
    stakingAsset,
    stakedShares,
    cooldown,
    window,
    rewardSettings,
    rewardTokens,
    offset,
    pending,
    deficitRay,
    covered,
    escrow,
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
    client.readContract({ address: umbrella, abi: umbrellaAbi, functionName: "getEscrowAssets", args: [hub, assetId] }),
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
  if (!isAddressEqual(stakingAsset, config.tokenizationSpoke)) {
    throw new Error("This deployment stakes another asset than its supply shares.")
  }
  if (priceUsd8 <= 0n) throw new Error("The coverage asset price is unavailable.")
  const [staked, target, active] = await Promise.all([
    sharesToAssets(client, config, stakedShares),
    sharesToAssets(client, config, rewardSettings.targetLiquidity),
    scopeActive(client, config, covered),
  ])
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
    target,
    offset,
    pending,
    /** Hub supply the Umbrella holds as the Avana Deficits Offset escrow. */
    offsetBalance: escrow,
    deficit: (deficitRay + RAY - 1n) / RAY,
    active,
    rewardApr: annualReward !== null && staked > 0n ? Number((annualReward * 10_000n) / staked) / 100 : null,
  }
}

/** Reads shared stake data and the escrow once and adds each covered Spoke's deficit ledger once. */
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
        config.assetId !== base.assetId ||
        !isAddressEqual(config.hub, base.hub) ||
        !isAddressEqual(config.stakeToken, base.stakeToken) ||
        !isAddressEqual(config.asset, base.asset) ||
        !isAddressEqual(config.umbrella, base.umbrella) ||
        !isAddressEqual(config.tokenizationSpoke, base.tokenizationSpoke) ||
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
      const [offset, pending, deficitRay, covered] = await Promise.all([
        client.readContract({ address: config.umbrella, abi: umbrellaAbi, functionName: "getDeficitOffset", args }),
        client.readContract({ address: config.umbrella, abi: umbrellaAbi, functionName: "getPendingDeficit", args }),
        client.readContract({
          address: config.hub,
          abi: hubAbi,
          functionName: "getSpokeDeficitRay",
          args: [BigInt(config.assetId), config.spoke],
        }),
        client.readContract({ address: config.umbrella, abi: umbrellaAbi, functionName: "isSpokeCovered", args }),
      ])
      return {
        offset,
        pending,
        deficit: (deficitRay + RAY - 1n) / RAY,
        active: await scopeActive(client, config, covered),
      }
    }),
  )
  // One escrow per hub asset backs every covered Spoke, so it is counted once.
  return {
    ...market,
    offset: scopes.reduce((total, scope) => total + scope.offset, market.offset),
    pending: scopes.reduce((total, scope) => total + scope.pending, market.pending),
    deficit: scopes.reduce((total, scope) => total + scope.deficit, market.deficit),
    active: market.active && scopes.every((scope) => scope.active),
  }
}

/** Reads the wallet's staking position and claimable rewards, in hub asset units. */
export async function readUmbrellaPosition(config: UmbrellaDeployment, account: Address) {
  const client = readClient(config.chainId)
  const stake = { address: config.stakeToken, abi: stakeAbi, args: [account] as const }
  const [
    balance,
    stakeShares,
    idleShares,
    maxDepositShares,
    maxWithdrawShares,
    cooldown,
    chainTime,
    [rewardTokens, rewardAmounts],
  ] = await Promise.all([
    client.readContract({ address: config.asset, abi: erc20Abi, functionName: "balanceOf", args: [account] }),
    client.readContract({ ...stake, functionName: "balanceOf" }),
    client.readContract({
      address: config.tokenizationSpoke,
      abi: sharesAbi,
      functionName: "balanceOf",
      args: [account],
    }),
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
  const cooldownStakeShares = BigInt(cooldown.amount) < stakeShares ? BigInt(cooldown.amount) : stakeShares
  const stakeToShares = (amount: bigint) =>
    amount
      ? client.readContract({
          address: config.stakeToken,
          abi: stakeAbi,
          functionName: "convertToAssets",
          args: [amount],
        })
      : Promise.resolve(0n)
  const [stakedShares, cooldownShares] = await Promise.all([
    stakeToShares(stakeShares),
    stakeToShares(cooldownStakeShares),
  ])
  const [staked, cooldownAssets, maxDeposit, maxWithdraw, idle, rewards] = await Promise.all([
    sharesToAssets(client, config, stakedShares),
    sharesToAssets(client, config, cooldownShares),
    // An uncapped stake token reports maxDeposit as uint256 max, which the TokenizationSpoke cannot convert.
    maxDepositShares === maxUint256 ? Promise.resolve(maxUint256) : sharesToAssets(client, config, maxDepositShares),
    sharesToAssets(client, config, maxWithdrawShares),
    sharesToAssets(client, config, idleShares),
    Promise.all(
      rewardTokens.map(async (token, index) => ({
        token,
        amount: rewardAmounts[index] ?? 0n,
        symbol: await client.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }),
        decimals: await client.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }),
      })),
    ),
  ])
  return {
    balance,
    shares: stakeShares,
    maxDeposit,
    maxWithdraw,
    staked,
    cooldownAssets,
    /** Supply shares left in the wallet by an unstake whose redemption did not complete. */
    idle,
    cooldown,
    chainTime,
    rewards,
  }
}

export type { UmbrellaAction } from "./fees"

class UmbrellaWalletUnavailable extends Error {
  constructor() {
    super("Connect the signed-in wallet on this market's network.")
    this.name = "UmbrellaWalletUnavailable"
  }
}

/** Sends the approved wallet's transactions and waits for the chain before refreshing balances. `amount` is in hub
 * asset units: a stake supplies it to Aave V4 and stakes the shares; an unstake withdraws the shares and redeems them.
 * The supply actions stake or redeem every TokenizationSpoke share in the wallet and ignore `amount`.
 *
 * A wallet with atomic batches (EIP-5792) sends each value-moving action as one batch with its front-end fee leg to the
 * RiskModule's `feeRecipient`, read on chain, through the same builder as Borrow (`buildActionBatch`): the fee is
 * dropped when the simulation shows only its transfer would fail. Any other wallet sends the steps one by one, waiting
 * for each, without the fee, and the action is counted (`fee_free_action`). `priceUsd8` is the hub asset's price, for
 * the fee's USD cap. */
export async function sendUmbrellaAction(
  config: UmbrellaDeployment,
  account: Address,
  action: UmbrellaAction,
  amount: bigint,
  onHash: (hash: Hex, step: string) => void,
  priceUsd8 = 0n,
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
  /** Approves exactly `value`, clearing a smaller leftover first for tokens such as USDT that refuse a change. */
  const approve = async (token: Address, spender: Address, value: bigint, step: string) => {
    const allowance = await client.readContract({
      address: token,
      abi: erc20Abi,
      functionName: "allowance",
      args: [account, spender],
    })
    if (allowance >= value) return
    if (allowance !== 0n) {
      await send(token, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, 0n] }), step)
    }
    await send(token, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, value] }), step)
  }
  const shareBalance = () =>
    client.readContract({
      address: config.tokenizationSpoke,
      abi: sharesAbi,
      functionName: "balanceOf",
      args: [account],
    })

  const feeAction = UMBRELLA_FEE_ACTIONS[action]
  if (feeAction && action !== "cooldown") {
    const atomic = typeof wallet.supportsAtomicBatch === "function" && (await wallet.supportsAtomicBatch())
    if (atomic) {
      const plan = await umbrellaBatchPlan(client, config, account, action, amount)
      const decimals = await client.readContract({ address: config.asset, abi: erc20Abi, functionName: "decimals" })
      const fee = frontendFeeAmount(feeAction, plan.feeBasis, decimals, frontendFeeRules(), priceUsd8)
      const feeChain: BatchChain = viemBatchChain(client as unknown as PublicClient, config.riskModule)
      const batch = await buildActionBatch({
        action: feeAction,
        account,
        calls: plan.calls,
        quote: { feeAmount: fee },
        feeToken: config.asset,
        chain: feeChain,
      })
      const sent = await sendActionBatch(feeAction, batch, wallet, undefined, (hash) => onHash(hash, plan.step))
      if (sent.kind === "batch") {
        const receipt = await wallet.waitForCalls(sent.id)
        if (receipt.hash) onHash(receipt.hash, plan.step)
        if (receipt.status !== "success") throw new Error("The transaction reverted.")
        return receipt.hash ?? undefined
      }
      let last: Hex | undefined
      for (const hash of sent.hashes) {
        last = hash
        if ((await client.waitForTransactionReceipt({ hash })).status !== "success")
          throw new Error("The transaction reverted.")
      }
      return last
    }
    trackEvent("fee_free_action", { action: feeAction, reason: "no_atomic_batch" })
  }

  switch (action) {
    case "stake": {
      await approve(config.asset, config.tokenizationSpoke, amount, "Approval")
      const before = await shareBalance()
      await send(
        config.tokenizationSpoke,
        encodeFunctionData({ abi: sharesAbi, functionName: "deposit", args: [amount, account] }),
        "Supply",
      )
      const shares = (await shareBalance()) - before
      await approve(config.tokenizationSpoke, config.stakeToken, shares, "Approval")
      return send(
        config.stakeToken,
        encodeFunctionData({ abi: stakeAbi, functionName: "deposit", args: [shares, account] }),
        "Stake",
      )
    }
    case "cooldown":
      return send(config.stakeToken, encodeFunctionData({ abi: stakeAbi, functionName: "cooldown" }), "Cooldown")
    case "unstake": {
      const [requested, available] = await Promise.all([
        client.readContract({
          address: config.tokenizationSpoke,
          abi: sharesAbi,
          functionName: "convertToShares",
          args: [amount],
        }),
        client.readContract({
          address: config.stakeToken,
          abi: stakeAbi,
          functionName: "maxWithdraw",
          args: [account],
        }),
      ])
      const shares = requested < available ? requested : available
      const before = await shareBalance()
      await send(
        config.stakeToken,
        encodeFunctionData({ abi: stakeAbi, functionName: "withdraw", args: [shares, account, account] }),
        "Unstake",
      )
      const withdrawn = (await shareBalance()) - before
      return send(
        config.tokenizationSpoke,
        encodeFunctionData({ abi: sharesAbi, functionName: "redeem", args: [withdrawn, account, account] }),
        "Withdraw supply",
      )
    }
    case "stakeSupply": {
      const shares = await shareBalance()
      await approve(config.tokenizationSpoke, config.stakeToken, shares, "Approval")
      return send(
        config.stakeToken,
        encodeFunctionData({ abi: stakeAbi, functionName: "deposit", args: [shares, account] }),
        "Stake",
      )
    }
    case "withdrawSupply":
      return send(
        config.tokenizationSpoke,
        encodeFunctionData({ abi: sharesAbi, functionName: "redeem", args: [await shareBalance(), account, account] }),
        "Withdraw supply",
      )
    case "claim":
      return send(
        config.rewardsController,
        encodeFunctionData({ abi: rewardsAbi, functionName: "claimAllRewards", args: [config.stakeToken, account] }),
        "Rewards claim",
      )
  }
}

/**
 * The calls of one value-moving Umbrella action as one batch, approvals included, and the hub-asset amount its fee is
 * charged on. Amounts the sequential path measures between steps are previewed here: the shares a supply mints
 * (`previewDeposit`) and the assets a redemption returns (`previewRedeem`). An unstake redeems exactly the shares its
 * withdraw returns, so unrelated supply shares in the wallet stay.
 */
export async function umbrellaBatchPlan(
  client: Pick<Client, "readContract">,
  config: UmbrellaDeployment,
  account: Address,
  action: Exclude<UmbrellaAction, "cooldown">,
  amount: bigint,
): Promise<{ calls: Call[]; feeBasis: bigint; step: string }> {
  const approvals = async (token: Address, spender: Address, value: bigint): Promise<Call[]> => {
    const allowance = await client.readContract({
      address: token,
      abi: erc20Abi,
      functionName: "allowance",
      args: [account, spender],
    })
    if (allowance >= value) return []
    const approve = (v: bigint): Call => ({
      to: token,
      data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, v] }),
    })
    // Tokens such as USDT refuse to change a non-zero allowance.
    return allowance !== 0n ? [approve(0n), approve(value)] : [approve(value)]
  }
  const stakeDeposit = (shares: bigint): Call => ({
    to: config.stakeToken,
    data: encodeFunctionData({ abi: stakeAbi, functionName: "deposit", args: [shares, account] }),
  })
  const redeem = (shares: bigint): Call => ({
    to: config.tokenizationSpoke,
    data: encodeFunctionData({ abi: sharesAbi, functionName: "redeem", args: [shares, account, account] }),
  })
  const preview = (fn: "previewDeposit" | "previewRedeem", value: bigint) =>
    client.readContract({ address: config.tokenizationSpoke, abi: sharesAbi, functionName: fn, args: [value] })
  const shareBalance = () =>
    client.readContract({
      address: config.tokenizationSpoke,
      abi: sharesAbi,
      functionName: "balanceOf",
      args: [account],
    })

  switch (action) {
    case "stake": {
      const shares = await preview("previewDeposit", amount)
      return {
        calls: [
          ...(await approvals(config.asset, config.tokenizationSpoke, amount)),
          {
            to: config.tokenizationSpoke,
            data: encodeFunctionData({ abi: sharesAbi, functionName: "deposit", args: [amount, account] }),
          },
          ...(await approvals(config.tokenizationSpoke, config.stakeToken, shares)),
          stakeDeposit(shares),
        ],
        feeBasis: amount,
        step: "Stake",
      }
    }
    case "unstake": {
      const [requested, available] = await Promise.all([
        client.readContract({
          address: config.tokenizationSpoke,
          abi: sharesAbi,
          functionName: "convertToShares",
          args: [amount],
        }),
        client.readContract({
          address: config.stakeToken,
          abi: stakeAbi,
          functionName: "maxWithdraw",
          args: [account],
        }),
      ])
      const shares = requested < available ? requested : available
      return {
        calls: [
          {
            to: config.stakeToken,
            data: encodeFunctionData({ abi: stakeAbi, functionName: "withdraw", args: [shares, account, account] }),
          },
          redeem(shares),
        ],
        feeBasis: await preview("previewRedeem", shares),
        step: "Unstake",
      }
    }
    case "stakeSupply": {
      const shares = await shareBalance()
      return {
        calls: [...(await approvals(config.tokenizationSpoke, config.stakeToken, shares)), stakeDeposit(shares)],
        feeBasis: await preview("previewRedeem", shares),
        step: "Stake",
      }
    }
    case "withdrawSupply": {
      const shares = await shareBalance()
      return { calls: [redeem(shares)], feeBasis: await preview("previewRedeem", shares), step: "Withdraw supply" }
    }
    case "claim": {
      const [tokens, amounts] = await client.readContract({
        address: config.rewardsController,
        abi: rewardsAbi,
        functionName: "calculateCurrentUserRewards",
        args: [config.stakeToken, account],
      })
      const inAsset = tokens.reduce(
        (sum, token, i) => (isAddressEqual(token, config.asset) ? sum + (amounts[i] ?? 0n) : sum),
        0n,
      )
      return {
        calls: [
          {
            to: config.rewardsController,
            data: encodeFunctionData({
              abi: rewardsAbi,
              functionName: "claimAllRewards",
              args: [config.stakeToken, account],
            }),
          },
        ],
        feeBasis: inAsset,
        step: "Rewards claim",
      }
    }
  }
}

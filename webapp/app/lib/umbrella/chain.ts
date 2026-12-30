import { actionDeadlineSeconds } from "@/app/lib/settings/app-settings"
import { avanaActionRouterAbi } from "@avana/protocol/abis"
import {
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  maxUint256,
  parseAbi,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from "viem"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { frontendFeeAmount, frontendFeeRules } from "@/app/lib/fees/front-end-fee"
import { sendCallMode, walletCallMode, type CallMode } from "@/app/lib/routers/atomic-batch"
import type { SendFollow } from "@/app/lib/routers/held-send"
import { umbrellaClaimPermit } from "@/app/lib/routers/permits"
import {
  buildPull,
  hasTokenPermit,
  planPullSteps,
  queuedApprove,
  signTokenPermit,
  type RouterChain,
  type RouterWallet,
  type TokenPermit,
} from "@/app/lib/routers/pull"
import { routerAddresses, routersMissing } from "@/app/lib/routers/router-addresses"
import { CallsCapturedError, sendRouterCall } from "@/app/lib/routers/send"
import { executedTokenAmount } from "@/app/lib/routers/token-transfers"
import { reportWalletStep, TRANSACTION_STEP, walletWindows, type WalletStep } from "@/app/lib/routers/wallet-steps"
import type { UmbrellaDeployment } from "./deployment"
import type { UmbrellaAction } from "./fees"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"

/** Aave's UmbrellaStakeToken: an ERC-4626 vault over TokenizationSpoke shares, with a cooldown. */
const stakeAbi = parseAbi([
  "function asset() view returns (address)",
  "function totalAssets() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function convertToAssets(uint256) view returns (uint256)",
  "function maxDeposit(address) view returns (uint256)",
  "function maxWithdraw(address) view returns (uint256)",
  "function maxRedeem(address) view returns (uint256)",
  "function previewWithdraw(uint256 assets) view returns (uint256)",
  "function previewRedeem(uint256 shares) view returns (uint256)",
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
    rewardApr: annualReward !== null && staked > 0n ? aprToApyPct(Number((annualReward * 10_000n) / staked) / 100) : null,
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


/**
 * Sends one Umbrella action as one transaction and waits for the chain before refreshing balances. `amount` is in hub
 * asset units. Every value-moving action is one call to the `AvanaActionRouter` with its front-end fee inside
 * (contracts/design/routers.md), in the hub asset unless a reward pays in another token:
 *
 * - stake: the hub asset supplied to the TokenizationSpoke and staked, the amount and the fee pulled with one signature
 *   (Permit2 or EIP-2612; none with an allowance), or for a wallet with a call queue an exact approval sent with the call;
 * - stakeSupply: every TokenizationSpoke share in the wallet staked (`fromShares`), the fee in the hub asset;
 * - unstake: the stake token redeemed into the hub asset, with the stake token's EIP-2612 permit for the router, the fee
 *   from the proceeds;
 * - claim: every reward, with the RewardsController's claim permit for the router, the fee from each reward in that
 *   reward's token.
 *
 * The cooldown moves no tokens and pays no fee: it stays one direct call to the stake token. So does withdrawSupply,
 * which redeems TokenizationSpoke shares an earlier unstake left in the wallet: the router has no call for it, and a
 * router unstake leaves no shares behind. `priceUsd8` is the hub asset's price, for the fee's USD cap.
 */
export async function sendUmbrellaAction(
  config: UmbrellaDeployment,
  account: Address,
  action: UmbrellaAction,
  amount: bigint,
  onHash: (hash: Hex, step: string) => void,
  priceUsd8 = 0n,
  follow: SendFollow = {},
): Promise<{ hash: Hex; executedAmount?: bigint }> {
  const client = readClient(config.chainId)
  const { connectedBorrowWallet, viemRouterChain } = await import("@/app/lib/borrow-system/chain-execution-viem")
  // Its sends are tied to the page that follows them.
  const wallet = await connectedBorrowWallet(config.chainId, { calls: "action", follower: follow.follower })
  if (!wallet || !isAddressEqual(wallet.account, account)) throw new UmbrellaWalletUnavailable()
  return umbrellaActionWith({ client, chain: viemRouterChain(client as unknown as PublicClient), wallet }, config, account, action, amount, onHash, priceUsd8)
}

/**
 * The gas of the calls `sendUmbrellaAction` would send, read from the chain without sending anything (live-gas.ts);
 * null when it cannot be read.
 */
export async function estimateUmbrellaActionGas(
  config: UmbrellaDeployment,
  account: Address,
  action: UmbrellaAction,
  amount: bigint,
  priceUsd8 = 0n,
): Promise<number | null> {
  const client = readClient(config.chainId)
  const [{ viemRouterChain }, { liveActionGasUnits }] = await Promise.all([
    import("@/app/lib/borrow-system/chain-execution-viem"),
    import("@/app/lib/routers/live-gas"),
  ])
  const chain = viemRouterChain(client as unknown as PublicClient)
  return liveActionGasUnits({
    account,
    run: async (wallet) =>
      umbrellaActionWith({ client, chain, wallet: await wallet(config.chainId) }, config, account, action, amount, () => undefined, priceUsd8),
    chain: () => chain,
    callMode: (chainId) => sendCallMode(chainId, "action"),
  })
}

/** `sendUmbrellaAction` with its wallet and reads given: the one path that both sends and reads the gas. */
async function umbrellaActionWith(
  { client, chain, wallet }: { client: ReturnType<typeof readClient>; chain: RouterChain; wallet: RouterWallet },
  config: UmbrellaDeployment,
  account: Address,
  action: UmbrellaAction,
  amount: bigint,
  onHash: (hash: Hex, step: string) => void,
  priceUsd8: bigint,
): Promise<{ hash: Hex; executedAmount?: bigint }> {
  /** One direct transaction (the cooldown, a leftover supply redemption); `action` reports it as the action's own step. */
  const send = async (to: Address, data: Hex, step: string, action = false) => {
    // A wallet that sends nothing reads the gas of this call instead (live-gas.ts).
    if (wallet.capture) {
      wallet.capture([{ to, data }])
      throw new CallsCapturedError()
    }
    if (action) reportWalletStep({ kind: "transaction", phase: "waiting" })
    const hash = await wallet.sendTransaction({ to, data })
    if (action) reportWalletStep({ kind: "transaction", phase: "done" })
    onHash(hash, step)
    const receipt = await chain.waitForReceipt(hash)
    // Sped up in the wallet: the new hash is the one Activity follows.
    if (receipt.hash) onHash(receipt.hash, step)
    if (receipt.status !== "success") throw new Error("The transaction reverted.")
    return { hash: receipt.hash ?? hash }
  }
  const shareBalance = () =>
    client.readContract({ address: config.tokenizationSpoke, abi: sharesAbi, functionName: "balanceOf", args: [account] })

  if (action === "cooldown") {
    return send(config.stakeToken, encodeFunctionData({ abi: stakeAbi, functionName: "cooldown" }), "Cooldown", true)
  }
  if (action === "withdrawSupply") {
    return send(
      config.tokenizationSpoke,
      encodeFunctionData({ abi: sharesAbi, functionName: "redeem", args: [await shareBalance(), account, account] }),
      "Withdraw supply",
      true,
    )
  }

  const routers = routerAddresses(config.chainId)
  if (!routers) throw new Error(routersMissing())
  const router = routers.actionRouter
  const rules = frontendFeeRules()
  const deadline = (await chain.latestBlockTimestamp()) + actionDeadlineSeconds()
  const decimals = await client.readContract({ address: config.asset, abi: erc20Abi, functionName: "decimals" })
  const feeOn = (feeAction: "stake" | "unstake", basis: bigint) => frontendFeeAmount(feeAction, basis, decimals, rules, priceUsd8)
  const onApproval = (hash: Hex) => onHash(hash, "Approval")
  const plan = await umbrellaRouterPlan(client, config, account, action, amount)

  let data: Hex
  switch (plan.kind) {
    case "stake": {
      const fee = feeOn("stake", plan.feeBasis)
      const pull = await buildPull({
        chain,
        wallet,
        spender: router,
        permit2: routers.permit2,
        legs: [
          { token: plan.fromShares ? config.tokenizationSpoke : config.asset, amount: plan.amount },
          { token: config.asset, amount: fee },
        ],
        deadline,
        onApproval,
      })
      data = encodeFunctionData({
        abi: avanaActionRouterAbi,
        functionName: "stake",
        args: [config.stakeToken, plan.fromShares, plan.amount, fee, pull],
      })
      break
    }
    case "unstake": {
      const fee = feeOn("unstake", plan.feeBasis)
      const allowance = await client.readContract({
        address: config.stakeToken,
        abi: erc20Abi,
        functionName: "allowance",
        args: [account, router],
      })
      let permit: TokenPermit = NO_TOKEN_PERMIT
      // A wallet with a call queue approves the router for exactly these shares, with the call: no permit signature.
      if (allowance < plan.stakeShares && wallet.batch) wallet.batch.queued.push(queuedApprove(config.stakeToken, router, plan.stakeShares))
      else if (allowance < plan.stakeShares) {
        reportWalletStep({ kind: "permit", token: config.stakeToken, phase: "waiting" })
        const signed = await signTokenPermit(chain, wallet, config.stakeToken, router, plan.stakeShares, deadline)
        if (signed) {
          permit = signed
          reportWalletStep({ kind: "permit", token: config.stakeToken, phase: "done" })
        } else {
          reportWalletStep({ kind: "approve", token: config.stakeToken, phase: "waiting" })
          await send(config.stakeToken, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [router, plan.stakeShares] }), "Approval")
          reportWalletStep({ kind: "approve", token: config.stakeToken, phase: "done" })
        }
      }
      data = encodeFunctionData({
        abi: avanaActionRouterAbi,
        functionName: "unstake",
        args: [config.stakeToken, plan.stakeShares, false, fee, permit],
      })
      break
    }
    case "claim": {
      const fees = await Promise.all(
        plan.rewards.map(async (reward) => {
          const isAsset = isAddressEqual(reward.token, config.asset)
          const rewardDecimals = isAsset
            ? decimals
            : await client.readContract({ address: reward.token, abi: erc20Abi, functionName: "decimals" })
          return frontendFeeAmount("claimRewards", reward.amount, rewardDecimals, rules, isAsset ? priceUsd8 : 0n)
        }),
      )
      const sig = await umbrellaClaimPermit({
        chain,
        wallet,
        rewardsController: config.rewardsController,
        stakeToken: config.stakeToken,
        router,
        deadline,
      })
      data = encodeFunctionData({
        abi: avanaActionRouterAbi,
        functionName: "claimRewards",
        args: [config.stakeToken, deadline, sig, fees],
      })
      break
    }
  }
  const sent = await sendRouterCall({ chain, wallet, call: { to: router, data }, onSubmitted: (hash) => onHash(hash, plan.step) })
  if (sent.status !== "success") throw new Error("The transaction reverted.")
  // What the chain moved in the hub asset: a stake's pull less its fee, an unstake's payout plus the fee kept from it.
  // A stake from supply shares moves shares, not the asset, and keeps the reviewed amount.
  const moved =
    plan.kind === "unstake"
      ? { direction: "in" as const, fee: feeOn("unstake", plan.feeBasis) }
      : plan.kind === "stake" && !plan.fromShares
        ? { direction: "out" as const, fee: feeOn("stake", plan.feeBasis) }
        : null
  const executedAmount = moved
    ? executedTokenAmount({ logs: sent.logs, wallet: wallet.account, token: config.asset, ...moved })
    : null
  return { hash: sent.hash, ...(executedAmount !== null ? { executedAmount } : {}) }
}

/**
 * The wallet prompts `sendUmbrellaAction` asks for with a stake or an unstake, in order, from the same reads and
 * without sending anything: a stake's pull (`planPullSteps`), or an unstake's stake-token permit (an approval of the
 * router when the token has no EIP-2612), then the router transaction. Null for other actions or unreadable chains.
 */
export async function planUmbrellaWalletSteps(
  config: UmbrellaDeployment,
  account: Address,
  action: UmbrellaAction,
  amount: bigint,
  symbol: string,
  priceUsd8 = 0n,
  /** The wallet's call mode; the connected wallet's when not given. */
  mode?: CallMode | null,
): Promise<WalletStep[] | null> {
  if (action !== "stake" && action !== "stakeSupply" && action !== "unstake") return null
  try {
    const calls = mode !== undefined ? mode : await walletCallMode(config.chainId)
    const client = readClient(config.chainId)
    const routers = routerAddresses(config.chainId)
    if (!routers) return null
    const { viemRouterChain } = await import("@/app/lib/borrow-system/chain-execution-viem")
    const chain = viemRouterChain(client as unknown as PublicClient)
    const router = routers.actionRouter
    const plan = await umbrellaRouterPlan(client, config, account, action, amount)
    if (plan.kind === "stake") {
      const decimals = await client.readContract({ address: config.asset, abi: erc20Abi, functionName: "decimals" })
      const fee = frontendFeeAmount("stake", plan.feeBasis, decimals, frontendFeeRules(), priceUsd8)
      const pull = await planPullSteps({
        chain,
        owner: account,
        chainId: config.chainId,
        spender: router,
        permit2: routers.permit2,
        legs: [
          { token: plan.fromShares ? config.tokenizationSpoke : config.asset, amount: plan.amount },
          { token: config.asset, amount: fee },
        ],
        symbolOf: (token) => (isAddressEqual(token, config.asset) ? symbol : undefined),
        calls,
      })
      return walletWindows([...pull, TRANSACTION_STEP], calls)
    }
    if (plan.kind !== "unstake") return null
    const allowance = await client.readContract({ address: config.stakeToken, abi: erc20Abi, functionName: "allowance", args: [account, router] })
    if (allowance >= plan.stakeShares) return [TRANSACTION_STEP]
    const permit = !calls && (await hasTokenPermit(chain, config.stakeToken, account, config.chainId))
    return walletWindows([{ kind: permit ? "permit" : "approve", token: config.stakeToken }, TRANSACTION_STEP], calls)
  } catch {
    return null
  }
}

const NO_TOKEN_PERMIT: TokenPermit = { token: zeroAddress, value: 0n, deadline: 0n, v: 0, r: zeroHash, s: zeroHash }

type UmbrellaRouterPlan =
  | { kind: "stake"; fromShares: boolean; amount: bigint; feeBasis: bigint; step: string }
  | { kind: "unstake"; stakeShares: bigint; feeBasis: bigint; step: string }
  | { kind: "claim"; rewards: { token: Address; amount: bigint }[]; step: string }

/**
 * The action router call of one value-moving Umbrella action and the hub-asset amount its fee is charged on: a stake on
 * the amount staked (or the hub asset the staked shares redeem for), an unstake on the hub asset its stake shares
 * redeem for (`previewRedeem` of both vaults), a claim on each reward as read now. An unstake redeems the stake shares
 * worth the requested amount, capped at what the wallet may withdraw now.
 */
export async function umbrellaRouterPlan(
  client: Pick<Client, "readContract">,
  config: UmbrellaDeployment,
  account: Address,
  action: Exclude<UmbrellaAction, "cooldown" | "withdrawSupply">,
  amount: bigint,
): Promise<UmbrellaRouterPlan> {
  const previewRedeem = (value: bigint) =>
    client.readContract({ address: config.tokenizationSpoke, abi: sharesAbi, functionName: "previewRedeem", args: [value] })
  switch (action) {
    case "stake":
      return { kind: "stake", fromShares: false, amount, feeBasis: amount, step: "Stake" }
    case "stakeSupply": {
      const shares = await client.readContract({
        address: config.tokenizationSpoke,
        abi: sharesAbi,
        functionName: "balanceOf",
        args: [account],
      })
      return { kind: "stake", fromShares: true, amount: shares, feeBasis: await previewRedeem(shares), step: "Stake" }
    }
    case "unstake": {
      const [requested, available, redeemable] = await Promise.all([
        client.readContract({ address: config.tokenizationSpoke, abi: sharesAbi, functionName: "convertToShares", args: [amount] }),
        client.readContract({ address: config.stakeToken, abi: stakeAbi, functionName: "maxWithdraw", args: [account] }),
        client.readContract({ address: config.stakeToken, abi: stakeAbi, functionName: "maxRedeem", args: [account] }),
      ])
      const spokeShares = requested < available ? requested : available
      const wanted = await client.readContract({
        address: config.stakeToken,
        abi: stakeAbi,
        functionName: "previewWithdraw",
        args: [spokeShares],
      })
      const stakeShares = wanted < redeemable ? wanted : redeemable
      const out = await client.readContract({ address: config.stakeToken, abi: stakeAbi, functionName: "previewRedeem", args: [stakeShares] })
      return { kind: "unstake", stakeShares, feeBasis: await previewRedeem(out), step: "Unstake" }
    }
    case "claim": {
      const [tokens, amounts] = await client.readContract({
        address: config.rewardsController,
        abi: rewardsAbi,
        functionName: "calculateCurrentUserRewards",
        args: [config.stakeToken, account],
      })
      return { kind: "claim", rewards: tokens.map((token, i) => ({ token, amount: amounts[i] ?? 0n })), step: "Rewards claim" }
    }
  }
}

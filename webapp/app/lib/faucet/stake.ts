import "server-only"
import { decodeFunctionResult, encodeFunctionData, getAddress, maxUint256, parseAbi, parseUnits, type Address, type Hex } from "viem"
import type { UmbrellaDeployment } from "@/app/lib/umbrella/deployment"
import { tokenDecimals, type Rpc } from "./chain"
import type { ExternalEntry } from "./manifest"
import type { LinePlan, LpTx } from "./lp-mint"

/**
 * The Umbrella stake a grant gives (S7-51), without a signature of the wallet's: Aave's stake token is an ERC-4626 vault
 * whose `deposit(assets, receiver)` credits another address, as AvanaActionRouter.stake does for its caller. The faucet
 * wallet puts GHO or USDC in the hub's TokenizationSpoke and deposits the shares with the wallet as receiver. Starting a
 * cooldown is the wallet's own call (it burns no one else's), so a granted stake is never in cooldown.
 */

/** Whole tokens staked: enough to show on the Umbrella page, small beside the wallet's LPs. */
export const STAKE_AMOUNT = "250"

const VAULT = parseAbi([
  "function deposit(uint256 assets, address receiver) returns (uint256)",
  "function previewDeposit(uint256 assets) view returns (uint256)",
  "function maxDeposit(address receiver) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
])

export interface StakeOption {
  readonly symbol: string
  readonly deployment: UmbrellaDeployment
}

/** The assets the chain's Umbrella takes, one deployment each (stakes of one asset share its stake token). */
export function stakesOn(deployments: readonly UmbrellaDeployment[], chainId: number, external: readonly ExternalEntry[]): StakeOption[] {
  const found = new Map<string, StakeOption>()
  for (const deployment of deployments) {
    if (deployment.chainId !== chainId) continue
    const symbol = external.find((e) => e.group === "token" && e.address.toLowerCase() === deployment.asset.toLowerCase())?.name
    if (symbol && !found.has(symbol)) found.set(symbol, { symbol, deployment })
  }
  return [...found.values()].sort((a, b) => a.symbol.localeCompare(b.symbol))
}

/** The stake's transactions: the asset into the TokenizationSpoke, then its shares staked for the wallet. */
export async function stakePlan(rpc: Rpc, stake: StakeOption | undefined, signer: Address, wallet: Address): Promise<LinePlan> {
  if (!stake) throw new Error("this stake is not listed")
  const { asset, tokenizationSpoke, stakeToken } = stake.deployment
  const read = async (to: Address, functionName: "previewDeposit" | "maxDeposit" | "allowance", args: readonly unknown[]): Promise<bigint> => {
    const data = encodeFunctionData({ abi: VAULT, functionName, args } as unknown as Parameters<typeof encodeFunctionData>[0])
    const out = (await rpc.request({ method: "eth_call", params: [{ to, data }, "latest"] })) as Hex
    return decodeFunctionResult({ abi: VAULT, functionName, data: out }) as bigint
  }
  const decimals = await tokenDecimals(rpc, asset)
  const amount = parseUnits(STAKE_AMOUNT, decimals)
  // The shares the deposit makes, less 1 % for the interest that accrues before it is mined.
  const [shares, room] = await Promise.all([read(tokenizationSpoke, "previewDeposit", [amount]), read(stakeToken, "maxDeposit", [wallet])])
  const staked = (shares * 99n) / 100n
  if (staked === 0n || room < staked) throw new Error("the stake is not listed for deposits now")
  const approve = async (token: Address, spender: Address, needed: bigint): Promise<LpTx[]> =>
    (await read(token, "allowance", [signer, spender])) >= needed * 1_000n
      ? []
      : [{ to: token, data: encodeFunctionData({ abi: VAULT, functionName: "approve", args: [spender, maxUint256] }), key: `approve:${token}:${spender}` }]
  const deposit = (vault: Address, assets: bigint, receiver: Address): LpTx => ({
    to: vault,
    data: encodeFunctionData({ abi: VAULT, functionName: "deposit", args: [assets, receiver] }),
  })
  const [assetApproval, sharesApproval] = await Promise.all([approve(asset, tokenizationSpoke, amount), approve(tokenizationSpoke, stakeToken, staked)])
  return {
    needs: [{ address: getAddress(asset), symbol: stake.symbol, decimals, amount }],
    rounds: [[...assetApproval, ...sharesApproval], [deposit(tokenizationSpoke, amount, signer)], [deposit(stakeToken, staked, wallet)]],
    detail: `${STAKE_AMOUNT} ${stake.symbol} (${amount} units) staked in Umbrella for the wallet`,
  }
}

import { encodeFunctionData, type Address, type Hex } from "viem"
import type { RouterAddresses } from "./router-addresses"
import type { RouterChain, RouterWallet } from "./pull"

/**
 * The allowances a wallet gave the Avana routers themselves (Settings → One approval per token). With that setting
 * off, actions pull through Permit2 signatures instead, so an old router allowance is no longer needed and can be
 * revoked here: one `approve(router, 0)` transaction per token and router.
 */

const ERC20_ABI = [
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] },
] as const

export type RouterKind = "borrow" | "action"

export type RouterAllowance = {
  chainId: number
  token: Address
  symbol: string
  router: RouterKind
  spender: Address
  allowance: bigint
}

type Read = RouterChain["readContract"]

/** A token whose read fails (not an ERC-20, a paused proxy) counts as no allowance. */
async function readOr<T>(read: Read, args: Parameters<Read>[0], fallback: T): Promise<T> {
  try {
    return (await read(args)) as T
  } catch {
    return fallback
  }
}

/** The non-zero allowances `owner` gave the chain's two routers over `tokens` (each read once per router). */
export async function readRouterAllowances(args: {
  read: Read
  owner: Address
  routers: Pick<RouterAddresses, "chainId" | "borrowRouter" | "actionRouter">
  tokens: readonly Address[]
}): Promise<RouterAllowance[]> {
  const { read, owner, routers } = args
  const seen = new Set<string>()
  const tokens = args.tokens.filter((token) => !seen.has(token.toLowerCase()) && seen.add(token.toLowerCase()))
  const spenders: { router: RouterKind; spender: Address }[] = [
    { router: "borrow", spender: routers.borrowRouter },
    { router: "action", spender: routers.actionRouter },
  ]
  const found = (
    await Promise.all(
      tokens.flatMap((token) =>
        spenders.map(async ({ router, spender }) => {
          const allowance = await readOr<bigint>(read, { address: token, abi: ERC20_ABI, functionName: "allowance", args: [owner, spender] }, 0n)
          return allowance > 0n ? { token, router, spender, allowance } : null
        }),
      ),
    )
  ).filter((row) => row !== null)
  const symbols = new Map<string, string>()
  for (const token of new Set(found.map((row) => row.token))) {
    symbols.set(token.toLowerCase(), await readOr<string>(read, { address: token, abi: ERC20_ABI, functionName: "symbol", args: [] }, `${token.slice(0, 6)}…`))
  }
  return found.map((row) => ({ ...row, chainId: routers.chainId, symbol: symbols.get(row.token.toLowerCase()) ?? row.token }))
}

/** Sets the router's allowance of `token` to zero; resolves with the transaction hash once it is mined, throws on a revert. */
export async function revokeRouterAllowance(args: {
  chain: Pick<RouterChain, "waitForReceipt">
  wallet: RouterWallet
  token: Address
  spender: Address
}): Promise<Hex> {
  const hash = await args.wallet.sendTransaction({
    to: args.token,
    data: encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [args.spender, 0n] }),
  })
  if ((await args.chain.waitForReceipt(hash)).status !== "success") throw new Error("The revoke reverted.")
  return hash
}

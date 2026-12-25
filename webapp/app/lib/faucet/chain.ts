import "server-only"
import { decodeFunctionResult, encodeFunctionData, parseAbi, type Address, type Hex } from "viem"

/** The JSON-RPC the faucet needs: viem's client.request satisfies it. */
export interface Rpc {
  request(args: { method: string; params?: readonly unknown[] }): Promise<unknown>
}

export class ChainRefused extends Error {}

/** Ethereum and Base themselves: their tokens are real, and the faucet never sends there, whatever its settings say. */
export const REAL_ASSET_CHAIN_IDS: readonly number[] = [1, 8453]

/**
 * The chain check every grant runs first: the RPC must report the chain id the app runs that chain on, and it must
 * not be a chain of real assets. So the faucet never sends on another chain, whatever its RPC variable points at.
 */
export async function checkChain(rpc: Rpc, expectedChainId: number): Promise<number> {
  const chainId = Number(BigInt((await rpc.request({ method: "eth_chainId" })) as string))
  if (REAL_ASSET_CHAIN_IDS.includes(chainId)) throw new ChainRefused(`chain ${chainId} holds real assets: the faucet never sends there`)
  if (chainId !== expectedChainId) throw new ChainRefused(`the RPC serves chain ${chainId}, not the app's chain ${expectedChainId}`)
  return chainId
}

const erc20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function transferFrom(address from, address to, uint256 amount) returns (bool)",
])
const testToken = parseAbi(["function MINTER() view returns (address)", "function mint(address to, uint256 amount)"])

async function call(rpc: Rpc, to: Address, data: Hex): Promise<Hex> {
  return (await rpc.request({ method: "eth_call", params: [{ to, data }, "latest"] })) as Hex
}

/** The test token's minter (TestToken.MINTER), or null when the token has none. */
export async function tokenMinter(rpc: Rpc, token: Address): Promise<Address | null> {
  try {
    const out = await call(rpc, token, encodeFunctionData({ abi: testToken, functionName: "MINTER" }))
    return decodeFunctionResult({ abi: testToken, functionName: "MINTER", data: out })
  } catch {
    return null
  }
}

/** Calldata of TestToken.mint(to, amount). */
export const mintData = (to: Address, amount: bigint): Hex => encodeFunctionData({ abi: testToken, functionName: "mint", args: [to, amount] })

/** Calldata of ERC20.transferFrom(from, to, amount). */
export const transferFromData = (from: Address, to: Address, amount: bigint): Hex => encodeFunctionData({ abi: erc20, functionName: "transferFrom", args: [from, to, amount] })

export async function tokenBalance(rpc: Rpc, token: Address, holder: Address): Promise<bigint> {
  const out = await call(rpc, token, encodeFunctionData({ abi: erc20, functionName: "balanceOf", args: [holder] }))
  return decodeFunctionResult({ abi: erc20, functionName: "balanceOf", data: out })
}

export async function tokenDecimals(rpc: Rpc, token: Address): Promise<number> {
  const out = await call(rpc, token, encodeFunctionData({ abi: erc20, functionName: "decimals" }))
  return Number(decodeFunctionResult({ abi: erc20, functionName: "decimals", data: out }))
}

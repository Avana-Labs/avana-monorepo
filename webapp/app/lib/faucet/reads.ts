import "server-only"
import { decodeFunctionResult, encodeFunctionData, parseAbi, type Address, type Hex } from "viem"
import type { Rpc } from "./chain"

/**
 * The faucet's reads, made for a crowd: calls asked in the same moment go out as one Multicall3 call, and an answer that
 * every wallet's grant needs (a pool's price, a token's decimals, a feed) is asked once per `ttlMs` for all of them.
 */

export const MULTICALL3: Address = "0xcA11bde05977b3631167028862bE2a173976CA11"
const AGGREGATE = parseAbi([
  "struct Call { address target; bool allowFailure; bytes callData; }",
  "struct Result { bool success; bytes returnData; }",
  "function aggregate3(Call[] calls) payable returns (Result[])",
])
const PER_CALL = 150

type Waiting = { to: Address; data: Hex; resolve: (data: Hex) => void; reject: (error: unknown) => void }

/** The RPC with `eth_call`s on the latest block joined into Multicall3 calls. A call that reverts fails alone. */
export function joinedCalls(rpc: Rpc, waitMs = 5): Rpc {
  let waiting: Waiting[] = []
  const ask = async (list: readonly Waiting[]) => {
    try {
      const calls = list.map(({ to, data }) => ({ target: to, allowFailure: true, callData: data }))
      const data = encodeFunctionData({ abi: AGGREGATE, functionName: "aggregate3", args: [calls] })
      const out = (await rpc.request({ method: "eth_call", params: [{ to: MULTICALL3, data }, "latest"] })) as Hex
      const results = decodeFunctionResult({ abi: AGGREGATE, functionName: "aggregate3", data: out })
      for (const [i, call] of list.entries()) {
        const { success, returnData } = results[i]!
        if (success && returnData !== "0x") call.resolve(returnData)
        else call.reject(new Error("execution reverted"))
      }
    } catch (error) {
      for (const call of list) call.reject(error)
    }
  }
  return {
    request(args) {
      const [call, block, ...more] = (args.params ?? []) as [{ to?: Address; data?: Hex; from?: Address } | undefined, unknown, ...unknown[]]
      if (args.method !== "eth_call" || !call?.to || !call.data || call.from || block !== "latest" || more.length > 0) return rpc.request(args)
      const { to, data } = call
      return new Promise((resolve, reject) => {
        waiting.push({ to, data, resolve, reject })
        if (waiting.length > 1) return
        setTimeout(() => {
          const list = waiting
          waiting = []
          for (let i = 0; i < list.length; i += PER_CALL) void ask(list.slice(i, i + PER_CALL))
        }, waitMs)
      })
    },
  }
}

/** The RPC with each read answered from memory for `ttlMs`; a failed read is asked again. */
export function keptReads(rpc: Rpc, ttlMs: number, now: () => number = Date.now): Rpc {
  const answers = new Map<string, { at: number; answer: Promise<unknown> }>()
  return {
    request(args) {
      const key = JSON.stringify([args.method, args.params ?? []])
      const at = now()
      const known = answers.get(key)
      if (known && at - known.at < ttlMs) return known.answer
      if (answers.size > 5_000) answers.clear()
      const answer = rpc.request(args)
      answers.set(key, { at, answer })
      answer.catch(() => answers.delete(key))
      return answer
    },
  }
}

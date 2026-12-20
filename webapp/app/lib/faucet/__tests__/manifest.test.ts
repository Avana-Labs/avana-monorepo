import { describe, expect, it } from "vitest"
import type { Rpc } from "../chain"
import { LineFailed, resolveLine, type ExternalEntry } from "../manifest"

const rpc = { request: async () => { throw new Error("no RPC read expected") } } as unknown as Rpc
const external: ExternalEntry[] = [
  { group: "token", name: "USDC", address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", standIn: false },
  { group: "token", name: "tUSDC", address: "0x00000000000000000000000000000000000000a1", standIn: true },
]

describe("resolveLine and real tokens", () => {
  it("grants a real token from stock on a local copy of mainnet", async () => {
    await expect(resolveLine(rpc, 31337, external, { symbol: "USDC", amount: "10" })).resolves.toMatchObject({ symbol: "USDC", amount: "10" })
  })

  it("still refuses a real token on Ethereum and Base mainnet", async () => {
    for (const chainId of [1, 8453]) {
      const failure = await resolveLine(rpc, chainId, external, { symbol: "USDC", amount: "10" }).catch((e: unknown) => e)
      expect(failure).toBeInstanceOf(LineFailed)
      expect((failure as Error).message).toMatch(/real token/)
    }
  })

  it("grants a stand-in token on any chain", async () => {
    for (const chainId of [31337, 11155111]) {
      await expect(resolveLine(rpc, chainId, external, { symbol: "tUSDC", amount: "1" })).resolves.toMatchObject({ symbol: "tUSDC" })
    }
  })
})

import { describe, expect, it } from "vitest"
import { mainnet } from "viem/chains"
import { defineChain } from "viem"
import { MULTICALL3_ADDRESS, withMulticall } from "@/app/lib/chain/public-client"
import { browserRpcProblems, assertBrowserRpc } from "@/app/lib/web3/browser-rpc-guard.mjs"

describe("batched chain reads", () => {
  it("adds Multicall3 to a chain built from env and keeps a known chain's own", () => {
    const local = defineChain({ id: 31337, name: "Ethereum", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } } })
    expect(withMulticall(local).contracts?.multicall3?.address).toBe(MULTICALL3_ADDRESS)
    expect(withMulticall(mainnet)).toBe(mainnet)
  })
})

describe("browser RPC key guard", () => {
  const key = "server-key-1234567890"

  it("refuses a browser URL that carries the services' provider key or repeats a service URL", () => {
    expect(browserRpcProblems({ ALCHEMY_API_KEY: key, NEXT_PUBLIC_RPC_ETHEREUM: `https://eth-sepolia.example/v2/${key}` })).toEqual(["NEXT_PUBLIC_RPC_ETHEREUM contains ALCHEMY_API_KEY"])
    expect(browserRpcProblems({ RPC_BASE_SEPOLIA: "https://base.example/abc", NEXT_PUBLIC_RPC_BASE: "https://base.example/abc" })).toEqual(["NEXT_PUBLIC_RPC_BASE is the same URL as RPC_BASE_SEPOLIA"])
    expect(() => assertBrowserRpc({ QUICKNODE_TOKEN: key, NEXT_PUBLIC_RPC_BASE: `https://x.example/${key}` })).toThrow(/NEXT_PUBLIC_RPC_BASE contains QUICKNODE_TOKEN/)
  })

  it("accepts a separate browser key, a local node and an unset URL, and never prints a value", () => {
    expect(browserRpcProblems({ ALCHEMY_API_KEY: key, NEXT_PUBLIC_RPC_ETHEREUM: "https://eth-sepolia.example/v2/browser-only-key" })).toEqual([])
    expect(browserRpcProblems({ RPC_MAINNET: "http://127.0.0.1:8545", NEXT_PUBLIC_RPC_ETHEREUM: "http://127.0.0.1:8545" })).toEqual([])
    expect(browserRpcProblems({})).toEqual([])
    expect(() => assertBrowserRpc({ ALCHEMY_API_KEY: key, NEXT_PUBLIC_RPC_ETHEREUM: `https://e.example/${key}` })).toThrow(expect.not.objectContaining({ message: expect.stringContaining(key) }))
  })
})

import { generatePrivateKey, privateKeyToAccount } from "viem/accounts"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createPublicClient, custom, parseTransaction, type Hex } from "viem"
import { faucetFees, faucetFromEnv, minterOn, rpcUrls } from "../server"

/** The faucet's settings: off unless the key, the Convex secret and the RPC are set; never on a chain of real assets. */

// Made at run time: no key is written in the repository.
const KEY = generatePrivateKey()
const SECRET = "s".repeat(32)
const base = { FAUCET_SIGNER_PRIVATE_KEY: KEY, CONVEX_FAUCET_SECRET: SECRET, CONVEX_URL: "https://example.convex.cloud", FAUCET_RPC_URL: "http://127.0.0.1:8545" }

describe("faucetFromEnv", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "999")
    vi.stubEnv("NEXT_PUBLIC_AVANA_BASE_CHAIN_ID", "998")
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it("serves the app's main chain through FAUCET_RPC_URL", () => {
    expect(faucetFromEnv(base)?.chains()).toEqual(["ethereum"])
  })

  it("is off without the key, the Convex secret, Convex or any chain RPC", () => {
    expect(faucetFromEnv({ ...base, FAUCET_SIGNER_PRIVATE_KEY: "" })).toBeNull()
    expect(faucetFromEnv({ ...base, CONVEX_FAUCET_SECRET: "short" })).toBeNull()
    expect(faucetFromEnv({ ...base, CONVEX_URL: "" })).toBeNull()
    expect(faucetFromEnv({ ...base, FAUCET_RPC_URL: "" })).toBeNull()
  })

  it("never serves a chain of real assets", () => {
    vi.stubEnv("NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID", "1")
    expect(faucetFromEnv(base)).toBeNull()
  })

  it("refuses a malformed key or gas amount without repeating the key", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const bad = `${KEY.slice(0, 40)}zz`
    expect(faucetFromEnv({ ...base, FAUCET_SIGNER_PRIVATE_KEY: bad })).toBeNull()
    expect(faucetFromEnv({ ...base, FAUCET_GAS_ETH: "lots" })).toBeNull()
    const logged = log.mock.calls.flat().join(" ")
    expect(logged).toMatch(/FAUCET_SIGNER_PRIVATE_KEY/)
    expect(logged).not.toContain(KEY.slice(2, 20))
  })
})

describe("rpcUrls", () => {
  it("tries the keyless free node before the faucet's paid one, and only when the faucet is on", () => {
    expect(rpcUrls({ FAUCET_RPC_URL: "https://paid", RPC_ETHEREUM_FREE: "https://free" }).ethereum).toEqual(["https://free", "https://paid"])
    expect(rpcUrls({ FAUCET_RPC_URL: "https://paid" }).ethereum).toEqual(["https://paid"])
    expect(rpcUrls({ RPC_ETHEREUM_FREE: "https://free" }).ethereum).toBeUndefined()
  })
})

describe("the faucet wallet's sends", () => {
  it("offers twice the base fee and a tip, with floors that a climbing base fee does not outrun", () => {
    // Sepolia on 21 Dec 2026: a base fee of 171 wei and a node's tip of 2.
    expect(faucetFees(171n, 2n)).toEqual({ maxPriorityFeePerGas: 50_000_000n, maxFeePerGas: 1_000_000_000n })
    expect(faucetFees(3_000_000_000n, 100_000_000n)).toEqual({ maxPriorityFeePerGas: 100_000_000n, maxFeePerGas: 6_100_000_000n })
  })

  it("signs for the app's chain with a quarter more gas than the estimate, and says where a transaction stands", async () => {
    let raw: Hex = "0x"
    let receipt: unknown = null
    const request = vi.fn(async ({ method, params }: { method: string; params?: unknown }) => {
      if (method === "eth_getBlockByNumber") return { baseFeePerGas: "0xab" }
      if (method === "eth_maxPriorityFeePerGas") return "0x2"
      if (method === "eth_estimateGas") return "0x186a0"
      if (method === "eth_sendRawTransaction") return (raw = (params as [Hex])[0])
      if (method === "eth_getTransactionReceipt") return receipt
      if (method === "eth_getTransactionByHash") return null
      throw new Error(`unexpected ${method}`)
    })
    const minter = minterOn(createPublicClient({ transport: custom({ request }) }), 999, privateKeyToAccount(KEY))
    await minter.send({ to: "0x00000000000000000000000000000000000a11ce", value: 5n, nonce: 7 })
    expect(parseTransaction(raw)).toMatchObject({ chainId: 999, gas: 125_000n, nonce: 7, value: 5n, maxFeePerGas: 1_000_000_000n })
    const hash = `0x${"ab".repeat(32)}` as Hex
    expect(await minter.status(hash)).toBe("unknown")
    receipt = { status: "0x1", logs: [], transactionHash: hash }
    expect(await minter.status(hash)).toBe("success")
  })
})

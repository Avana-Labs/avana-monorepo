import { generatePrivateKey, privateKeyToAccount } from "viem/accounts"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createPublicClient, custom, keccak256, parseTransaction, recoverTransactionAddress, type Hex } from "viem"
import { recoverAuthorizationAddress } from "viem/utils"
import { faucetFromEnv, rpcUrls } from "../server"
import { BATCH_EXECUTOR, batchData, faucetFees, faucetWallets } from "../wallets"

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
    // A base fee of 171 wei and a node's tip of 2.
    expect(faucetFees(171n, 2n)).toEqual({ maxPriorityFeePerGas: 50_000_000n, maxFeePerGas: 300_000_000n })
    expect(faucetFees(3_000_000_000n, 100_000_000n)).toEqual({ maxPriorityFeePerGas: 100_000_000n, maxFeePerGas: 6_100_000_000n })
  })

  const client = (answers: Record<string, unknown> = {}) => {
    const request = vi.fn(async ({ method }: { method: string; params?: unknown }) => {
      if (method in answers) return answers[method]
      if (method === "eth_getBlockByNumber") return { baseFeePerGas: "0xab" }
      if (method === "eth_maxPriorityFeePerGas") return "0x2"
      if (method === "eth_getTransactionCount") return "0x3"
      throw new Error(`unexpected ${method}`)
    })
    return { client: createPublicClient({ transport: custom({ request }) }), request }
  }
  const calls = [{ to: "0x00000000000000000000000000000000000a11ce", value: 5n }] as const

  it("has one address per lane, the same on every start, and the faucet wallet's own for lane 0", () => {
    const [a, b] = [faucetWallets(client().client, 999, KEY, 3), faucetWallets(client().client, 999, KEY, 3)]
    const lanes = [0, 1, 2, 3].map(a.address)
    expect(lanes[0]).toBe(privateKeyToAccount(KEY).address)
    expect(new Set(lanes).size).toBe(4)
    expect([0, 1, 2, 3].map(b.address)).toEqual(lanes)
  })

  it("signs a batch to the wallet itself, and a raised one that replaces it", async () => {
    const wallets = faucetWallets(client().client, 999, KEY, 3)
    const first = await wallets.sign(1, { calls, nonce: 7, gas: 125_000n })
    const tx = parseTransaction(first.raw)
    expect(tx).toMatchObject({ type: "eip1559", chainId: 999, gas: 125_000n, nonce: 7, data: batchData(calls), maxFeePerGas: 300_000_000n })
    expect(tx.to?.toLowerCase()).toBe(wallets.address(1).toLowerCase())
    expect(await recoverTransactionAddress({ serializedTransaction: first.raw as `0x02${string}` })).toBe(wallets.address(1))
    expect(first.hash).toBe(keccak256(first.raw))
    const again = parseTransaction((await wallets.sign(1, { calls, nonce: 7, gas: 125_000n, raise: 1 })).raw)
    expect(again).toMatchObject({ nonce: 7, maxFeePerGas: 375_000_000n, maxPriorityFeePerGas: 62_500_000n })
  })

  it("delegates its wallets to the batch executor, its own authorization after the transaction's nonce", async () => {
    const wallets = faucetWallets(client().client, 999, KEY, 3)
    const { raw } = await wallets.sign(0, { calls: [], nonce: 7, gas: 125_000n, delegate: [0, 2] })
    const { authorizationList } = parseTransaction(raw as `0x04${string}`)
    expect(authorizationList!.map((a) => [a.address.toLowerCase(), a.nonce])).toEqual([[BATCH_EXECUTOR.toLowerCase(), 8], [BATCH_EXECUTOR.toLowerCase(), 3]])
    expect(await Promise.all(authorizationList!.map((authorization) => recoverAuthorizationAddress({ authorization })))).toEqual([wallets.address(0), wallets.address(2)])
  })

  it("says where a transaction stands", async () => {
    const hash = `0x${"ab".repeat(32)}` as Hex
    expect(await faucetWallets(client({ eth_getTransactionReceipt: null }).client, 999, KEY, 1).receipt(hash)).toBeNull()
    expect(await faucetWallets(client({ eth_getTransactionReceipt: { status: "0x1", logs: [], transactionHash: hash } }).client, 999, KEY, 1).receipt(hash)).toBe("success")
  })
})

import { describe, expect, it, vi } from "vitest"
import { decodeFunctionData, encodeFunctionResult, getAddress, maxUint256, pad, parseAbi, type Address, type Hex } from "viem"
import type { Rpc } from "../chain"
import type { ChainGrantOptions } from "../grant"
import type { LpManifest } from "../lp-mint"
import { REBALANCE_DEFAULTS, rebalancePools, type RebalanceSettings } from "../rebalance"
import type { Call, FaucetWallets } from "../wallets"

/** A mocked chain with Uniswap v2 WETH / USDC pairs trading WETH 10 % under its feed, and the faucet wallet's stock. */

const at = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`)
const CHAIN_ID = 11155111
const FAUCET = at(0xfa)
const WETH = at(0xa1)
const USDC = at(0xa2)
const WETH_FEED = at(0xb1)
const USDC_FEED = at(0xb2)
const ROUTER = at(0xc1)
const PAIRS = [at(0xd1), at(0xd2)]
const NOW_S = 1_800_000_000n

const ABI = parseAbi([
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function getReserves() view returns (uint112, uint112, uint32)",
  "function decimals() view returns (uint8)",
  "function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
])

function chain({
  feedAgeS = 100n,
  usdc = 1_000n * 10n ** 6n,
  allowance = 0n,
  reserves = {} as Record<string, readonly [bigint, bigint]>,
} = {}) {
  const answer = (functionName: string, result: unknown) => encodeFunctionResult({ abi: ABI, functionName, result } as never)
  const rpc: Rpc = {
    request: async ({ method, params }) => {
      if (method === "eth_chainId") return `0x${CHAIN_ID.toString(16)}`
      if (method === "eth_getBlockByNumber") return { timestamp: `0x${NOW_S.toString(16)}` }
      if (method === "eth_getTransactionCount") return "0x1"
      if (method !== "eth_call") throw new Error(`unexpected ${method}`)
      const { to, data } = (params as [{ to: Address; data: Hex }])[0]
      const call = decodeFunctionData({ abi: ABI, data })
      const target = getAddress(to)
      switch (call.functionName) {
        case "token0":
          return answer("token0", WETH)
        case "token1":
          return answer("token1", USDC)
        // 100 WETH against 180,000 USDC: $1,800 a WETH, the feed says $2,000.
        case "getReserves":
          return answer("getReserves", [...(reserves[target] ?? [100n * 10n ** 18n, 180_000n * 10n ** 6n]), 0])
        case "decimals":
          return answer("decimals", target === WETH ? 18 : target === USDC ? 6 : 8)
        case "latestRoundData":
          return answer("latestRoundData", [1n, target === WETH_FEED ? 2_000n * 10n ** 8n : 10n ** 8n, 0n, NOW_S - feedAgeS, 1n])
        case "balanceOf":
          return answer("balanceOf", target === USDC ? usdc : 0n)
        case "allowance":
          return answer("allowance", allowance)
        default:
          throw new Error(`unexpected ${call.functionName}`)
      }
    },
  }
  const estimates: Call[][] = []
  const wallets = {
    lanes: 1,
    address: () => FAUCET,
    nonce: async () => 1,
    delegated: async () => true,
    mostCost: async () => 0n,
    estimate: vi.fn(async (_lane: number, calls: readonly Call[]) => {
      estimates.push([...calls])
      return 100_000n
    }),
    sign: vi.fn(async () => ({ hash: "0x01" as Hex, raw: "0x02" as Hex })),
    broadcast: vi.fn(async () => undefined),
    receipt: vi.fn(async () => "success" as const),
  } satisfies FaucetWallets
  const manifest: LpManifest = {
    chainId: CHAIN_ID,
    integrations: [{ integrationId: 1, kind: "uniswap-v2", lpVault: at(0xe1) }],
    markets: PAIRS.map((pair, i) => ({
      marketId: String(i + 1),
      name: `uni-v2-WETH-USDC-${i}`,
      integrationId: 1,
      kind: "full-range",
      pool: pad(pair),
      tokens: [WETH, USDC],
      bandLower: 0,
      bandUpper: 0,
    })),
    external: [
      { group: "token", name: "WETH", address: WETH },
      { group: "token", name: "USDC", address: USDC },
      { group: "feed", name: "WETH / USD (primary)", address: WETH_FEED },
      { group: "feed", name: "USDC / USD (primary)", address: USDC_FEED },
      { group: "uniswap-v2", name: "UniswapV2Router02", address: ROUTER },
    ],
  }
  const options = { rpc, shared: rpc, chainId: CHAIN_ID, wallets, gasEth: "0", tokens: [], manifest: async () => manifest } as unknown as ChainGrantOptions
  return { options, wallets, estimates }
}

const settings = (over: Partial<RebalanceSettings> = {}): RebalanceSettings => ({
  ...REBALANCE_DEFAULTS,
  dryRun: true,
  receiptWaitMs: 0,
  sleep: async () => undefined,
  ...over,
})

const approvals = (calls: readonly Call[]) =>
  calls.flatMap((call) => {
    if (getAddress(call.to) !== USDC) return []
    const decoded = decodeFunctionData({ abi: ABI, data: call.data })
    return decoded.functionName === "approve" ? [decoded.args[1]] : []
  })

describe("rebalancePools", () => {
  it("plans each pool on the stock the plans before it leave", async () => {
    const { options } = chain()
    const report = await rebalancePools(options, settings())
    const sold = report.pools.map((pool) => [pool.status, pool.swap?.sell, pool.swap?.amountIn])
    // Half the 1,000 USDC for the first pool, then half of the 500 left, never 500 twice.
    expect(sold).toEqual([
      ["planned", "USDC", "500"],
      ["planned", "USDC", "250"],
    ])
  })

  it("does not simulate a pool on stock only an earlier planned swap buys, and says so", async () => {
    // The first pair trades WETH 10 % under the feed (USDC buys WETH), the second 5 % over (WETH is sold back).
    const { options, wallets } = chain({ reserves: { [PAIRS[1]!]: [100n * 10n ** 18n, 210_000n * 10n ** 6n] } })
    const report = await rebalancePools(options, settings())
    expect(report.pools.map((pool) => [pool.market, pool.status, pool.swap?.sell])).toEqual([
      ["uni-v2-WETH-USDC-0", "planned", "USDC"],
      ["uni-v2-WETH-USDC-1", "planned", "WETH"],
    ])
    expect(report.pools[1]!.reason).toMatch(/earlier swap/)
    // The faucet wallet holds no WETH yet: only the first pool's batch could be simulated.
    expect(wallets.estimate).toHaveBeenCalledTimes(1)
  })

  it("approves the exact amount it sells, never without limit", async () => {
    const { options, estimates } = chain({ allowance: 10n })
    await rebalancePools(options, settings({ only: ["uni-v2-WETH-USDC-0"] }))
    // A standing allowance is set to 0 first, then to the 500 USDC sold.
    expect(approvals(estimates[0]!)).toEqual([0n, 500n * 10n ** 6n])
    expect(approvals(estimates[0]!)).not.toContain(maxUint256)
  })

  it("leaves a pool alone when a feed is stale", async () => {
    const { options } = chain({ feedAgeS: 30n * 3_600n })
    const report = await rebalancePools(options, settings())
    expect(report.pools.every((pool) => pool.status === "skipped" && /feed is 30 h old/.test(pool.reason ?? ""))).toBe(true)
  })

  it("holds the faucet wallet's lane while it sends, and lets it go", async () => {
    const { options, wallets } = chain()
    const lane = { hold: vi.fn(async () => undefined), sent: vi.fn(async (_tx: { hash: string; nonce: number }) => undefined), release: vi.fn(async () => undefined) }
    const report = await rebalancePools(options, settings({ dryRun: false, lane }))
    expect(report.pools.map((pool) => pool.status)).toEqual(["swapped", "swapped"])
    // Once for the run and again before each send, as the lease runs out on its own.
    expect(lane.hold).toHaveBeenCalledTimes(3)
    expect(lane.release).toHaveBeenCalledTimes(1)
    expect(wallets.broadcast).toHaveBeenCalledTimes(2)
  })

  it("keeps the lane while its swap is not in a block yet, so no grant takes the nonce", async () => {
    const { options, wallets } = chain()
    wallets.receipt.mockResolvedValue(null as never)
    const lane = { hold: vi.fn(async () => undefined), sent: vi.fn(async (_tx: { hash: string; nonce: number }) => undefined), release: vi.fn(async () => undefined) }
    const report = await rebalancePools(options, settings({ dryRun: false, lane }))
    expect(report.pools.map((pool) => pool.status)).toEqual(["failed", "not-reached"])
    expect(lane.release).not.toHaveBeenCalled()
    // Recorded on the lane before it went out, so the next grant worker follows it, and ends it if it is never mined.
    expect(lane.sent).toHaveBeenCalledWith({ hash: "0x01", nonce: 1 })
    expect(lane.sent.mock.invocationCallOrder[0]!).toBeLessThan(wallets.broadcast.mock.invocationCallOrder[0]!)
  })

  it("keeps the lane and its record when the broadcast or the receipt read fails after the lane recorded it", async () => {
    for (const fail of ["broadcast", "receipt"] as const) {
      const { options, wallets } = chain()
      wallets[fail].mockRejectedValue(new Error("HTTP request failed. Status: 429") as never)
      const lane = { hold: vi.fn(async () => undefined), sent: vi.fn(async (_tx: { hash: string; nonce: number }) => undefined), release: vi.fn(async () => undefined) }
      const report = await rebalancePools(options, settings({ dryRun: false, lane }))
      expect(report.pools.map((pool) => pool.status)).toEqual(["failed", "not-reached"])
      expect(report.pools[0]).toMatchObject({ txHash: "0x01" })
      // No second hold (which clears the lane's record) and no release.
      expect(lane.hold).toHaveBeenCalledTimes(2)
      expect(lane.release).not.toHaveBeenCalled()
    }
  })

  it("sends no swap the lane did not record", async () => {
    const { options, wallets } = chain()
    const lane = { hold: vi.fn(async () => undefined), sent: vi.fn(async () => Promise.reject(new Error("the lane was taken"))), release: vi.fn(async () => undefined) }
    const report = await rebalancePools(options, settings({ dryRun: false, lane }))
    expect(report.pools.map((pool) => pool.status)).toEqual(["failed", "not-reached"])
    expect(wallets.broadcast).not.toHaveBeenCalled()
  })

  it("sends nothing while a grant holds the lane", async () => {
    const { options, wallets } = chain()
    const lane = { hold: vi.fn(async () => Promise.reject(new Error("a grant is being sent"))), sent: vi.fn(async (_tx: { hash: string; nonce: number }) => undefined), release: vi.fn(async () => undefined) }
    const report = await rebalancePools(options, settings({ dryRun: false, lane }))
    expect(report.pools.map((pool) => pool.status)).toEqual(["not-reached", "not-reached"])
    expect(wallets.broadcast).not.toHaveBeenCalled()
    expect(lane.release).not.toHaveBeenCalled()
  })

  it("stops when its time is up, before any read of the next pool", async () => {
    const { options, wallets } = chain()
    // The pools' reads took longer than the run may send for.
    let reads = 0
    const report = await rebalancePools(options, settings({ dryRun: false, now: () => (reads++ === 0 ? 0 : 200_000) }))
    expect(report.pools.map((pool) => pool.status)).toEqual(["not-reached", "not-reached"])
    expect(wallets.broadcast).not.toHaveBeenCalled()
  })

  it("reports a failed send and goes on", async () => {
    const { options, wallets } = chain()
    wallets.receipt.mockResolvedValueOnce("reverted" as never)
    const report = await rebalancePools(options, settings({ dryRun: false }))
    expect(report.pools.map((pool) => [pool.status, pool.reason])).toEqual([
      ["failed", "the swap reverted"],
      ["swapped", undefined],
    ])
  })
})

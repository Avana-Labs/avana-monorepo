import {
  decodeFunctionData,
  encodeFunctionResult,
  getAddress,
  pad,
  parseAbi,
  parseUnits,
  toFunctionSelector,
  type Address,
  type Hex,
} from "viem"
import { describe, expect, it } from "vitest"
import { REAL_ASSET_CHAIN_IDS, type Rpc } from "../chain"
import { failedLines, mergeSteps, runGrant, StepFailed, topUpGas, type ChainGrantOptions, type Minter } from "../grant"
import { lpCandidates, type LpManifest } from "../lp-mint"

/** A grant against a mocked chain: the RPC answers the faucet's reads, the minter records its sends. */

const CHAIN_ID = 999
const SIGNER = getAddress("0x5157000000000000000000000000000000000001")
const OTHER_MINTER = getAddress("0x0000000000000000000000000000000000000bad")
const WALLET = getAddress("0x00000000000000000000000000000000000a11ce")
const NPM = getAddress("0x00000000000000000000000000000000000000f1")
const VAULT = getAddress("0x00000000000000000000000000000000000000f2")
const POOL = getAddress("0x00000000000000000000000000000000000000f3")
const token = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`)
const TOKENS = { WETH: token(0xa1), USDC: token(0xa2), USDT: token(0xa3), LINK: token(0xa4), AAVE: token(0xa5) }
const FEEDS = { USDC: token(0xb2), USDT: token(0xb3) }

const ERC20 = parseAbi([
  "function MINTER() view returns (address)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
  "function mint(address to, uint256 amount)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function approve(address spender, uint256 amount) returns (bool)",
])
const FEED = parseAbi(["function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)"])
const POOL_ABI = parseAbi(["function fee() view returns (uint24)"])
const UNI_NPM = parseAbi([
  "function mint((address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline)) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)",
])

const manifest: LpManifest = {
  chainId: CHAIN_ID,
  integrations: [{ integrationId: 1, kind: "uniswap-v3", lpVault: VAULT }],
  markets: [
    { marketId: "1", name: "USDC/USDT", integrationId: 1, kind: "full-range", pool: pad(POOL), tokens: [TOKENS.USDC, TOKENS.USDT], bandLower: -887_200, bandUpper: 887_200 },
  ],
  external: [
    ...Object.entries(TOKENS).map(([name, address]) => ({ group: "token", name, address, standIn: name !== "AAVE" })),
    ...Object.entries(FEEDS).map(([symbol, address]) => ({ group: "feed", name: `${symbol} / USD (primary)`, address, standIn: true })),
    { group: "uniswap-v3", name: "NonfungiblePositionManager", address: NPM, standIn: true },
  ],
}

/** The faucet wallet's stock: no MINTER for these tokens, and this balance of each. */
type Stock = Partial<Record<Address, bigint>>

function chain(options: { chainId?: number; balance?: bigint; stock?: Stock } = {}): Rpc {
  const stocked = (at: string) => Object.entries(options.stock ?? {}).find(([t]) => t.toLowerCase() === at)
  const selector = (data: Hex) => data.slice(0, 10)
  return {
    async request({ method, params }) {
      if (method === "eth_chainId") return `0x${(options.chainId ?? CHAIN_ID).toString(16)}`
      if (method === "eth_getBalance") return `0x${(options.balance ?? 0n).toString(16)}`
      if (method === "eth_getBlockByNumber") return { timestamp: "0x1000" }
      if (method !== "eth_call") throw new Error(`unexpected ${method}`)
      const { to, data } = (params as [{ to: Address; data: Hex }])[0]
      const at = to.toLowerCase()
      if (selector(data) === toFunctionSelector("MINTER()")) {
        return encodeFunctionResult({ abi: ERC20, functionName: "MINTER", result: at === TOKENS.LINK.toLowerCase() || at === TOKENS.AAVE.toLowerCase() || stocked(at) ? OTHER_MINTER : SIGNER })
      }
      if (selector(data) === toFunctionSelector("balanceOf(address)")) {
        const [holder] = decodeFunctionData({ abi: ERC20, data }).args as [Address]
        return encodeFunctionResult({ abi: ERC20, functionName: "balanceOf", result: holder === SIGNER ? (stocked(at)?.[1] ?? 0n) : 0n })
      }
      if (selector(data) === toFunctionSelector("decimals()")) {
        const decimals = [TOKENS.USDC, TOKENS.USDT].some((t) => t.toLowerCase() === at) ? 6 : Object.values(FEEDS).some((f) => f.toLowerCase() === at) ? 8 : 18
        return encodeFunctionResult({ abi: ERC20, functionName: "decimals", result: decimals })
      }
      if (selector(data) === toFunctionSelector("latestRoundData()")) {
        return encodeFunctionResult({ abi: FEED, functionName: "latestRoundData", result: [1n, 100_000_000n, 0n, 0n, 1n] })
      }
      if (selector(data) === toFunctionSelector("fee()") && at === POOL.toLowerCase()) return encodeFunctionResult({ abi: POOL_ABI, functionName: "fee", result: 100 })
      throw new Error("execution reverted")
    },
  }
}

function minter(reverts: Set<number> = new Set()) {
  const sent: { to: Address; data?: Hex; value?: bigint; nonce: number }[] = []
  const hashOf = (nonce: number) => pad(`0x${nonce.toString(16)}`) as Hex
  const m: Minter = {
    address: SIGNER,
    nonce: async () => 7,
    send: async (tx) => {
      sent.push({ ...tx })
      return hashOf(tx.nonce)
    },
    confirmed: async (hash) => !reverts.has(Number(BigInt(hash))),
  }
  return { m, sent }
}

const options = (rpc: Rpc, m: Minter, extra: Partial<ChainGrantOptions> = {}): ChainGrantOptions => ({
  rpc,
  chainId: CHAIN_ID,
  minter: m,
  gasEth: "0.005",
  tokens: [
    { symbol: "WETH", amount: "5" },
    { symbol: "USDC", amount: "25000" },
    { symbol: "LINK", amount: "694.4444" },
    { symbol: "AAVE", amount: "119.047619" },
    { symbol: "WBTC", amount: "0.19230769" },
  ],
  manifest: async () => manifest,
  ...extra,
})

describe("runGrant", () => {
  it("tops up gas, mints the faucet's tokens and the venue's LP position to the wallet, in nonce order", async () => {
    const { m, sent } = minter()
    const steps = await runGrant(options(chain(), m), WALLET)

    expect(steps.map((s) => [s.step, s.failed ?? false])).toEqual([
      ["check chain", false],
      // Lines the faucet cannot serve are recorded first, as they are found; sent lines once confirmed.
      ["token LINK", true],
      ["token AAVE", true],
      ["token WBTC", true],
      ["gas", false],
      ["token WETH", false],
      ["token USDC", false],
      ["Loop LP", true],
      ["Uniswap v3 LP", false],
    ])
    // LINK has another minter and the faucet wallet holds none of it.
    expect(steps.find((s) => s.step === "token LINK")?.detail).toMatch(/LINK: the faucet wallet's stock is 0, short of the 694\.4444 needed/)
    // AAVE is a real token: off a chain of real assets it comes from the stock, of which the faucet wallet holds none.
    expect(steps.find((s) => s.step === "token AAVE")?.detail).toMatch(/AAVE: the faucet wallet's stock is 0/)
    expect(steps.find((s) => s.step === "token WBTC")?.detail).toMatch(/no WBTC token in the manifest/)
    expect(steps.find((s) => s.step === "Loop LP")?.detail).toMatch(/no Loop market listed/)

    // Nonces run on from the minter's pending nonce, one per send.
    expect(sent.map((tx) => tx.nonce)).toEqual(sent.map((_, i) => 7 + i))
    expect(sent[0]).toMatchObject({ to: WALLET, value: parseUnits("0.005", 18) })
    const mints = sent.filter((tx) => tx.data && tx.to !== NPM && decodeFunctionData({ abi: ERC20, data: tx.data }).functionName === "mint")
    expect(mints.slice(0, 2).map((tx) => [tx.to, decodeFunctionData({ abi: ERC20, data: tx.data! }).args])).toEqual([
      [TOKENS.WETH, [WALLET, parseUnits("5", 18)]],
      [TOKENS.USDC, [WALLET, parseUnits("25000", 6)]],
    ])

    // The LP preparation mints the pool tokens to the faucet wallet itself; the position goes to the wallet.
    const position = sent.at(-1)!
    expect(position.to).toBe(NPM)
    const { args } = decodeFunctionData({ abi: UNI_NPM, data: position.data! })
    expect(args[0]).toMatchObject({ recipient: WALLET, tickLower: -887_200, tickUpper: 887_200, fee: 100, token0: TOKENS.USDC, token1: TOKENS.USDT })
    expect(steps.at(-1)?.txHash).toBe(pad("0x" + position.nonce.toString(16)))
  })

  it("sends from the faucet wallet's stock the tokens it does not mint, and funds the LP from that stock too", async () => {
    const stock = { [TOKENS.WETH]: parseUnits("50", 18), [TOKENS.USDC]: parseUnits("100000", 6), [TOKENS.USDT]: parseUnits("100000", 6) }
    const { m, sent } = minter()
    const steps = await runGrant(options(chain({ stock }), m), WALLET)

    expect(steps.find((s) => s.step === "token WETH")).toMatchObject({ detail: "5 WETH (5000000000000000000 units) sent" })
    expect(steps.find((s) => s.step === "Uniswap v3 LP")?.failed).toBeUndefined()
    const calls = sent.filter((tx) => tx.data && tx.to !== NPM).map((tx) => [tx.to, decodeFunctionData({ abi: ERC20, data: tx.data! })] as const)
    // No mint at all: the token lines are transfers to the wallet; the LP's pool tokens are already the faucet's.
    expect(calls.some(([, call]) => call.functionName === "mint")).toBe(false)
    expect(calls.filter(([, call]) => call.functionName === "transfer").map(([to, call]) => [to, call.args])).toEqual([
      [TOKENS.WETH, [WALLET, parseUnits("5", 18)]],
      [TOKENS.USDC, [WALLET, parseUnits("25000", 6)]],
    ])
    expect(calls.filter(([, call]) => call.functionName === "approve").map(([to]) => to)).toEqual([TOKENS.USDC, TOKENS.USDT])
  })

  it("counts what earlier lines took: a stock that covers the token line but not the LP fails the LP line only", async () => {
    // 25,000 USDC for the token line plus 1,000 for the LP: 25,500 is short by 500.
    const stock = { [TOKENS.WETH]: parseUnits("5", 18), [TOKENS.USDC]: parseUnits("25500", 6), [TOKENS.USDT]: parseUnits("100000", 6) }
    const { m, sent } = minter()
    const steps = await runGrant(options(chain({ stock }), m), WALLET)

    expect(steps.find((s) => s.step === "token USDC")?.failed).toBeUndefined()
    expect(steps.find((s) => s.step === "Uniswap v3 LP")).toMatchObject({ failed: true })
    expect(steps.find((s) => s.step === "Uniswap v3 LP")?.detail).toMatch(/USDC: the faucet wallet's stock is 500, short of the 1000 needed/)
    expect(sent.some((tx) => tx.to === NPM)).toBe(false)
  })

  it("sends no gas to a wallet that holds enough", async () => {
    const { m, sent } = minter()
    const steps = await runGrant(options(chain({ balance: parseUnits("1", 18) }), m), WALLET)
    expect(steps.find((s) => s.step === "gas")?.detail).toBe("0.005 ETH already held")
    expect(sent.some((tx) => tx.value !== undefined)).toBe(false)
  })

  it("refuses a chain other than the app's, and a chain of real assets, before any send", async () => {
    for (const chainId of [CHAIN_ID + 1, ...REAL_ASSET_CHAIN_IDS]) {
      const { m, sent } = minter()
      const failure = await runGrant(options(chain({ chainId }), m, chainId === 1 ? { chainId: 1 } : {}), WALLET).catch((e: unknown) => e)
      expect(failure).toBeInstanceOf(StepFailed)
      expect((failure as StepFailed).step).toBe("check chain")
      expect(sent).toEqual([])
    }
  })

  it("fails the grant without a deployment, and a reverted token mint names its step", async () => {
    const { m } = minter()
    const none = await runGrant(options(chain(), m, { manifest: async () => null }), WALLET).catch((e: unknown) => e)
    expect((none as StepFailed).step).toBe("manifest")

    // Nonce 8 is the WETH mint (7 is the gas top-up).
    const reverting = minter(new Set([8]))
    const reverted = await runGrant(options(chain(), reverting.m), WALLET).catch((e: unknown) => e)
    expect((reverted as StepFailed).step).toBe("token WETH")
  })

  it("records a reverted LP position as a failed line and keeps the grant", async () => {
    const { m, sent } = minter()
    // The position mint is the last send: make its receipt fail.
    const probe = await runGrant(options(chain(), m), WALLET)
    const last = sent.at(-1)!.nonce
    expect(probe.at(-1)?.failed).toBeUndefined()
    const again = minter(new Set([last]))
    const steps = await runGrant(options(chain(), again.m), WALLET)
    expect(steps.at(-1)).toMatchObject({ step: "Uniswap v3 LP", failed: true })
    expect(steps.find((s) => s.step === "token WETH")?.failed).toBeUndefined()
  })
})

describe("re-running failed lines and refilling gas", () => {
  it("runs only the named lines, with no gas, and merges them into the record", async () => {
    const { m, sent } = minter()
    const steps = await runGrant(options(chain(), m), WALLET, new Set(["token USDC"]))
    expect(steps.map((s) => s.step)).toEqual(["check chain", "token USDC"])
    expect(sent).toHaveLength(1)
    expect(sent[0]!.value).toBeUndefined()
    const recorded = [
      { step: "check chain", detail: "chain 999" },
      { step: "token USDC", detail: "429", failed: true as const },
      { step: "Loop LP", detail: "429", failed: true as const },
    ]
    expect(failedLines(recorded)).toEqual(["token USDC", "Loop LP"])
    const merged = mergeSteps(recorded, steps)
    expect(merged.map((s) => [s.step, s.failed ?? false])).toEqual([
      ["check chain", false],
      ["token USDC", false],
      ["Loop LP", true],
    ])
  })

  it("tops a wallet below the floor back up to the gas amount, and sends nothing above it", async () => {
    const low = minter()
    const step = await topUpGas(options(chain({ balance: 10n ** 15n }), low.m), WALLET, "0.01", "0.05")
    expect(step).toMatchObject({ step: "gas refill" })
    expect(low.sent).toEqual([{ to: WALLET, value: 5n * 10n ** 16n - 10n ** 15n, nonce: 7 }])
    const high = minter()
    expect(await topUpGas(options(chain({ balance: 2n * 10n ** 16n }), high.m), WALLET, "0.01", "0.05")).toBeNull()
    expect(high.sent).toEqual([])
  })
})

describe("lpCandidates", () => {
  it("prefers a different pair per venue: Uniswap v3 takes USDC/WETH over USDC/USDT", async () => {
    const withWeth: LpManifest = {
      ...manifest,
      markets: [
        ...manifest.markets,
        { marketId: "2", name: "WETH/USDC", integrationId: 1, kind: "full-range", pool: pad(POOL), tokens: [TOKENS.WETH, TOKENS.USDC], bandLower: -887_200, bandUpper: 887_200 },
      ],
    }
    const ranked = await lpCandidates(chain(), withWeth)
    expect(ranked["uniswap-v3"]!.map((c) => c.market.name)).toEqual(["WETH/USDC", "USDC/USDT"])
  })
})

describe("marketLpRef", () => {
  it("reads the market of a one-market LP line and nothing else", async () => {
    const { marketLpLine, marketLpRef } = await import("../grant")
    expect(marketLpRef(marketLpLine("3-105"))).toBe("3-105")
    expect(marketLpRef("Loop LP")).toBeNull()
    expect(marketLpRef("Market 3-105 LP; x")).toBeNull()
  })
})

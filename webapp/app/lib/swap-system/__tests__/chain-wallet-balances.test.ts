import { describe, expect, it } from "vitest"
import { keccak256, toHex, type Address } from "viem"
import {
  readChainWalletBalances,
  readWalletLpPositions,
  type BalanceChainClient,
  type BalanceMarket,
} from "../chain-wallet-balances"
import type { SwapAsset } from "../contracts"

const WALLET = "0x00000000000000000000000000000000000000aa" as Address
const USDC = "0x0000000000000000000000000000000000000c01"
const WETH = "0x0000000000000000000000000000000000000c02"
const AERO = "0x0000000000000000000000000000000000000c03"
const V3_NPM = "0x0000000000000000000000000000000000000d01"
const SLIP_NPM = "0x0000000000000000000000000000000000000d02"
const V3_VAULT = "0x0000000000000000000000000000000000000e01"
const SLIP_VAULT = "0x0000000000000000000000000000000000000e02"
const VT_A = "0x0000000000000000000000000000000000000f01"
const VT_B = "0x0000000000000000000000000000000000000f02"
const FACTORY = "0x0000000000000000000000000000000000000a01"
const POOL = "0x0000000000000000000000000000000000000b01"

const asset = (id: string, symbol: string, decimals: number, isNative = false): SwapAsset => ({
  id,
  chainId: 31337,
  symbol,
  name: symbol,
  decimals,
  assetType: isNative ? "native" : "erc20",
  isNative,
  isLpToken: false,
  isSwapEnabled: true,
  priceUsd: 0,
  minimumSwapAmount: 0,
  maximumSwapAmount: 1,
})
const ASSETS = [asset("eth", "ETH", 18, true), asset("usdc", "USDC", 6), asset("weth", "WETH", 18)]

const market = (over: Partial<BalanceMarket>): BalanceMarket => ({
  marketId: "1",
  slug: "weth-usdc-v3",
  name: "WETH / USDC",
  symbol: "WETH/USDC",
  tokens: [USDC, WETH],
  tickLower: -600,
  tickUpper: 600,
  ammProtocol: keccak256(toHex("UNISWAP_V3")),
  integrationId: 1,
  vaultToken: VT_A,
  vaultDecimals: 6,
  acceptedPrice: "250000000", // $2.50 per vault token
  collateralFactorBps: 7650,
  ...over,
})

type Nft = {
  id: bigint
  token0: string
  token1: string
  tickLower: number
  tickUpper: number
  fee?: number
  liquidity?: bigint
}

/** A chain with balances, two NFT managers and two LPVaults; `units` maps `${vault}:${marketId}:${key}` to units. */
function fakeChain({
  nfts,
  units,
  tick = 0,
}: {
  nfts: Record<string, Nft[]>
  units: Record<string, bigint>
  /** The pool's current tick (`slot0`). */
  tick?: number
}): BalanceChainClient {
  const bindings: Record<string, { vault: string; npm: string }> = {
    [VT_A]: { vault: V3_VAULT, npm: V3_NPM },
    [VT_B]: { vault: SLIP_VAULT, npm: SLIP_NPM },
  }
  return {
    getBalance: async () => 2n * 10n ** 18n,
    readContract: async ({ address, functionName, args = [] }) => {
      const a = address.toLowerCase()
      if (functionName === "balanceOf" && a === USDC) return 1_500_000_000n
      if (functionName === "balanceOf" && a === WETH) return 0n
      if (functionName === "balanceOf" && a === AERO) return 3n * 10n ** 17n
      if (functionName === "decimals" && a === AERO) return 18
      if (functionName === "symbol") return a === USDC ? "USDC" : a === WETH ? "WETH" : "AERO"
      if (functionName === "factory") return FACTORY
      if (functionName === "getPool") return args[2] === 3000 ? POOL : "0x0000000000000000000000000000000000000000"
      if (functionName === "slot0" && a === POOL) return [2n ** 96n, tick]
      if (functionName === "integration") return bindings[a]!.vault
      if (functionName === "clMarket") {
        const npm = a === V3_VAULT ? V3_NPM : SLIP_NPM
        return { positionManager: npm, token0: USDC, token1: WETH, tickLower: -600, tickUpper: 600 }
      }
      if (functionName === "generationCount") return 2
      if (functionName === "generation")
        return [args[0] === 1 ? SLIP_NPM : "0x0000000000000000000000000000000000000d99", AERO]
      if (functionName === "balanceOf") return BigInt(nfts[a]?.length ?? 0)
      if (functionName === "tokenOfOwnerByIndex") return nfts[a]![Number(args[1])]!.id
      if (functionName === "positions") {
        const n = nfts[a]!.find((x) => x.id === args[0])!
        return [
          0n,
          WALLET,
          n.token0,
          n.token1,
          n.fee ?? 3000,
          n.tickLower,
          n.tickUpper,
          n.liquidity ?? 1n,
          0n,
          0n,
          0n,
          0n,
        ]
      }
      if (functionName === "validatePosition") {
        const value = units[`${a}:${args[0]}:${args[2]}`]
        if (value === undefined) throw new Error("PoolMismatch")
        return value
      }
      throw new Error(`unexpected ${functionName} on ${a}`)
    },
  }
}

const key = (n: bigint) => toHex(n, { size: 32 })

describe("readChainWalletBalances", () => {
  it("reads native ETH and manifest tokens, skipping zero balances", async () => {
    const rows = await readChainWalletBalances({
      client: fakeChain({ nfts: {}, units: {} }),
      chainId: 31337,
      wallet: WALLET,
      tokens: [
        { symbol: "USDC", address: USDC },
        { symbol: "WETH", address: WETH },
        { symbol: "AERO", address: AERO },
      ],
      markets: [],
      assets: ASSETS,
    })
    // Each row carries the balance as exact formatUnits text beside the number.
    expect(rows).toEqual([
      {
        id: `${WALLET}:eth:liquid`,
        walletId: WALLET,
        assetId: "eth",
        amount: 2,
        exactAmount: "2",
        sourceType: "wallet",
      },
      {
        id: `${WALLET}:usdc:liquid`,
        walletId: WALLET,
        assetId: "usdc",
        amount: 1500,
        exactAmount: "1500",
        sourceType: "wallet",
      },
      {
        id: `${WALLET}:aero:liquid`,
        walletId: WALLET,
        assetId: "aero",
        amount: 0.3,
        exactAmount: "0.3",
        sourceType: "wallet",
        symbol: "AERO",
      },
    ])
  })

  it("sums a market's accepted NFTs into one LP row and shows each NFT no market accepts as unsupported", async () => {
    const rows = await readChainWalletBalances({
      client: fakeChain({
        nfts: {
          [V3_NPM]: [
            { id: 7n, token0: USDC, token1: WETH, tickLower: -600, tickUpper: 600 },
            { id: 8n, token0: USDC, token1: WETH, tickLower: -600, tickUpper: 600 },
            // Another range: no market.
            { id: 9n, token0: USDC, token1: WETH, tickLower: -60, tickUpper: 60 },
            // Same range but the vault rejects it (another fee tier's pool, which the factory does not know).
            { id: 10n, token0: USDC, token1: WETH, tickLower: -600, tickUpper: 600, fee: 500 },
            // No liquidity left: not shown.
            { id: 11n, token0: USDC, token1: WETH, tickLower: -60, tickUpper: 60, liquidity: 0n },
          ],
        },
        units: { [`${V3_VAULT}:1:${key(7n)}`]: 1_000_000n, [`${V3_VAULT}:1:${key(8n)}`]: 3_000_000n },
      }),
      chainId: 31337,
      wallet: WALLET,
      tokens: [],
      markets: [market({})],
      assets: ASSETS,
    })
    expect(rows.filter((r) => r.isLpToken)).toEqual([
      {
        id: `${WALLET}:weth-usdc-v3:borrow:poolAvailable`,
        walletId: WALLET,
        assetId: "weth-usdc-v3",
        amount: 4,
        valueUsd: 10,
        symbol: "WETH/USDC",
        name: "WETH / USDC",
        isLpToken: true,
        unitPriceUsd: 2.5,
        ltvPct: 76.5,
        sourceType: "borrow_collateral_unpledged",
        sourcePositionId: "weth-usdc-v3",
        inRange: true,
      },
      ...[
        [9n, POOL],
        [10n, null],
      ].map(([id, pool]) => ({
        id: `${WALLET}:lp:31337:${V3_NPM}:${id}:unsupported`,
        walletId: WALLET,
        assetId: `lp:31337:${V3_NPM}:${id}`,
        amount: 0,
        valueUsd: 0,
        symbol: "USDC / WETH",
        name: "USDC / WETH",
        isLpToken: true,
        sourceType: "borrow_collateral_unpledged",
        unsupportedLp: { chainId: 31337, venue: "uniswap-v3", pool },
      })),
    ])
  })

  it("gives each accepted NFT its position key, market and USD value for a pledge", async () => {
    const positions = await readWalletLpPositions({
      client: fakeChain({
        nfts: { [V3_NPM]: [{ id: 7n, token0: USDC, token1: WETH, tickLower: -600, tickUpper: 600 }] },
        units: { [`${V3_VAULT}:1:${key(7n)}`]: 1_000_000n },
      }),
      chainId: 31337,
      wallet: WALLET,
      markets: [market({})],
    })
    expect(positions).toEqual([
      {
        chainId: 31337,
        venue: "uniswap-v3",
        npm: V3_NPM,
        tokenId: 7n,
        positionKey: key(7n),
        token0: USDC,
        token1: WETH,
        pair: "USDC / WETH",
        pool: null,
        market: {
          marketId: "1",
          poolSlug: "weth-usdc-v3",
          integrationId: 1,
          lpVault: V3_VAULT,
          units: 1_000_000n,
          valueUsd6: 2_500_000n,
        },
        inRange: true,
      },
    ])
  })

  it("reads an accepted NFT out of range when its pool's tick has left the NFT's own ticks", async () => {
    const read = (tick: number) =>
      readChainWalletBalances({
        client: fakeChain({
          nfts: { [V3_NPM]: [{ id: 7n, token0: USDC, token1: WETH, tickLower: -600, tickUpper: 600 }] },
          units: { [`${V3_VAULT}:1:${key(7n)}`]: 1_000_000n },
          tick,
        }),
        chainId: 31337,
        wallet: WALLET,
        tokens: [],
        markets: [market({})],
        assets: ASSETS,
      })
    // The upper tick is outside the range, as the pool's own rule.
    expect((await read(600)).find((r) => r.isLpToken)?.inRange).toBe(false)
    expect((await read(-600)).find((r) => r.isLpToken)?.inRange).toBe(true)
  })
})

// The testnet grant mints the same LP twice and pledges one, so Portfolio 2 showed equal
// "Pools" and "Collateral" values. They were two NFTs; this keeps the wallet's LP to the NFTs it still owns.
describe("readWalletLpPositions on a Uniswap v4 market", () => {
  const V4_NPM = "0x0000000000000000000000000000000000000d04"
  const V4_VAULT = "0x0000000000000000000000000000000000000e04"
  const RISK = "0x0000000000000000000000000000000000000e05"
  const POOL_ID = `0x${"ab".repeat(32)}`
  const v4Market = market({
    marketId: "1",
    slug: "usdc-usdt-v4",
    integrationId: 3,
    tokens: [USDC, WETH],
    tickLower: -887272,
    tickUpper: 887272,
    lpVault: V4_VAULT,
    riskModule: RISK,
    integrationKind: "uniswap-v4",
    pool: POOL_ID,
  })
  const transfer = (tokenId: bigint) => ({ args: { from: "0x0000000000000000000000000000000000000000", to: WALLET, tokenId } })

  it("counts an NFT the wallet owns and leaves out one it received and pledged (now held by the vault)", async () => {
    const client: BalanceChainClient = {
      getBalance: async () => 0n,
      getLogs: (async () => [transfer(9n), transfer(10n)]) as unknown as BalanceChainClient["getLogs"],
      readContract: async ({ address, functionName, args = [] }) => {
        const a = address.toLowerCase()
        if (functionName === "POSITION_MANAGER" && a === V4_VAULT) return V4_NPM
        if (functionName === "balanceOf" && a === V4_NPM) return 1n
        if (functionName === "ownerOf" && a === V4_NPM) return args[0] === 9n ? WALLET : V4_VAULT
        if (functionName === "positionInfo" && a === V4_VAULT) return [POOL_ID, -887272, 887272, 21_656_250_000n]
        if (functionName === "routeOf" && a === RISK) return 1n
        if (functionName === "previewCredit" && a === V4_VAULT) return 21_656_250_000n
        if (functionName === "symbol") return a === USDC ? "USDC" : "WETH"
        throw new Error(`unexpected ${functionName} on ${a}`)
      },
    }
    const positions = await readWalletLpPositions({ client, chainId: 31337, wallet: WALLET, markets: [v4Market] })
    expect(positions.map((position) => position.tokenId)).toEqual([9n])
    expect(positions[0]!.market).toMatchObject({ poolSlug: "usdc-usdt-v4", units: 21_656_250_000n })
  })

  it("reads the NFT's range status from its own ticks and the pool's tick in the PoolManager", async () => {
    const MANAGER = "0x0000000000000000000000000000000000000e06"
    const word = (tick: number) => toHex((BigInt(tick & 0xffffff) << 160n) | 2n ** 96n, { size: 32 })
    const client = (tick: number): BalanceChainClient => ({
      getBalance: async () => 0n,
      getLogs: (async () => [transfer(9n)]) as unknown as BalanceChainClient["getLogs"],
      readContract: async ({ address, functionName, args = [] }) => {
        const a = address.toLowerCase()
        if (functionName === "POSITION_MANAGER" && a === V4_VAULT) return V4_NPM
        if (functionName === "POOL_MANAGER" && a === V4_VAULT) return MANAGER
        if (functionName === "extsload" && a === MANAGER) return word(tick)
        if (functionName === "balanceOf" && a === V4_NPM) return 1n
        if (functionName === "ownerOf" && a === V4_NPM) return WALLET
        if (functionName === "positionInfo" && a === V4_VAULT) return [POOL_ID, -100, 100, 1_000n]
        if (functionName === "routeOf" && a === RISK) return 1n
        if (functionName === "previewCredit" && a === V4_VAULT) return 1_000n
        if (functionName === "symbol") return a === USDC ? "USDC" : "WETH"
        throw new Error(`unexpected ${functionName} on ${a} ${String(args[0])}`)
      },
    })
    const read = async (tick: number) =>
      (await readWalletLpPositions({ client: client(tick), chainId: 31337, wallet: WALLET, markets: [v4Market] }))[0]!.inRange
    expect(await read(-5)).toBe(true)
    expect(await read(250)).toBe(false)
    expect(await read(-101)).toBe(false)
  })
})

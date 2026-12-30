import { encodeAbiParameters, formatUnits, keccak256, parseAbi, parseAbiItem, toHex, type Address, type Hex, type PublicClient } from "viem"
import { lpVaultAbi, riskModuleAbi } from "@avana/protocol/abis"
import { readDeviceCopy, saveDeviceCopy } from "@/app/lib/chain/device-copy"
import type { SwapAsset, UserAssetBalance } from "./contracts"

/**
 * A wallet's balances on one chain, read from the chain: native ETH and the manifest's ERC-20 tokens (`balanceOf`),
 * and the wallet's LP NFTs on the position managers Avana's LPVaults are bound to. An NFT belongs to a market when it
 * is on the market's position manager with the market's tokens and range, and the market's LPVault
 * `validatePosition` gives its units. Wallet-tab LP rows are one per market (amount in vault tokens, valued at the
 * market's accepted price) and one per NFT no market accepts, shown as unsupported.
 */

/** What the reader needs from the chain. */
export type BalanceChainClient = {
  readContract(args: {
    address: Address
    abi: readonly unknown[]
    functionName: string
    args?: readonly unknown[]
  }): Promise<unknown>
  getBalance(args: { address: Address }): Promise<bigint>
  getLogs?: PublicClient["getLogs"]
  /** The latest block, for the windowed Transfer scan when the RPC refuses a scan from block 0. */
  getBlockNumber?: () => Promise<bigint>
}

/** One of the chain's tokens, from the manifest (`deployments.swapContractsOf(chainId).tokens`). */
export type ManifestToken = { symbol: string; address: string }

/** The fields of a Convex `markets` row (`collateralMarkets.list`) the reader uses. */
export type BalanceMarket = {
  marketId: string
  slug: string
  name: string
  symbol: string
  tokens: readonly string[]
  tickLower: number
  tickUpper: number
  ammProtocol: string
  integrationId: number
  vaultToken: string
  vaultDecimals: number
  acceptedPrice: string
  collateralFactorBps: number
  lpVault?: string
  riskModule?: string
  integrationKind?: string
  pool?: string
}

/** The venues whose position managers the reader knows. */
export type LpVenue = "uniswap-v2" | "uniswap-v3" | "uniswap-v4" | "slipstream"
const additionalManagers = parseAbi(["function POSITIONS() view returns (address)", "function POSITION_MANAGER() view returns (address)"])
const walletNftAbi = parseAbi(["function balanceOf(address) view returns (uint256)", "function ownerOf(uint256) view returns (address)"])
const nftTransfer = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)")

const ERC20_ABI = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "a", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
] as const

const VAULT_TOKEN_ABI = [
  { type: "function", name: "integration", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const

const LP_VAULT_ABI = [
  {
    type: "function",
    name: "clMarket",
    stateMutability: "view",
    inputs: [{ name: "marketId", type: "uint256" }],
    outputs: [
      {
        type: "tuple",
        components: [
          { name: "pool", type: "address" },
          { name: "positionManager", type: "address" },
          { name: "factory", type: "address" },
          { name: "token0", type: "address" },
          { name: "token1", type: "address" },
          { name: "fee", type: "uint24" },
          { name: "tickSpacing", type: "int24" },
          { name: "tickLower", type: "int24" },
          { name: "tickUpper", type: "int24" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "validatePosition",
    stateMutability: "view",
    inputs: [
      { name: "marketId", type: "uint256" },
      { name: "owner", type: "address" },
      { name: "positionKey", type: "bytes32" },
    ],
    outputs: [{ type: "uint128" }],
  },
  { type: "function", name: "generationCount", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  {
    type: "function",
    name: "generation",
    stateMutability: "view",
    inputs: [{ name: "index", type: "uint8" }],
    outputs: [
      { name: "npm", type: "address" },
      { name: "factory", type: "address" },
    ],
  },
] as const
const NFPM_ABI = parseAbi(["function NFPM() view returns (address)"])

/**
 * A Uniswap v3 or Slipstream position manager. In `positions(tokenId)`, field 4 is the v3 fee (uint24) or the
 * Slipstream tick spacing (int24); both decode as int24.
 */
const POSITION_MANAGER_ABI = [
  { type: "function", name: "factory", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "tokenOfOwnerByIndex",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "index", type: "uint256" },
    ],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "positions",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [
      { name: "nonce", type: "uint96" },
      { name: "operator", type: "address" },
      { name: "token0", type: "address" },
      { name: "token1", type: "address" },
      { name: "feeOrTickSpacing", type: "int24" },
      { name: "tickLower", type: "int24" },
      { name: "tickUpper", type: "int24" },
      { name: "liquidity", type: "uint128" },
      { name: "feeGrowthInside0LastX128", type: "uint256" },
      { name: "feeGrowthInside1LastX128", type: "uint256" },
      { name: "tokensOwed0", type: "uint128" },
      { name: "tokensOwed1", type: "uint128" },
    ],
  },
] as const

/** Uniswap v3 `getPool(tokenA, tokenB, fee)` and Slipstream `getPool(tokenA, tokenB, tickSpacing)` encode alike. */
const FACTORY_ABI = [
  {
    type: "function",
    name: "getPool",
    stateMutability: "view",
    inputs: [
      { name: "tokenA", type: "address" },
      { name: "tokenB", type: "address" },
      { name: "feeOrTickSpacing", type: "int24" },
    ],
    outputs: [{ type: "address" }],
  },
] as const

const SLIPSTREAM = keccak256(toHex("AERODROME_SLIPSTREAM")).toLowerCase()
/** Slipstream position key: the position manager's generation index above the token id (`SlipstreamIntegration._key`). */
const GENERATION_SHIFT = 248n

/** The on-chain identity of a market, which never changes once listed; read once per market. */
type MarketBinding = {
  lpVault: Address
  positionManager: Address
  token0: Address
  token1: Address
  tickLower: number
  tickUpper: number
  venue: LpVenue
  /** Every position manager the market's LPVault is bound to (each Slipstream generation). */
  managers: readonly { npm: Address; generation?: number }[]
  /** A v3 or Slipstream market's pool, when its LPVault names it. */
  pool?: Address
}

const bindings = new Map<string, Promise<MarketBinding | null>>()
const tokenDecimals = new Map<string, Promise<number | null>>()
const tokenSymbols = new Map<string, Promise<string | null>>()
const poolAddresses = new Map<string, Promise<Address | null>>()

const lower = (value: string) => value.toLowerCase()

/** A cached read: kept once it succeeds, read again after a failure. */
function cached<T>(
  cache: Map<string, Promise<T | null>>,
  key: string,
  read: () => Promise<T | null>,
): Promise<T | null> {
  let entry = cache.get(key)
  if (!entry) {
    entry = read().catch(() => null)
    void entry.then((value) => {
      if (value === null) cache.delete(key)
    })
    cache.set(key, entry)
  }
  return entry
}

function marketBinding(
  client: BalanceChainClient,
  chainId: number,
  market: BalanceMarket,
): Promise<MarketBinding | null> {
  return cached(bindings, `${chainId}:${market.integrationId}:${market.marketId}:${market.vaultToken}`, async () => {
    if (market.lpVault && market.integrationKind) {
      const lpVault = market.lpVault as Address
      const [token0, token1] = market.tokens as readonly Address[]
      if (!token0 || !token1) return null
      const base = { lpVault, token0, token1, tickLower: market.tickLower, tickUpper: market.tickUpper }
      if (market.integrationKind === "uniswap-v2" || market.integrationKind === "uniswap-v4") {
        const npm = await client.readContract({
          address: lpVault,
          abi: additionalManagers,
          functionName: market.integrationKind === "uniswap-v2" ? "POSITIONS" : "POSITION_MANAGER",
        }) as Address
        return { ...base, positionManager: npm, venue: market.integrationKind, managers: [{ npm }] }
      }
      if (market.integrationKind === "uniswap-v3") {
        const npm = await client.readContract({ address: lpVault, abi: NFPM_ABI, functionName: "NFPM" }) as Address
        return { ...base, positionManager: npm, venue: "uniswap-v3", managers: [{ npm }] }
      }
      if (market.integrationKind !== "slipstream") return null
      const count = Number(await client.readContract({ address: lpVault, abi: LP_VAULT_ABI, functionName: "generationCount" }))
      const managers = await Promise.all(Array.from({ length: count }, async (_, generation) => {
        const [npm] = await client.readContract({ address: lpVault, abi: LP_VAULT_ABI, functionName: "generation", args: [generation] }) as readonly [Address, Address]
        return { npm, generation }
      }))
      return managers.length ? { ...base, positionManager: managers[0]!.npm, venue: "slipstream", managers } : null
    }
    const lpVault = (await client.readContract({
      address: market.vaultToken as Address,
      abi: VAULT_TOKEN_ABI,
      functionName: "integration",
    })) as Address
    const cfg = (await client.readContract({
      address: lpVault,
      abi: LP_VAULT_ABI,
      functionName: "clMarket",
      args: [BigInt(market.marketId)],
    })) as { pool?: Address; positionManager: Address; token0: Address; token1: Address; tickLower: number; tickUpper: number }
    const base = {
      lpVault,
      positionManager: cfg.positionManager,
      token0: cfg.token0,
      token1: cfg.token1,
      tickLower: Number(cfg.tickLower),
      tickUpper: Number(cfg.tickUpper),
      ...(cfg.pool ? { pool: cfg.pool } : {}),
    }
    if (lower(market.ammProtocol) !== SLIPSTREAM) {
      return { ...base, venue: "uniswap-v3", managers: [{ npm: cfg.positionManager }] }
    }
    const count = Number(
      await client.readContract({ address: lpVault, abi: LP_VAULT_ABI, functionName: "generationCount" }),
    )
    const managers = await Promise.all(
      Array.from({ length: count }, async (_, index) => {
        const [npm] = (await client.readContract({
          address: lpVault,
          abi: LP_VAULT_ABI,
          functionName: "generation",
          args: [index],
        })) as readonly [Address, Address]
        return { npm, generation: index }
      }),
    )
    if (!managers.some((m) => lower(m.npm) === lower(cfg.positionManager))) return null
    return { ...base, venue: "slipstream", managers }
  })
}

function decimalsOf(client: BalanceChainClient, chainId: number, token: Address): Promise<number | null> {
  return cached(tokenDecimals, `${chainId}:${lower(token)}`, async () =>
    Number(await client.readContract({ address: token, abi: ERC20_ABI, functionName: "decimals" })),
  )
}

function symbolOf(client: BalanceChainClient, chainId: number, token: Address): Promise<string | null> {
  return cached(tokenSymbols, `${chainId}:${lower(token)}`, async () =>
    String(await client.readContract({ address: token, abi: ERC20_ABI, functionName: "symbol" })),
  )
}

async function tokenRows(
  client: BalanceChainClient,
  chainId: number,
  wallet: Address,
  tokens: readonly ManifestToken[],
  assets: readonly SwapAsset[],
): Promise<UserAssetBalance[]> {
  const bySymbol = new Map(assets.map((asset) => [asset.symbol.toUpperCase(), asset]))
  const native = assets.find((asset) => asset.isNative)
  const reads: Promise<UserAssetBalance | null>[] = []
  if (native) {
    reads.push(
      client
        .getBalance({ address: wallet })
        .then((units) => row(wallet, native.id, formatUnits(units, native.decimals))),
    )
  }
  for (const token of tokens) {
    const asset = bySymbol.get(token.symbol.toUpperCase())
    // WETH is listed in the manifest and in the catalog as its own token; native ETH is read above.
    if (asset?.isNative) continue
    reads.push(
      (async () => {
        const decimals = asset?.decimals ?? (await decimalsOf(client, chainId, token.address as Address))
        if (decimals === null) return null
        const units = (await client.readContract({
          address: token.address as Address,
          abi: ERC20_ABI,
          functionName: "balanceOf",
          args: [wallet],
        })) as bigint
        const exactAmount = formatUnits(units, decimals)
        return asset
          ? row(wallet, asset.id, exactAmount)
          : { ...row(wallet, lower(token.symbol), exactAmount), symbol: token.symbol }
      })(),
    )
  }
  const rows = await Promise.all(reads.map((read) => read.catch(() => null)))
  return rows.filter((r): r is UserAssetBalance => r !== null && r.amount > 0)
}

/** A wallet token row: the balance as formatUnits text (`exactAmount`) and as a number (`amount`). */
function row(wallet: Address, assetId: string, exactAmount: string): UserAssetBalance {
  const walletId = lower(wallet)
  const amount = Number(exactAmount)
  return { id: `${walletId}:${assetId}:liquid`, walletId, assetId, amount, exactAmount, sourceType: "wallet" }
}

type Nft = {
  manager: Address
  tokenId: bigint
  token0: Address
  token1: Address
  feeOrTickSpacing: number
  tickLower: number
  tickUpper: number
  liquidity: bigint
  poolId?: Hex
}

/** Largest block range of one windowed `eth_getLogs` call: providers cap it (QuickNode at 10,000 blocks). */
const LOG_RANGE = 5_000n
/** How far back the windowed scan starts: about a week of Ethereum blocks. */
const LOG_LOOKBACK = 50_000n
/** Position managers whose scan from block 0 the RPC refused, by chain: they are scanned in windows from then on. */
const windowedManagers = new Set<string>()
/** Blocks scanned again behind the last scan, so an NFT whose block was replaced is still found. */
const LOG_OVERLAP = 64n
/** The scan of each chain, manager and wallet: the token ids received so far and the next block to read. */
type TransferScan = { ids: bigint[]; next: bigint }
const transferScans = new Map<string, TransferScan>()
const scanKeyOf = (chainId: number, manager: Address, wallet: Address) => `${chainId}:${lower(manager)}:${lower(wallet)}`

/** This visit's scan, else the one this device kept: a return visit reads only the blocks since. */
function transferScan(chainId: number, wallet: Address, manager: Address): TransferScan | null {
  const key = scanKeyOf(chainId, manager, wallet)
  const known = transferScans.get(key) ?? readDeviceCopy<TransferScan>(`nfts:${chainId}:${lower(manager)}`, wallet)
  if (known) transferScans.set(key, known)
  return known
}

/**
 * The token ids `manager` transferred to `wallet`, minted anywhere (Avana or app.uniswap.org alike): one `eth_getLogs`
 * from block 0, which anvil and most providers answer for an indexed filter; when the RPC refuses that (a block-range
 * cap), the last LOG_LOOKBACK blocks in LOG_RANGE windows. A later scan reads only the blocks since the last one.
 */
async function transferredTokenIds(
  client: BalanceChainClient,
  chainId: number,
  wallet: Address,
  manager: Address,
): Promise<bigint[]> {
  const getLogs = client.getLogs
  if (!getLogs) return []
  const key = `${chainId}:${lower(manager)}`
  const known = transferScan(chainId, wallet, manager)
  const ids = new Set(known?.ids)
  const latest = client.getBlockNumber && (await client.getBlockNumber())
  const scanned = (next: bigint) => {
    const scan = { ids: [...ids], next }
    transferScans.set(scanKeyOf(chainId, manager, wallet), scan)
    saveDeviceCopy(`nfts:${chainId}:${lower(manager)}`, wallet, scan)
  }
  const caughtUp = (block: bigint) => (block > LOG_OVERLAP ? block - LOG_OVERLAP : 0n)
  if (!windowedManagers.has(key)) {
    try {
      const logs = await getLogs({ address: manager, event: nftTransfer, args: { to: wallet }, fromBlock: known?.next ?? 0n, strict: true })
      for (const log of logs) ids.add(log.args.tokenId)
      if (latest !== undefined) scanned(caughtUp(latest))
      return [...ids]
    } catch (error) {
      if (latest === undefined) throw error
      windowedManagers.add(key)
    }
  }
  if (latest === undefined) return [...ids]
  const start = known?.next ?? (latest >= LOG_LOOKBACK ? latest - LOG_LOOKBACK + 1n : 0n)
  for (let from = start; from <= latest; from += LOG_RANGE) {
    const to = from + LOG_RANGE - 1n < latest ? from + LOG_RANGE - 1n : latest
    const logs = await getLogs({ address: manager, event: nftTransfer, args: { to: wallet }, fromBlock: from, toBlock: to, strict: true })
    for (const log of logs) ids.add(log.args.tokenId)
    scanned(to === latest ? caughtUp(latest) : to + 1n)
  }
  return [...ids]
}

async function transferOwnedNfts(
  client: BalanceChainClient,
  chainId: number,
  wallet: Address,
  manager: Address,
  entries: readonly { market: BalanceMarket; binding: MarketBinding }[],
): Promise<Nft[]> {
  if (!client.getLogs || !entries.length) return []
  const balance = await client.readContract({ address: manager, abi: walletNftAbi, functionName: "balanceOf", args: [wallet] }) as bigint
  if (!balance) return []
  const owned = async (ids: readonly bigint[]) => {
    const owners = await Promise.all(ids.map((tokenId) => (
      client.readContract({ address: manager, abi: walletNftAbi, functionName: "ownerOf", args: [tokenId] }) as Promise<Address>
    ).catch(() => null)))
    return ids.filter((_, index) => owners[index] && lower(owners[index]) === lower(wallet))
  }
  // The NFTs already known account for the whole balance: no event scan (it is the slowest and dearest read here).
  let ids = await owned(transferScan(chainId, wallet, manager)?.ids ?? [])
  if (BigInt(ids.length) !== balance) ids = await owned(await transferredTokenIds(client, chainId, wallet, manager))
  const vault = entries[0]!.binding.lpVault
  const nfts = await Promise.all(ids.map(async (tokenId): Promise<Nft | null> => {
    const [poolId, tickLower, tickUpper, liquidity] = await client.readContract({
      address: vault, abi: lpVaultAbi, functionName: "positionInfo", args: [positionKeyOf(undefined, tokenId)],
    }) as readonly [Hex, number, number, bigint]
    const listed = entries.find(({ market }) => market.pool?.toLowerCase() === poolId.toLowerCase())
    if (!listed) return null
    const [token0, token1] = [lower(listed.binding.token0) as Address, lower(listed.binding.token1) as Address]
    return { manager, tokenId, token0, token1, feeOrTickSpacing: 0, tickLower, tickUpper, liquidity, poolId }
  }).map((p) => p.catch(() => null)))
  return nfts.filter((nft): nft is Nft => nft !== null)
}

async function walletNfts(client: BalanceChainClient, wallet: Address, manager: Address): Promise<Nft[]> {
  const count = (await client.readContract({
    address: manager,
    abi: POSITION_MANAGER_ABI,
    functionName: "balanceOf",
    args: [wallet],
  })) as bigint
  const ids = await Promise.all(
    Array.from(
      { length: Number(count) },
      (_, index) =>
        client.readContract({
          address: manager,
          abi: POSITION_MANAGER_ABI,
          functionName: "tokenOfOwnerByIndex",
          args: [wallet, BigInt(index)],
        }) as Promise<bigint>,
    ),
  )
  return Promise.all(
    ids.map(async (tokenId) => {
      const p = (await client.readContract({
        address: manager,
        abi: POSITION_MANAGER_ABI,
        functionName: "positions",
        args: [tokenId],
      })) as readonly unknown[]
      return {
        manager,
        tokenId,
        token0: lower(p[2] as string) as Address,
        token1: lower(p[3] as string) as Address,
        feeOrTickSpacing: Number(p[4]),
        tickLower: Number(p[5]),
        tickUpper: Number(p[6]),
        liquidity: p[7] as bigint,
      }
    }),
  )
}

/** The pool of an NFT: `factory.getPool(token0, token1, feeOrTickSpacing)` on its position manager's factory. */
function poolOf(client: BalanceChainClient, chainId: number, nft: Nft): Promise<Address | null> {
  const key = `${chainId}:${lower(nft.manager)}:${nft.token0}:${nft.token1}:${nft.feeOrTickSpacing}`
  return cached(poolAddresses, key, async () => {
    const factory = (await client.readContract({
      address: nft.manager,
      abi: POSITION_MANAGER_ABI,
      functionName: "factory",
    })) as Address
    const pool = (await client.readContract({
      address: factory,
      abi: FACTORY_ABI,
      functionName: "getPool",
      args: [nft.token0, nft.token1, nft.feeOrTickSpacing],
    })) as Address
    return /^0x0{40}$/i.test(pool) ? null : pool
  })
}

const POOL_SLOT0_ABI = parseAbi(["function slot0() view returns (uint160 sqrtPriceX96, int24 tick)"])
const V4_POOL_ABI = parseAbi(["function POOL_MANAGER() view returns (address)", "function extsload(bytes32 slot) view returns (bytes32 value)"])
/** The PoolManager's `pools` mapping slot (StateLibrary). */
const V4_POOLS_SLOT = 6n

/** A pool named as an address, or as a 32-byte word holding one. */
function poolAddressOf(pool: string | undefined): Address | null {
  if (!pool) return null
  if (/^0x[0-9a-f]{40}$/i.test(pool)) return pool as Address
  return /^0x0{24}[0-9a-f]{40}$/i.test(pool) ? (`0x${pool.slice(-40)}` as Address) : null
}

/** The pool's current tick (v3 and Slipstream `slot0`, v4 through the PoolManager's `extsload`); null when it cannot be read. */
async function currentPoolTick(
  client: BalanceChainClient,
  chainId: number,
  nft: Nft,
  binding: MarketBinding,
  market: BalanceMarket,
): Promise<number | null> {
  if (binding.venue === "uniswap-v4") {
    const poolId = nft.poolId ?? market.pool
    if (!poolId || !/^0x[0-9a-f]{64}$/i.test(poolId)) return null
    const manager = (await client.readContract({ address: binding.lpVault, abi: V4_POOL_ABI, functionName: "POOL_MANAGER" })) as Address
    const slot = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "uint256" }], [poolId as Hex, V4_POOLS_SLOT]))
    const word = BigInt((await client.readContract({ address: manager, abi: V4_POOL_ABI, functionName: "extsload", args: [slot] })) as Hex)
    if ((word & ((1n << 160n) - 1n)) === 0n) return null
    const raw = Number((word >> 160n) & 0xffffffn)
    return raw >= 0x800000 ? raw - 0x1000000 : raw
  }
  if (binding.venue !== "uniswap-v3" && binding.venue !== "slipstream") return null
  const pool = binding.pool ?? poolAddressOf(market.pool) ?? (await poolOf(client, chainId, nft))
  if (!pool) return null
  const [sqrtPriceX96, tick] = (await client.readContract({ address: pool, abi: POOL_SLOT0_ABI, functionName: "slot0" })) as readonly [bigint, number]
  return sqrtPriceX96 > 0n ? Number(tick) : null
}

/** Whether an NFT earns fees now: the pool's tick inside its range (tickLower ≤ tick < tickUpper); a v2 pair always is. */
async function nftInRange(
  client: BalanceChainClient,
  chainId: number,
  nft: Nft,
  found: { binding: MarketBinding; market: BalanceMarket } | undefined,
  ticks: Map<string, Promise<number | null>>,
): Promise<boolean | null> {
  if (!found) return null
  if (found.binding.venue === "uniswap-v2") return true
  const key = `${found.binding.venue}:${lower(nft.poolId ?? found.binding.pool ?? found.market.pool ?? `${nft.token0}:${nft.token1}:${nft.feeOrTickSpacing}`)}`
  let tick = ticks.get(key)
  if (!tick) {
    tick = currentPoolTick(client, chainId, nft, found.binding, found.market).catch(() => null)
    ticks.set(key, tick)
  }
  const now = await tick
  return now === null ? null : now >= nft.tickLower && now < nft.tickUpper
}

/** 10^n as a bigint. */
function pow10(n: number): bigint {
  return BigInt(`1${"0".repeat(n)}`)
}

function positionKeyOf(generation: number | undefined, tokenId: bigint): Hex {
  const key = generation === undefined ? tokenId : (BigInt(generation) << GENERATION_SHIFT) | tokenId
  return toHex(key, { size: 32 })
}

/**
 * One LP NFT with liquidity that the wallet holds on a position manager an Avana LPVault is bound to. `market` is set
 * when a market accepts it (its LPVault `validatePosition` passed), and the NFT can be pledged there; otherwise the
 * NFT is unsupported and cannot be pledged.
 */
export type WalletLpPosition = {
  chainId: number
  venue: LpVenue
  npm: Address
  tokenId: bigint
  /** Slipstream: the generation index in the top byte (`SlipstreamIntegration._key`); Uniswap v3: the token id. */
  positionKey: Hex
  token0: Address
  token1: Address
  /** "WETH / USDC", from the tokens' `symbol()`. */
  pair: string
  /** The pool; null when the NFT is in a market (not read) or the factory does not know it. */
  pool: Address | null
  market: {
    marketId: string
    poolSlug: string
    integrationId: number
    lpVault: Address
    units: bigint
    /** The NFT at the market's accepted price, USD with 6 decimals. */
    valueUsd6: bigint
  } | null
  /** Whether the pool's tick is inside the NFT's own range; null when it cannot be read or no market accepts it. */
  inRange?: boolean | null
}

/** The wallet's LP NFTs on one chain, each with the market that accepts it, if any. */
export async function readWalletLpPositions({
  client,
  chainId,
  wallet,
  markets,
}: {
  client: BalanceChainClient
  chainId: number
  wallet: Address
  markets: readonly BalanceMarket[]
}): Promise<WalletLpPosition[]> {
  const bound = (
    await Promise.all(
      markets.map(async (market) => ({ market, binding: await marketBinding(client, chainId, market) })),
    )
  ).filter((entry): entry is { market: BalanceMarket; binding: MarketBinding } => entry.binding !== null)

  const managers = new Map<string, { npm: Address; venue: LpVenue; generation?: number }>()
  for (const { binding } of bound) {
    for (const m of binding.managers) {
      managers.set(lower(m.npm), { npm: m.npm, venue: binding.venue, generation: m.generation })
    }
  }
  const nfts = (
    await Promise.all([...managers.values()].map((m) => (
      m.venue === "uniswap-v2" || m.venue === "uniswap-v4"
        ? transferOwnedNfts(client, chainId, wallet, m.npm,bound.filter(({ binding }) => lower(binding.positionManager) === lower(m.npm)))
        : walletNfts(client, wallet, m.npm)
    ).catch(() => [] as Nft[])))
  )
    .flat()
    .filter((nft) => nft.liquidity > 0n)

  // One tick read per pool for this pass.
  const ticks = new Map<string, Promise<number | null>>()
  return Promise.all(
    nfts.map(async (nft): Promise<WalletLpPosition> => {
      const manager = managers.get(lower(nft.manager))!
      const positionKey = positionKeyOf(manager.generation, nft.tokenId)
      const candidates = bound.filter(
        ({ binding, market }) =>
          (market.riskModule ? binding.managers.some((m) => lower(m.npm) === lower(nft.manager)) : lower(binding.positionManager) === lower(nft.manager)) &&
          lower(binding.token0) === nft.token0 &&
          lower(binding.token1) === nft.token1 &&
          (!nft.poolId || market.pool?.toLowerCase() === nft.poolId.toLowerCase()) &&
          (market.riskModule || (binding.tickLower === nft.tickLower && binding.tickUpper === nft.tickUpper)),
      )
      let market: WalletLpPosition["market"] = null
      let found: (typeof candidates)[number] | undefined
      for (const candidate of candidates) {
        const { market: m, binding } = candidate
        const units = m.riskModule ? await (async () => {
          const [pool, tickLower, tickUpper] = await client.readContract({
            address: binding.lpVault, abi: lpVaultAbi, functionName: "positionInfo", args: [positionKey],
          }) as readonly [Hex, number, number, bigint]
          const id = await client.readContract({
            address: m.riskModule as Address, abi: riskModuleAbi, functionName: "routeOf", args: [pool, tickLower, tickUpper],
          }) as bigint
          if (id.toString() !== m.marketId) return 0n
          return await client.readContract({
            address: binding.lpVault, abi: lpVaultAbi, functionName: "previewCredit", args: [id, positionKey],
          }) as bigint
        })().catch(() => 0n) : await (
          client.readContract({
            address: binding.lpVault,
            abi: LP_VAULT_ABI,
            functionName: "validatePosition",
            args: [BigInt(m.marketId), wallet, positionKey],
          }) as Promise<bigint>
        ).catch(() => 0n)
        if (units === 0n) continue
        market = {
          marketId: m.marketId,
          poolSlug: m.slug,
          integrationId: m.integrationId,
          lpVault: binding.lpVault,
          units,
          valueUsd6: (units * BigInt(m.acceptedPrice)) / pow10(m.vaultDecimals) / 100n,
        }
        found = candidate
        break
      }
      const [symbol0, symbol1, pool, inRange] = await Promise.all([
        symbolOf(client, chainId, nft.token0),
        symbolOf(client, chainId, nft.token1),
        market || nft.poolId ? Promise.resolve(null) : poolOf(client, chainId, nft),
        nftInRange(client, chainId, nft, found, ticks),
      ])
      return {
        chainId,
        venue: manager.venue,
        npm: nft.manager,
        tokenId: nft.tokenId,
        positionKey,
        token0: nft.token0,
        token1: nft.token1,
        pair: `${symbol0 ?? "?"} / ${symbol1 ?? "?"}`,
        pool,
        market,
        ...(market ? { inRange } : {}),
      }
    }),
  )
}

/** Wallet-tab LP rows: one per market for the NFTs it accepts, and one per unsupported NFT. */
function lpRows(
  wallet: Address,
  positions: readonly WalletLpPosition[],
  markets: readonly BalanceMarket[],
): UserAssetBalance[] {
  const walletId = lower(wallet)
  const rows: UserAssetBalance[] = []
  for (const market of markets) {
    const held = positions.filter((p) => p.market?.marketId === market.marketId && p.market.integrationId === market.integrationId)
    const units = held.reduce((sum, p) => sum + p.market!.units, 0n)
    if (units === 0n) continue
    // In range when every NFT of the row is; out when any is not; unknown otherwise.
    const inRange = held.some((p) => p.inRange === false) ? false : held.every((p) => p.inRange === true) ? true : undefined
    const amount = Number(formatUnits(units, market.vaultDecimals))
    const unitPriceUsd = Number(BigInt(market.acceptedPrice)) / 1e8
    rows.push({
      id: `${walletId}:${market.slug}:borrow:poolAvailable`,
      walletId,
      assetId: market.slug,
      amount,
      valueUsd: amount * unitPriceUsd,
      symbol: market.symbol,
      name: market.name,
      isLpToken: true,
      unitPriceUsd,
      ltvPct: market.collateralFactorBps / 100,
      sourceType: "borrow_collateral_unpledged",
      sourcePositionId: market.slug,
      ...(inRange === undefined ? {} : { inRange }),
    })
  }
  for (const p of positions) {
    if (p.market) continue
    const assetId = `lp:${p.chainId}:${lower(p.npm)}:${p.tokenId}`
    rows.push({
      id: `${walletId}:${assetId}:unsupported`,
      walletId,
      assetId,
      amount: 0,
      valueUsd: 0,
      symbol: p.pair,
      name: p.pair,
      isLpToken: true,
      sourceType: "borrow_collateral_unpledged",
      unsupportedLp: { chainId: p.chainId, venue: p.venue, pool: p.pool },
    })
  }
  return rows
}

/** The wallet's token and LP balances on one chain, and its LP NFTs; a read that fails leaves its rows out. */
export async function readChainWallet({
  client,
  chainId,
  wallet,
  tokens,
  markets,
  assets,
}: {
  client: BalanceChainClient
  chainId: number
  wallet: Address
  tokens: readonly ManifestToken[]
  markets: readonly BalanceMarket[]
  assets: readonly SwapAsset[]
}): Promise<{ rows: UserAssetBalance[]; lpPositions: WalletLpPosition[] }> {
  const [liquid, lpPositions] = await Promise.all([
    tokenRows(client, chainId, wallet, tokens, assets),
    readWalletLpPositions({ client, chainId, wallet, markets }).catch(() => [] as WalletLpPosition[]),
  ])
  return { rows: [...liquid, ...lpRows(wallet, lpPositions, markets)], lpPositions }
}

/** The wallet's token and LP balance rows on one chain. */
export async function readChainWalletBalances(
  args: Parameters<typeof readChainWallet>[0],
): Promise<UserAssetBalance[]> {
  return (await readChainWallet(args)).rows
}

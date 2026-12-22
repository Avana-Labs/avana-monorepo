#!/usr/bin/env node
/**
 * Fills the Sepolia markets with real activity from one throwaway wallet: a pledged LP and a loan on every market, at a
 * different share of the borrow limit each (25 to 70 %), and swaps through every pool so LP fees accrue.
 *
 *   node scripts/seed-sepolia-markets.mjs --deployment <release dir> --wallet <address>        dry run: plan and cost
 *   node scripts/seed-sepolia-markets.mjs --deployment <release dir> --send                    sends from the keystore
 *   node scripts/seed-sepolia-markets.mjs --deployment <release dir> --wallet <address> --fork anvil fork only
 *
 *   --only a,b        pool names of the manifest (default: every pool)
 *   --size 1          scales every position; 1 is $70k to $420k on a Custom range, half of that on the Full range
 *   --rounds 1        swap rounds in total; each trades every pool both ways. Raise it later for new volume
 *   --no-borrow, --no-swaps, --max-gwei 5, --state <file> (default: <release dir>/seed-<wallet>.json)
 *
 * Env: SEED_RPC_URL (default: a public node). For --send: SEED_KEYSTORE and SEED_PASSWORD_FILE (a Foundry keystore of the
 * throwaway wallet). The wallet pays with test tokens only the deployer can mint: the dry run prints those mints.
 *
 * Safe to stop and run again: a market with a pledge is not pledged twice, a loan is only topped up to its target, and
 * the state file keeps the LPs that are minted but not pledged yet. Bands come from the chain, never from the manifest,
 * so it works before and after a pool gets a new Custom range. GHO and USDC are the only assets anyone can borrow here.
 */
import fs from "node:fs"
import path from "node:path"
import process from "node:process"
import {
  createPublicClient, createWalletClient, encodeAbiParameters, encodeFunctionData, encodePacked, formatEther, formatGwei, formatUnits,
  getAddress, http, maxUint256, parseAbi, parseEventLogs, parseGwei, parseUnits, toHex, zeroAddress,
} from "viem"
import { sepolia } from "viem/chains"

const flag = (n) => process.argv.includes(`--${n}`)
const opt = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1] }
const fail = (m) => { console.error(`error: ${m}`); process.exit(1) }

const RPC = process.env.SEED_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com"
const DIR = opt("deployment") ?? fail("--deployment <release dir> is missing")
const FORK = flag("fork")
const SEND = flag("send") || FORK
if (flag("send") && FORK) fail("use --send or --fork, not both")
const SIZE = Number(opt("size", "1"))
const ROUNDS = Number(opt("rounds", "1"))
const MAX_FEE = parseGwei(opt("max-gwei", "5"))
if (!(SIZE > 0) || !(ROUNDS >= 0)) fail("--size and --rounds are numbers")
const only = opt("only")?.split(",")
const clean = (e) => String(e?.shortMessage ?? e?.message ?? e).split(RPC).join("<rpc>").split("\n").slice(0, 3).join(" ")

const transport = http(RPC, { retryCount: 6, retryDelay: 700, timeout: 60_000 })
const pub = createPublicClient({ chain: sepolia, transport, batch: { multicall: { batchSize: 8_000 } } })
if ((await pub.getChainId()) !== sepolia.id) fail("this script only runs on Sepolia (11155111)")
if (FORK && !/anvil/i.test(await pub.request({ method: "web3_clientVersion" }))) fail("--fork needs an anvil node")

let account
if (flag("send")) {
  const { SEED_KEYSTORE, SEED_PASSWORD_FILE } = process.env
  if (!SEED_KEYSTORE || !SEED_PASSWORD_FILE) fail("--send needs SEED_KEYSTORE and SEED_PASSWORD_FILE")
  const { decryptKeystore } = await import("../../services/common/src/keystore.ts")
  const { privateKeyToAccount } = await import("viem/accounts")
  account = privateKeyToAccount(await decryptKeystore(fs.readFileSync(SEED_KEYSTORE, "utf8"), fs.readFileSync(SEED_PASSWORD_FILE, "utf8").replace(/\r?\n$/, "")))
}
const me = getAddress(account?.address ?? opt("wallet") ?? fail("--wallet <address> is missing"))

// ─── ABIs ───

const ERC20 = parseAbi(["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)", "function decimals() view returns (uint8)", "function allowance(address,address) view returns (uint256)", "function MINTER() view returns (address)", "function mint(address,uint256)", "event Transfer(address indexed from, address indexed to, uint256 value)"])
const NFT = parseAbi(["function setApprovalForAll(address,bool)", "function isApprovedForAll(address,address) view returns (bool)", "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)"])
const FEED = parseAbi(["function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)"])
const RISK = parseAbi([
  "struct Market { bytes32 pool; address spoke; address vaultToken; address lpOracle; uint256 reserveId; uint256 priceReserveId0; uint256 priceReserveId1; int24 bandLower; int24 bandUpper; uint16 ltvBps; uint8 unitDecimals; uint8 kind; bool active; }",
  "struct PoolMarkets { uint256 fullRange; uint256 customRange; }",
  "function getMarket(uint256) view returns (Market)", "function marketsOf(bytes32) view returns (PoolMarkets)", "function routeOf(bytes32,int24,int24) view returns (uint256)",
])
const V3_POOL = parseAbi(["function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 a, uint16 b, uint16 c, uint8 d, bool e)", "function liquidity() view returns (uint128)", "function fee() view returns (uint24)", "function tickSpacing() view returns (int24)"])
const V2_PAIR = parseAbi(["function getReserves() view returns (uint112, uint112, uint32)"])
const STATE_VIEW = parseAbi(["function getSlot0(bytes32) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)", "function getLiquidity(bytes32) view returns (uint128)"])
const NFPM = parseAbi([
  "struct MintParams { address token0; address token1; uint24 fee; int24 tickLower; int24 tickUpper; uint256 amount0Desired; uint256 amount1Desired; uint256 amount0Min; uint256 amount1Min; address recipient; uint256 deadline; }",
  "function mint(MintParams params) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)",
])
const POSM = parseAbi(["function modifyLiquidities(bytes unlockData, uint256 deadline) payable"])
const V2_ROUTER = parseAbi([
  "function addLiquidity(address,address,uint256,uint256,uint256,uint256,address,uint256) returns (uint256,uint256,uint256)",
  "function swapExactTokensForTokens(uint256,uint256,address[],address,uint256) returns (uint256[])",
])
const V2_POSITIONS = parseAbi(["function wrap(address pair, uint256 amount, address to) returns (uint256)"])
const PERMIT2 = parseAbi(["function approve(address token, address spender, uint160 amount, uint48 expiration)", "function allowance(address,address,address) view returns (uint160 amount, uint48 expiration, uint48 nonce)"])
const UR = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"])
const ROUTER = parseAbi([
  "struct TokenPermissions { address token; uint256 amount; }", "struct PermitBatchTransferFrom { TokenPermissions[] permitted; uint256 nonce; uint256 deadline; }",
  "struct TokenPermit { address token; uint256 value; uint256 deadline; uint8 v; bytes32 r; bytes32 s; }",
  "struct Pull { PermitBatchTransferFrom permit2; bytes signature; TokenPermit[] permits; }",
  "struct NftPermit { address manager; uint256 deadline; uint256 nonce; bytes signature; }",
  "function pledge(address adapter, bytes32 positionKey, NftPermit nft, uint256 feeReserveId, uint256 fee, Pull pull) returns (uint256 marketId, uint128 credit)",
  "function borrow(address adapter, uint256 marketId, uint256 reserveId, uint256 amount, uint256 fee) returns (uint256)",
])
const ADAPTER = parseAbi(["function accountOf(address,uint256) view returns (address)"])
const SPOKE = parseAbi([
  "struct Data { uint256 riskPremium; uint256 avgCollateralFactor; uint256 healthFactor; uint256 totalCollateralValue; uint256 totalDebtValueRay; uint256 activeCollateralCount; uint256 borrowCount; }",
  "struct Reserve { address underlying; address hub; uint16 assetId; uint8 decimals; uint24 collateralRisk; uint8 flags; uint32 dynamicConfigKey; }",
  "struct Config { uint24 collateralRisk; bool paused; bool frozen; bool borrowable; bool receiveSharesEnabled; }",
  "function getUserAccountData(address) view returns (Data)", "function getUserSuppliedAssets(uint256,address) view returns (uint256)",
  "function getReserve(uint256) view returns (Reserve)", "function getReserveConfig(uint256) view returns (Config)",
])
const HUB = parseAbi([
  "struct Slice { uint40 addCap; uint40 drawCap; uint24 riskPremiumThreshold; bool active; bool halted; }",
  "function getSpokeConfig(uint256,address) view returns (Slice)", "function getSpokeAddedAssets(uint256,address) view returns (uint256)", "function getSpokeTotalOwed(uint256,address) view returns (uint256)",
  "function getAddedAssets(uint256) view returns (uint256)", "function getAssetTotalOwed(uint256) view returns (uint256)", "function getAssetDrawnRate(uint256) view returns (uint256)",
])
const KEY = { type: "tuple", components: [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }] }
const NO_PULL = { permit2: { permitted: [], nonce: 0n, deadline: 0n }, signature: "0x", permits: [] }
const NO_PERMIT = { manager: zeroAddress, deadline: 0n, nonce: 0n, signature: "0x" }
const MAX160 = (1n << 160n) - 1n
const MAX48 = 2 ** 48 - 1
const Q96 = 1n << 96n

// ─── Deployment ───

const file = (n) => JSON.parse(fs.readFileSync(path.join(DIR, n), "utf8"))
const manifest = file("manifest.json")
const avana = file("avana.json")
const borrowRouter = getAddress(file("routers.json").borrowRouter)
const ext = (group, name) => getAddress(manifest.external.find((e) => e.group === group && e.name === name)?.address ?? fail(`the manifest has no ${group} ${name}`))
const at = {
  npm: ext("uniswap-v3", "NonfungiblePositionManager"), posm: ext("uniswap-v4", "PositionManager"), stateView: ext("uniswap-v4", "StateView"), permit2: ext("uniswap-v4", "Permit2"),
  ur: ext("uniswap-v4", "UniversalRouter"), v2Router: ext("uniswap-v2", "UniswapV2Router02"), v2Positions: ext("uniswap-v2", "UniswapV2Positions"),
}
const stacks = new Map(avana.integrationIds.map((id, i) => [Number(id), { risk: getAddress(avana.riskModules[i]), adapter: getAddress(avana.aaveAdapters[i]), vault: getAddress(avana.lpVaults[i]), kind: avana.integrationKinds[i] }]))
const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args })
const eq = (a, b) => a.toLowerCase() === b.toLowerCase()

const tokens = new Map()
await Promise.all(manifest.external.filter((x) => x.group === "token").map(async (e) => {
  const address = getAddress(e.address)
  const [decimals, round] = await Promise.all([read(address, ERC20, "decimals"), read(ext("feed", `${e.name} / USD (primary)`), FEED, "latestRoundData")])
  tokens.set(address.toLowerCase(), { address, symbol: e.name, decimals, usd: Number(round[1]) / 1e8 })
}))
const token = (a) => tokens.get(a.toLowerCase()) ?? fail(`unknown token ${a}`)
const units = (t, usd) => parseUnits((usd / t.usd).toFixed(Math.min(t.decimals, 8)), t.decimals)
const inUsd = (t, amount) => Number(formatUnits(amount, t.decimals)) * t.usd

/** A fixed number in [0, 1) per name, so every run plans the same sizes. */
function share(name) {
  let h = 2166136261
  for (const c of name) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  h = Math.imul(h ^ (h >>> 15), 2246822507)
  return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32
}

// ─── Pools and markets, from the chain ───

const seen = new Map()
for (const m of manifest.markets) if (!seen.has(m.pool)) seen.set(m.pool, m)
const names = new Set([...seen.values()].map((m) => m.name))
for (const n of only ?? []) if (!names.has(n)) fail(`--only: no pool ${n}`)
const v4Pools = new Map(manifest.pools.filter((p) => p.poolId).map((p) => [p.poolId.toLowerCase(), p]))

async function poolState(p) {
  if (p.venue === "uniswap-v4") {
    const [slot, liquidity] = await Promise.all([read(at.stateView, STATE_VIEW, "getSlot0", [p.id]), read(at.stateView, STATE_VIEW, "getLiquidity", [p.id])])
    return { sqrtP: slot[0], liquidity }
  }
  if (p.venue === "uniswap-v3") {
    const [slot, liquidity] = await Promise.all([read(p.address, V3_POOL, "slot0"), read(p.address, V3_POOL, "liquidity")])
    return { sqrtP: slot[0], liquidity }
  }
  const [r0, r1] = await read(p.address, V2_PAIR, "getReserves")
  if (r0 === 0n || r1 === 0n) return { sqrtP: 0n, liquidity: 0n }
  return { sqrtP: BigInt(Math.floor(Math.sqrt(Number(r1) / Number(r0)) * 2 ** 96)), liquidity: BigInt(Math.floor(Math.sqrt(Number(r0) * Number(r1)))) }
}

const isUsd = (t) => /USD|DAI|GHO/.test(t.symbol)
const pools = await Promise.all([...seen.values()].filter((m) => !only || only.includes(m.name)).map(async (m) => {
  const stack = stacks.get(m.integrationId)
  const address = getAddress(`0x${m.pool.slice(-40)}`)
  const [t0, t1] = m.tokens.map(token)
  const p = { id: m.pool, address, name: m.name, venue: stack.kind, stack, t0, t1, stable: isUsd(t0) && isUsd(t1) }
  if (p.venue === "uniswap-v4") {
    const k = v4Pools.get(m.pool.toLowerCase()) ?? fail(`${m.name}: no pool key in the manifest`)
    p.key = [getAddress(k.currency0), getAddress(k.currency1), Number(k.fee), Number(k.tickSpacing), getAddress(k.hooks ?? zeroAddress)]
    p.spacing = p.key[3]
  } else if (p.venue === "uniswap-v3") [p.fee, p.spacing] = await Promise.all([read(address, V3_POOL, "fee"), read(address, V3_POOL, "tickSpacing")])
  p.state = await poolState(p)
  return p
}))

const debts = new Map()
for (const { d, config, reserve } of await Promise.all(manifest.debtReserves.map(async (d) => {
  const args = [BigInt(d.debtReserveId)]
  const [config, reserve] = await Promise.all([read(d.spoke, SPOKE, "getReserveConfig", args), read(d.spoke, SPOKE, "getReserve", args)])
  return { d, config, reserve }
}))) {
  const spoke = getAddress(d.spoke)
  if (config.borrowable && !config.paused && !config.frozen) debts.set(spoke, [...(debts.get(spoke) ?? []), { id: BigInt(d.debtReserveId), token: token(d.asset), hub: reserve.hub, assetId: BigInt(reserve.assetId) }])
}

const sqrtAt = (tick) => BigInt(Math.floor(Math.sqrt(Math.pow(1.0001, tick)) * 2 ** 96))
const tickOf = (s) => Math.floor(Math.log((Number(s) / 2 ** 96) ** 2) / Math.log(1.0001))

/** Ticks inside the market's band around the pool price: the whole band, or up to a quarter less on each side. */
function ticksFor(p, market, full) {
  const up = (t) => Math.ceil(t / p.spacing) * p.spacing
  const down = (t) => Math.floor(t / p.spacing) * p.spacing
  if (full) return [up(-887272), down(887272)]
  const inset = Math.floor(((market.bandUpper - market.bandLower) / 2) * 0.25 * share(`${p.name}:inset`))
  const now = tickOf(p.state.sqrtP)
  const ticks = [up(market.bandLower + inset), down(market.bandUpper - inset)]
  return now > ticks[0] && now < ticks[1] ? ticks : [up(market.bandLower), down(market.bandUpper)]
}

const plans = []
const notes = []
await Promise.all(pools.map(async (p) => {
  if (p.state.sqrtP === 0n) return notes.push(`${p.name}: the pool has no price, skipped`)
  const pointers = await read(p.stack.risk, RISK, "marketsOf", [p.id])
  await Promise.all([[false, pointers.customRange], [true, pointers.fullRange]].map(async ([full, marketId]) => {
    if (marketId === 0n || (!full && p.venue === "uniswap-v2")) return
    const market = await read(p.stack.risk, RISK, "getMarket", [marketId])
    if (!market.active) return notes.push(`${p.name}: market ${marketId} is not active, skipped`)
    const ticks = p.venue === "uniswap-v2" ? null : ticksFor(p, market, full)
    if (ticks) {
      if ((await read(p.stack.risk, RISK, "routeOf", [p.id, ...ticks])) !== marketId) return notes.push(`${p.name}: ticks ${ticks} do not route to market ${marketId}, skipped`)
      const now = tickOf(p.state.sqrtP)
      if (now <= ticks[0] || now >= ticks[1]) return notes.push(`${p.name}: the price (tick ${now}) is outside the band [${market.bandLower}, ${market.bandUpper}], skipped`)
    }
    const spoke = getAddress(market.spoke)
    const key = `${p.name}:${full ? "full" : "custom"}`
    const choices = debts.get(spoke) ?? []
    const [proxy, reserve] = await Promise.all([read(p.stack.adapter, ADAPTER, "accountOf", [me, marketId]), read(spoke, SPOKE, "getReserve", [market.reserveId])])
    const pledged = proxy === zeroAddress ? 0n : await read(spoke, SPOKE, "getUserSuppliedAssets", [market.reserveId, proxy])
    const slot = [BigInt(reserve.assetId), spoke]
    const [slice, added] = await Promise.all([read(reserve.hub, HUB, "getSpokeConfig", slot), read(reserve.hub, HUB, "getSpokeAddedAssets", slot)])
    const room = Number(slice.addCap) - Number(formatUnits(added, reserve.decimals))
    // At most a quarter of what the market can still take, so users keep room.
    const usd = Math.min((70_000 + 350_000 * share(key)) * SIZE * (full ? 0.5 : 1), room / 4)
    plans.push({ p, full, marketId, market, spoke, ticks, key, usd, use: 0.25 + 0.45 * share(`${key}:use`), debt: choices[Math.floor(share(`${key}:debt`) * choices.length)], pledged, stateKey: `${p.stack.risk}:${marketId}` })
  }))
}))
plans.sort((a, b) => a.key.localeCompare(b.key))

// ─── State file ───

const stateFile = opt("state", path.join(DIR, `seed-${me.toLowerCase()}.json`))
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : { minted: {}, sent: {}, rounds: {} }
const save = () => fs.writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`)
const nftOf = { "uniswap-v3": at.npm, "uniswap-v4": at.posm, "uniswap-v2": at.v2Positions }
function mintedId(receipt, nft) {
  const log = parseEventLogs({ abi: NFT, logs: receipt.logs.filter((l) => eq(l.address, nft)), eventName: "Transfer" }).find((l) => eq(l.args.from, zeroAddress) && eq(l.args.to, me))
  return log ? String(log.args.tokenId) : undefined
}
/** Records a mint: its hash when sent, its token id when mined. */
const recorded = (x) => ({
  sent: (hash) => { state.sent[x.stateKey] = hash; save() },
  done: (receipt) => {
    delete state.sent[x.stateKey]
    const id = receipt.status === "success" ? mintedId(receipt, nftOf[x.p.venue]) : undefined
    if (id) state.minted[x.stateKey] = id
    save()
  },
})
// Mints that were sent but not recorded before the last run stopped.
for (const x of plans.filter((y) => state.sent[y.stateKey])) {
  const receipt = await pub.getTransactionReceipt({ hash: state.sent[x.stateKey] }).catch(() => null)
  if (receipt) recorded(x).done(receipt)
  else fail(`${x.key}: mint ${state.sent[x.stateKey]} is not mined; wait for it, or delete it from ${stateFile} if it was dropped`)
}

// ─── Amounts ───

function amountsFor(sqrtP, lower, upper, liquidity) {
  const [sa, sb] = [sqrtAt(lower), sqrtAt(upper)]
  const s = sqrtP < sa ? sa : sqrtP > sb ? sb : sqrtP
  return [(liquidity * Q96 * (sb - s)) / (s * sb), (liquidity * (s - sa)) / Q96]
}
/** Both token amounts of a position worth `usd` at the pool price, and its liquidity (0 on v2, where the router decides). */
function size({ p, ticks, usd }) {
  if (!ticks) {
    const price = (Number(p.state.sqrtP) / 2 ** 96) ** 2
    const a0 = units(p.t0, usd / 2)
    return { a0, a1: BigInt(Math.floor(Number(a0) * price)), liquidity: 0n }
  }
  const probe = 10n ** 24n
  const [q0, q1] = amountsFor(p.state.sqrtP, ...ticks, probe)
  const liquidity = BigInt(Math.floor((Number(probe) * usd) / (inUsd(p.t0, q0) + inUsd(p.t1, q1))))
  const [a0, a1] = amountsFor(p.state.sqrtP, ...ticks, liquidity)
  return { a0, a1, liquidity }
}
const TRADE_USD = 40_000
/** Exact input that moves the pool price by a small step, at most $40k. */
function tradeSize(p, zeroForOne) {
  const f = p.stable ? 0.0002 : 0.002
  const [L, s] = [Number(p.state.liquidity), Number(p.state.sqrtP) / 2 ** 96]
  const raw = BigInt(Math.floor(zeroForOne ? (L * f) / (2 * s) : (L * s * f) / 2))
  const cap = units(zeroForOne ? p.t0 : p.t1, TRADE_USD)
  return raw < cap ? raw : cap
}

const need = new Map()
const spenders = new Map()
const uses = (t, spender) => spenders.set(`${t.address}:${spender}`, { t, spender })
const counts = (t, amount) => need.set(t, (need.get(t) ?? 0n) + amount)
const spenderOf = { "uniswap-v3": at.npm, "uniswap-v4": at.posm, "uniswap-v2": at.v2Router }
for (const x of plans) {
  x.amounts = size(x)
  x.toMint = x.pledged === 0n && !state.minted[x.stateKey]
  if (x.toMint) for (const [t, a] of [[x.p.t0, x.amounts.a0], [x.p.t1, x.amounts.a1]]) {
    counts(t, (a * 102n) / 100n + 1n)
    uses(t, spenderOf[x.p.venue])
  }
}
const trades = flag("no-swaps") ? [] : pools.filter((p) => p.state.sqrtP > 0n && (state.rounds[p.id] ?? 0) < ROUNDS)
for (const p of trades) for (const t of [p.t0, p.t1]) uses(t, p.venue === "uniswap-v2" ? at.v2Router : at.ur)
for (const p of trades) counts(share(`${p.name}:${state.rounds[p.id] ?? 0}`) < 0.5 ? p.t0 : p.t1, units(share(`${p.name}:${state.rounds[p.id] ?? 0}`) < 0.5 ? p.t0 : p.t1, TRADE_USD))

// ─── Plan ───

const hubAssets = new Map([...debts.values()].flat().map((d) => [d.token.symbol, d]))
async function printHub(title) {
  console.log(`\n${title}`)
  for (const d of hubAssets.values()) {
    const [supplied, owed, rate] = await Promise.all([read(d.hub, HUB, "getAddedAssets", [d.assetId]), read(d.hub, HUB, "getAssetTotalOwed", [d.assetId]), read(d.hub, HUB, "getAssetDrawnRate", [d.assetId])])
    const [s, o] = [supplied, owed].map((v) => Number(formatUnits(v, d.token.decimals)))
    console.log(`  ${d.token.symbol.padEnd(5)} supplied ${s.toFixed(0)}, borrowed ${o.toFixed(0)}, utilization ${((o / s) * 100).toFixed(2)}%, borrow rate ${(Number(rate) / 1e25).toFixed(2)}%`)
  }
}
const toMint = plans.filter((x) => x.toMint).length
console.log(`Seed Sepolia markets from ${me} (${FORK ? "anvil fork" : SEND ? "sending" : "dry run"})`)
console.log(`${pools.length} pools, ${plans.length} markets: ${plans.filter((x) => x.pledged > 0n).length} pledged already, ${toMint} LPs to mint; ${trades.length} pools to trade; ${formatEther(await pub.getBalance({ address: me }))} ETH`)
console.table(plans.map((x) => ({
  market: x.key, id: Number(x.marketId), range: x.ticks ? `[${x.ticks}]` : "v2", usd: Math.round(x.usd), "limit used": `${(x.use * 100).toFixed(0)}%`, loan: x.debt?.token.symbol ?? "-",
  state: x.pledged > 0n ? "pledged" : state.minted[x.stateKey] ? "minted" : "to do",
})))
for (const n of notes) console.log(`  ${n}`)
await printHub("Hub assets now")

const short = []
for (const [t, amount] of need) {
  const held = await read(t.address, ERC20, "balanceOf", [me])
  if (held < amount) short.push({ t, amount: ((amount - held) * 105n) / 100n })
}
// Gas of one market (mint, pledge, loan), of a trade both ways and of an approval, measured on a fork and rounded up.
const gasGuess = BigInt(toMint) * 1_900_000n + BigInt(trades.length * ROUNDS) * 330_000n + BigInt(spenders.size) * 55_000n
console.log(`\nAbout ${toMint * 3 + spenders.size + trades.length * 2 * ROUNDS} transactions and ${(Number(gasGuess) / 1e6).toFixed(0)}M gas: ${formatEther(gasGuess * 10n ** 9n)} ETH at 1 gwei (gas price now ${formatGwei(await pub.getGasPrice())} gwei)`)
if (short.length && !FORK) {
  console.log("\nTest tokens the wallet still needs. The deployer (their only minter) runs, with its own keystore:")
  for (const s of short) console.log(`  cast send ${s.t.address} "mint(address,uint256)" ${me} ${s.amount} --rpc-url "$SEED_RPC_URL" --account <deployer keystore>   # ${Math.ceil(Number(formatUnits(s.amount, s.t.decimals)))} ${s.t.symbol}`)
}
if (!SEND) {
  console.log("\nDry run: nothing sent.")
  process.exit(0)
}

// ─── Sending ───

if (short.length && !FORK) fail("the wallet lacks test tokens; run the mints above first")
const wallet = createWalletClient({ account: account ?? me, chain: sepolia, transport })
if (FORK) {
  await pub.request({ method: "anvil_impersonateAccount", params: [me] })
  await pub.request({ method: "anvil_setBalance", params: [me, toHex(10n ** 20n)] })
  for (const s of short) {
    const minter = await read(s.t.address, ERC20, "MINTER")
    await pub.request({ method: "anvil_impersonateAccount", params: [minter] })
    const hash = await wallet.sendTransaction({ account: minter, to: s.t.address, data: encodeFunctionData({ abi: ERC20, functionName: "mint", args: [me, s.amount] }) })
    await pub.waitForTransactionReceipt({ hash })
  }
}
let nonce = await pub.getTransactionCount({ address: me, blockTag: "pending" })
const spent = new Map()
let failures = 0
const TIP = parseGwei("0.01")
/** Sends independent calls, up to 24 at a time; one that would revert is reported and left out. */
async function sendAll(phase, calls) {
  let ok = 0
  for (let i = 0; i < calls.length; i += 24) {
    const batch = calls.slice(i, i + 24)
    const gas = await Promise.all(batch.map((c) => pub.estimateGas({ account: me, to: c.to, data: c.data }).catch((e) => {
      console.log(`  skipped ${phase} ${c.label}: ${clean(e)}`)
      failures++
      return null
    })))
    const base = (await pub.getBlock()).baseFeePerGas ?? 0n
    if (base + TIP > MAX_FEE) fail(`gas is ${formatGwei(base)} gwei, over --max-gwei; run again later`)
    const maxFeePerGas = base * 2n + TIP < MAX_FEE ? base * 2n + TIP : MAX_FEE
    const out = []
    for (const [k, c] of batch.entries()) {
      if (gas[k] === null) continue
      const hash = await wallet.sendTransaction({ to: c.to, data: c.data, gas: (gas[k] * 13n) / 10n, nonce, maxFeePerGas, maxPriorityFeePerGas: TIP })
      nonce++
      c.sent?.(hash)
      out.push([c, hash])
    }
    for (const [c, hash] of out) {
      const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 600_000 })
      spent.set(phase, (spent.get(phase) ?? 0n) + receipt.gasUsed)
      if (receipt.status === "success") ok++
      else { failures++; console.log(`  reverted ${phase} ${c.label} ${hash}`) }
      c.done?.(receipt)
    }
  }
  if (calls.length) console.log(`${phase}: ${ok} of ${calls.length} sent, ${spent.get(phase) ?? 0n} gas`)
}
const now = async () => (await pub.getBlock()).timestamp
const soon = async () => (await now()) + 7_200n

// 1. Approvals: tokens to the managers and routers, position NFTs to the LPVaults.
const approvals = []
const permits = []
const seenApproval = new Set()
const ENOUGH = 1n << 128n
async function approve(tokenAddress, spender, label) {
  if (seenApproval.has(`${tokenAddress}:${spender}`)) return
  seenApproval.add(`${tokenAddress}:${spender}`)
  if ((await read(tokenAddress, ERC20, "allowance", [me, spender])) < ENOUGH) approvals.push({ label, to: tokenAddress, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [spender, maxUint256] }) })
}
for (const { t, spender } of spenders.values()) {
  if (spender !== at.posm && spender !== at.ur) { await approve(t.address, spender, t.symbol); continue }
  await approve(t.address, at.permit2, t.symbol)
  const [amount, expiration] = await read(at.permit2, PERMIT2, "allowance", [me, t.address, spender])
  if (amount < ENOUGH || BigInt(expiration) < (await now()) + 86_400n) permits.push({ label: `${t.symbol} Permit2`, to: at.permit2, data: encodeFunctionData({ abi: PERMIT2, functionName: "approve", args: [t.address, spender, MAX160, MAX48] }) })
}
for (const p of new Map(plans.map((x) => [x.p.stack.vault, x.p])).values()) {
  const nft = nftOf[p.venue]
  if (!(await read(nft, NFT, "isApprovedForAll", [me, p.stack.vault]))) approvals.push({ label: `${p.venue} positions`, to: nft, data: encodeFunctionData({ abi: NFT, functionName: "setApprovalForAll", args: [p.stack.vault, true] }) })
}
for (const x of plans.filter((y) => y.p.venue === "uniswap-v2" && y.pledged === 0n)) await approve(x.p.address, at.v2Positions, `${x.key} LP`)
await sendAll("approve", [...approvals, ...permits])

// 2. LPs. The price may move after the plan: v4 takes a liquidity, so its token limits have 2 % of room.
const deadline = await soon()
await sendAll("mint", plans.filter((x) => x.toMint).map((x) => {
  const { p, ticks, amounts: { a0, a1, liquidity } } = x
  const [max0, max1] = [(a0 * 102n) / 100n + 1n, (a1 * 102n) / 100n + 1n]
  if (p.venue === "uniswap-v2") return { label: x.key, to: at.v2Router, data: encodeFunctionData({ abi: V2_ROUTER, functionName: "addLiquidity", args: [p.t0.address, p.t1.address, a0, max1, 0n, 0n, me, deadline] }) }
  if (p.venue === "uniswap-v3") return {
    label: x.key, ...recorded(x), to: at.npm,
    data: encodeFunctionData({ abi: NFPM, functionName: "mint", args: [{ token0: p.t0.address, token1: p.t1.address, fee: p.fee, tickLower: ticks[0], tickUpper: ticks[1], amount0Desired: a0, amount1Desired: a1, amount0Min: 0n, amount1Min: 0n, recipient: me, deadline }] }),
  }
  const params = encodeAbiParameters([KEY, { type: "int24" }, { type: "int24" }, { type: "uint256" }, { type: "uint128" }, { type: "uint128" }, { type: "address" }, { type: "bytes" }], [p.key, ...ticks, liquidity, max0, max1, me, "0x"])
  const pair = encodeAbiParameters([{ type: "address" }, { type: "address" }], [p.key[0], p.key[1]])
  const unlock = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [encodePacked(["uint8", "uint8"], [0x02, 0x0d]), [params, pair]])
  return { label: x.key, ...recorded(x), to: at.posm, data: encodeFunctionData({ abi: POSM, functionName: "modifyLiquidities", args: [unlock, deadline] }) }
}))
const wraps = []
for (const x of plans.filter((y) => y.p.venue === "uniswap-v2" && y.pledged === 0n && !state.minted[y.stateKey])) {
  const held = await read(x.p.address, ERC20, "balanceOf", [me])
  if (held > 0n) wraps.push({ label: x.key, ...recorded(x), to: at.v2Positions, data: encodeFunctionData({ abi: V2_POSITIONS, functionName: "wrap", args: [x.p.address, held, me] }) })
}
await sendAll("wrap", wraps)

// 3. Pledges.
await sendAll("pledge", plans.filter((x) => x.pledged === 0n && state.minted[x.stateKey]).map((x) => ({
  label: x.key, to: borrowRouter,
  data: encodeFunctionData({ abi: ROUTER, functionName: "pledge", args: [x.p.stack.adapter, toHex(BigInt(state.minted[x.stateKey]), { size: 32 }), NO_PERMIT, x.debt?.id ?? 0n, 0n, NO_PULL] }),
  done: (receipt) => { if (receipt.status === "success") { delete state.minted[x.stateKey]; save() } },
})))

// 4. Loans, up to each market's share of its borrow limit, within 80 % of what the Spoke may still draw.
async function accountOf(x) {
  const proxy = await read(x.p.stack.adapter, ADAPTER, "accountOf", [me, x.marketId])
  if (proxy === zeroAddress) return null
  const d = await read(x.spoke, SPOKE, "getUserAccountData", [proxy])
  // Aave V4 values: USD with 26 decimals, debt with a ray on top; the factor and the health factor are wads.
  const collateral = Number(d.totalCollateralValue) / 1e26
  return { collateral, debt: Number(d.totalDebtValueRay / 10n ** 27n) / 1e26, limit: collateral * (Number(d.avgCollateralFactor) / 1e18), health: Number(d.healthFactor) / 1e18 }
}
if (!flag("no-borrow")) {
  const room = new Map()
  const loans = []
  for (const x of plans) {
    const a = x.debt && (await accountOf(x))
    if (!a || a.collateral === 0) continue
    const slot = `${x.spoke}:${x.debt.id}`
    if (!room.has(slot)) {
      const [slice, owed] = await Promise.all([read(x.debt.hub, HUB, "getSpokeConfig", [x.debt.assetId, x.spoke]), read(x.debt.hub, HUB, "getSpokeTotalOwed", [x.debt.assetId, x.spoke])])
      room.set(slot, (Number(slice.drawCap) - Number(formatUnits(owed, x.debt.token.decimals))) * 0.8)
    }
    const usd = Math.min(a.limit * x.use - a.debt, room.get(slot))
    if (usd < Math.max(50, a.limit * x.use * 0.05)) continue
    room.set(slot, room.get(slot) - usd)
    loans.push({ label: `${x.key} ${Math.round(usd)} ${x.debt.token.symbol}`, to: borrowRouter, data: encodeFunctionData({ abi: ROUTER, functionName: "borrow", args: [x.p.stack.adapter, x.marketId, x.debt.id, units(x.debt.token, usd), 0n] }) })
  }
  await sendAll("borrow", loans)
}

// 5. Swaps: every pool one way, then what came out back again, so prices end where they were.
function swapCall(p, zeroForOne, amountIn, until) {
  const [tin, tout] = zeroForOne ? [p.t0, p.t1] : [p.t1, p.t0]
  const price = (Number(p.state.sqrtP) / 2 ** 96) ** 2
  const least = BigInt(Math.floor(Number(amountIn) * (zeroForOne ? price : 1 / price) * 0.97))
  if (p.venue === "uniswap-v2") return { to: at.v2Router, data: encodeFunctionData({ abi: V2_ROUTER, functionName: "swapExactTokensForTokens", args: [amountIn, least, [tin.address, tout.address], me, until] }) }
  if (p.venue === "uniswap-v3") {
    const input = encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "bytes" }, { type: "bool" }], [me, amountIn, least, encodePacked(["address", "uint24", "address"], [tin.address, p.fee, tout.address]), true])
    return { to: at.ur, data: encodeFunctionData({ abi: UR, functionName: "execute", args: ["0x00", [input], until] }) }
  }
  const hop = encodeAbiParameters(
    [{ type: "tuple", components: [{ type: "address" }, { type: "tuple[]", components: [{ type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }, { type: "bytes" }] }, { type: "uint128" }, { type: "uint128" }] }],
    [[tin.address, [[tout.address, p.key[2], p.key[3], p.key[4], "0x"]], amountIn, least]],
  )
  const amount = (t, a) => encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [t.address, a])
  const input = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], ["0x070c0f", [hop, amount(tin, amountIn), amount(tout, least)]])
  return { to: at.ur, data: encodeFunctionData({ abi: UR, functionName: "execute", args: ["0x10", [input], until] }) }
}
let traded = 0
for (let round = 0; round < ROUNDS; round++) {
  const todo = trades.filter((p) => (state.rounds[p.id] ?? 0) <= round)
  if (!todo.length) continue
  const until = await soon()
  await Promise.all(todo.map(async (p) => { p.state = await poolState(p) }))
  const back = []
  await sendAll("swap", todo.filter((p) => p.state.liquidity > 0n).map((p) => {
    const zeroForOne = share(`${p.name}:${round}`) < 0.5
    const amountIn = tradeSize(p, zeroForOne)
    const [tin, tout] = zeroForOne ? [p.t0, p.t1] : [p.t1, p.t0]
    return {
      label: p.name, ...swapCall(p, zeroForOne, amountIn, until),
      done: (receipt) => {
        const got = parseEventLogs({ abi: ERC20, logs: receipt.logs.filter((l) => eq(l.address, tout.address)), eventName: "Transfer" }).filter((l) => eq(l.args.to, me)).reduce((n, l) => n + l.args.value, 0n)
        if (got === 0n) return
        traded += 2 * inUsd(tin, amountIn)
        back.push({ label: `${p.name} back`, ...swapCall(p, !zeroForOne, got, until), done: (r) => { if (r.status === "success") { state.rounds[p.id] = round + 1; save() } } })
      },
    }
  }))
  await sendAll("swap back", back)
}

// ─── Result ───

const results = []
for (const x of plans) {
  const a = await accountOf(x)
  if (a) results.push({ market: x.key, id: Number(x.marketId), collateral: Math.round(a.collateral), debt: Math.round(a.debt), "limit used": `${((a.debt / a.limit) * 100).toFixed(1)}%`, health: a.debt > 0 ? a.health.toFixed(2) : "-" })
}
console.log("\nThe wallet's markets")
console.table(results)
console.log(`pledged $${results.reduce((n, r) => n + r.collateral, 0)}, borrowed $${results.reduce((n, r) => n + r.debt, 0)}, traded $${Math.round(traded)}`)
await printHub("Hub assets after")
console.log(`\ngas: ${[...spent].map(([k, g]) => `${k} ${g}`).join(", ") || "none, nothing to send"}; ${failures} failed`)
if (failures) process.exitCode = 1

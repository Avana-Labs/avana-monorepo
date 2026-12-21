#!/usr/bin/env node
/**
 * The faucet wallet's token stock: what it holds of each test token, what N grants need, and the deployer's mint
 * commands that fill it. The faucet (app/lib/faucet/supply.ts) transfers from this stock every token it is not the
 * minter of, so the deployer (the test tokens' only minter, TestToken.MINTER, fixed at deploy) never gives its key to the
 * app: it mints a stock to a fresh faucet wallet once, and again when this script says it runs low.
 *
 * Read-only: it signs nothing. It prints `cast send` lines for the deployer to run with its own keystore.
 *
 *   node scripts/faucet-stock.mjs --manifest <release manifest.json> --wallet <faucet wallet address> [--grants 1000]
 *
 * The RPC is FAUCET_RPC_URL (or --rpc). A grant needs each token's wallet line (GRANT_TOKENS: whole tokens, or USD at
 * the token's "<SYMBOL> / USD (primary)" feed price today), its share of the LPs at that price (LP_USD_EACH in each LP
 * that has the token, app/lib/faucet/lp-mint.ts) and, for GHO and USDC, the Umbrella stake (app/lib/faucet/stake.ts).
 * Only the grant's tokens are stocked: they are every test token of the world.
 */
import fs from "node:fs"
import process from "node:process"
import { pathToFileURL } from "node:url"
import { createPublicClient, formatUnits, getAddress, http, parseAbi, parseUnits } from "viem"

/** The wallet lines of a grant (app/lib/faucet/grants.ts GRANT_TOKENS.ethereum; a unit test keeps them equal). */
export const WALLET_LINES = {
  WETH: { amount: "5" },
  USDC: { amount: "25000" },
  USDT: { amount: "15000" },
  GHO: { amount: "20000" },
  WBTC: { amount: "0.19230769" },
  LINK: { amount: "694.4444" },
  AAVE: { amount: "119.047619" },
  DAI: { usd: 12_500 },
  USDe: { usd: 12_500 },
  USDS: { usd: 12_500 },
  UNI: { usd: 12_500 },
  cbETH: { usd: 12_500 },
  wstETH: { usd: 12_500 },
  rETH: { usd: 12_500 },
  cbBTC: { usd: 12_500 },
  tBTC: { usd: 12_500 },
}
export const LP_USD_EACH = 1_000
/** Every wallet stakes one of the assets Umbrella takes; each is stocked as if all wallets took it. */
export const STAKE = { symbols: ["GHO", "USDC"], amount: "500" }

/**
 * The LPs one grant can hold of each token: a wallet gets about half of a Borrow section's pairs
 * (app/lib/faucet/held-set.ts), one LP per pair and Spoke, so half of the pairs that have the token, rounded up.
 */
export function lpLinesOf(markets, symbolOf) {
  const pairs = new Map()
  for (const market of markets) {
    const symbols = market.tokens.map((token) => symbolOf(token)).filter(Boolean)
    if (symbols.length !== 2) continue
    pairs.set(`${String(market.spoke).toLowerCase()}:${[...symbols].sort().join("/")}`, symbols)
  }
  const count = {}
  for (const symbols of pairs.values()) for (const symbol of symbols) count[symbol] = (count[symbol] ?? 0) + 1
  return Object.fromEntries(Object.entries(count).map(([symbol, n]) => [symbol, Math.ceil(n / 2)]))
}

/** Token units of `usd` dollars at `price` (8 decimals). */
const unitsOf = (usd, decimals, price) => (BigInt(Math.round(usd * 100)) * 10n ** BigInt(decimals) * 10n ** 8n) / (price * 100n)

/**
 * One row per token: the units one grant needs (its wallet line, the USD of `lpLines` LPs at `price`, 8 decimals, when
 * it has one, and the stake) and what the faucet wallet must be sent to cover `grants` grants. `held` and the result are in token units.
 * A token with no wallet line needs nothing; a USD line needs a price.
 */
export function stockRow({ symbol, decimals, price, held, grants, lpLines }) {
  const line = WALLET_LINES[symbol]
  if (line === undefined) return { symbol, perGrant: 0n, target: 0n, held, send: 0n }
  const priced = price !== undefined && price > 0n
  if (line.usd !== undefined && !priced) throw new Error(`${symbol}: its wallet line is in USD and it has no primary USD feed`)
  let perGrant = line.amount !== undefined ? parseUnits(line.amount, decimals) : unitsOf(line.usd, decimals, price)
  if (priced) perGrant += unitsOf(lpLines * LP_USD_EACH, decimals, price)
  if (STAKE.symbols.includes(symbol)) perGrant += parseUnits(STAKE.amount, decimals)
  const target = perGrant * BigInt(grants)
  return { symbol, perGrant, target, held, send: target > held ? target - held : 0n }
}

const TOKEN = parseAbi([
  "function MINTER() view returns (address)",
  "function decimals() view returns (uint8)",
  "function balanceOf(address) view returns (uint256)",
])
const FEED = parseAbi(["function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)"])

function args(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith("--") || argv[i + 1] === undefined) throw new Error(`expected --name value pairs, got ${argv[i]}`)
    out[argv[i].slice(2)] = argv[i + 1]
  }
  return out
}

async function main() {
  const a = args(process.argv.slice(2))
  const rpcUrl = a.rpc ?? process.env.FAUCET_RPC_URL
  if (!a.manifest || !a.wallet || !rpcUrl) {
    throw new Error("usage: faucet-stock.mjs --manifest <manifest.json> --wallet <faucet wallet> [--grants N] (RPC: FAUCET_RPC_URL or --rpc)")
  }
  const grants = Number(a.grants ?? 1000)
  if (!Number.isInteger(grants) || grants < 1) throw new Error("--grants must be a whole number of grants")
  const wallet = getAddress(a.wallet)
  const manifest = JSON.parse(fs.readFileSync(a.manifest, "utf8"))
  const client = createPublicClient({ transport: http(rpcUrl) })
  const chainId = await client.getChainId()
  if (chainId !== manifest.chainId) throw new Error(`the RPC serves chain ${chainId}, the manifest chain ${manifest.chainId}`)
  const external = manifest.external ?? []
  const feedOf = (symbol) => external.find((e) => e.group === "feed" && e.name === `${symbol} / USD (primary)`)?.address
  const deployer = manifest.deployer ? getAddress(manifest.deployer) : undefined

  const symbolOf = (token) => external.find((e) => e.group === "token" && e.address.toLowerCase() === token.toLowerCase())?.name
  const lpLines = lpLinesOf(manifest.markets ?? [], symbolOf)

  const rows = []
  const commands = []
  for (const t of external.filter((e) => e.group === "token" && e.standIn)) {
    const token = getAddress(t.address)
    const minter = await client.readContract({ address: token, abi: TOKEN, functionName: "MINTER" }).catch(() => null)
    if (minter === null) continue
    const decimals = Number(await client.readContract({ address: token, abi: TOKEN, functionName: "decimals" }))
    const held = await client.readContract({ address: token, abi: TOKEN, functionName: "balanceOf", args: [wallet] })
    const feed = feedOf(t.name)
    const price = feed ? (await client.readContract({ address: getAddress(feed), abi: FEED, functionName: "latestRoundData" }))[1] : undefined
    const row = stockRow({ symbol: t.name, decimals, price, held, grants, lpLines: lpLines[t.name] ?? 0 })
    if (row.perGrant === 0n) continue
    const by = getAddress(minter)
    rows.push({
      token: t.name,
      LPs: lpLines[t.name] ?? 0,
      held: formatUnits(row.held, decimals),
      [`for ${grants} grants`]: formatUnits(row.target, decimals),
      send: formatUnits(row.send, decimals),
      minter: by === wallet ? "faucet wallet (mints itself)" : by === deployer ? "deployer" : by,
    })
    if (row.send > 0n && by !== wallet) commands.push(`cast send ${token} "mint(address,uint256)" ${wallet} ${row.send} --rpc-url $env:FAUCET_RPC_URL --keystore <the minter's keystore>  # ${t.name}`)
  }
  console.table(rows)
  if (commands.length === 0) {
    console.log("The stock covers them: nothing to send.")
    return
  }
  console.log(`\nRun as the minter (the deployer), each asks for its keystore password:\n\n${commands.join("\n")}`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}

/**
 * Builds a ready-to-use sandbox engine: either restores a visitor's session state, or seeds
 * the reference tables and runs the real onboarding claim so the sandbox wallet opens with
 * the same $1M starter portfolio the hosted sandbox gave the test wallet.
 */

// Each table's indexes, as schema.ts defines them (schema-indexes.test.ts keeps the two the same). Not schema.ts
// itself: its 52 KB ran in one task on every page (105 ms on a desktop) only to hand over these lists.
import indexes from "../schema-indexes.json"
import { MemoryDatabase } from "./db"
import { SandboxEngine, type ExternalResolver } from "./engine"

export const SANDBOX_WALLET = "0x0000000000000000000000000000000000000a11"

export type EngineSeed = {
  markets: Record<string, unknown>[]
  tokenPrices: Record<string, unknown>[]
}

export type PersistedState = ReturnType<MemoryDatabase["dumpTables"]> & { version: number }

// 4: five Spokes became Solana DEX Spokes (new market slugs); sessions saved before then reset.
// 5: the starter wallet holds an unpledged LP, the Umbrella lists GHO, USDC and USDT only, and GHO, ETH and AAVE
//    carry the app's token names; sessions saved before then reset.
// 6: the Aerodrome markets moved to Base (chain id 8453); sessions saved before then reset.
// 7: a starter pool is pledged in full or held in full, never half and half (it read as an LP counted twice); starter
//    deposits and stakes store the tokens they moved, for their receipts; sessions saved before then reset.
export const PERSIST_VERSION = 7

/**
 * Repairs, in place, what an older build saved, so a returning tab keeps its progress (no PERSIST_VERSION bump): WETH
 * quoted apart from ETH, and the Umbrella seed's balances at its reference prices (WETH at $1,934 a token). A repair
 * that fails leaves the session as it was saved.
 */
async function healRestoredSession(engine: SandboxEngine, wallet: string) {
  await engine.runMutation("prices:requoteAliases", {}).catch(() => undefined)
  await engine.runMutation("sandbox/umbrella:healSeedBalances", { wallet }).catch(() => undefined)
  // A position left below a health factor of 1.00 while the tab was closed is liquidated as the session opens.
  await engine.runMutation("sandbox/liquidations:liquidateUnhealthy", { wallet }).catch(() => undefined)
}

/** Quote rows stamped "now" so validated-price reads treat them as fresh until the live refresh. */
function freshPriceRows(seed: EngineSeed, now: number) {
  return seed.tokenPrices.map((row) => ({
    ...row,
    sourceUpdatedAt: now,
    fetchedAt: now,
    snapshotAt: now,
    status: "fresh",
    updatedAt: now,
  }))
}

export async function bootEngine(options: {
  seed: EngineSeed
  external?: ExternalResolver
  persisted?: PersistedState | null
  wallet?: string
  /** Runs after reference data is seeded and before the starter claim (e.g. load live prices). */
  beforeClaim?: (engine: SandboxEngine) => Promise<void>
  /** Runs between the boot's steps: the browser passes a yield to its main thread, so each step is a task of its own. */
  pause?: () => Promise<void>
}): Promise<SandboxEngine> {
  const wallet = (options.wallet ?? SANDBOX_WALLET).toLowerCase()
  const db = new MemoryDatabase(indexes)
  const engine = new SandboxEngine(db, wallet, options.external)
  const pause = options.pause ?? (() => Promise.resolve())

  if (options.persisted?.version === PERSIST_VERSION) {
    db.restoreTables(options.persisted)
    await pause()
    await healRestoredSession(engine, wallet)
    db.startTracking()
    return engine
  }

  await engine.runMutation("seed:upsertMarkets", { rows: options.seed.markets })
  await pause()
  await engine.runMutation("prices:upsertPrices", { rows: freshPriceRows(options.seed, Date.now()) })
  await pause()

  // Size the grant at the prices the screens will show, so a new wallet opens at exactly $1M.
  if (options.beforeClaim) await options.beforeClaim(engine)

  // The hosted onboarding flow, minus the screens: create the profile, then claim the grant.
  await engine.runMutation("sandbox/onboarding:startAnalysis", { wallet })
  await engine.runMutation("sandbox/onboarding:beginClaim", { wallet })
  await pause()
  const claim = await engine.runMutation("sandbox/onboarding:claim", { wallet })
  if (claim?.status !== "done") throw new Error(`Sandbox starter claim did not complete: ${JSON.stringify(claim)}`)
  await pause()
  await engine.runMutation("sandbox/umbrella:ensureTestWalletFixtures", { wallet })
  await pause()
  await engine.runMutation("sandbox/transactions:ensurePortfolioSnapshot", { wallet })
  await pause()

  db.startTracking()
  return engine
}

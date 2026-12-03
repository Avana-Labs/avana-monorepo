/**
 * Builds a ready-to-use sandbox engine: either restores a visitor's session state, or seeds
 * the reference tables and runs the real onboarding claim so the sandbox wallet opens with
 * the same $1M starter portfolio the hosted sandbox gave the test wallet.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import schema from "../schema"
import { MemoryDatabase, type IndexMap } from "./db"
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
// 7: Lend and Loop list Avana's assets only, and the starter wallet holds only those and pools of them (C3); sessions
//    saved before then reset, so no supply of a removed asset stays in their Activity.
export const PERSIST_VERSION = 7

function indexMap(): IndexMap {
  const out: IndexMap = {}
  for (const [table, def] of Object.entries(schema.tables)) out[table] = (def as any).indexes
  return out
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
}): Promise<SandboxEngine> {
  const wallet = (options.wallet ?? SANDBOX_WALLET).toLowerCase()
  const db = new MemoryDatabase(indexMap())
  const engine = new SandboxEngine(db, wallet, options.external)

  if (options.persisted?.version === PERSIST_VERSION) {
    db.restoreTables(options.persisted)
    db.startTracking()
    return engine
  }

  await engine.runMutation("seed:upsertMarkets", { rows: options.seed.markets })
  await engine.runMutation("prices:upsertPrices", { rows: freshPriceRows(options.seed, Date.now()) })

  // Size the grant at the prices the screens will show, so a new wallet opens at exactly $1M.
  if (options.beforeClaim) await options.beforeClaim(engine)

  // The hosted onboarding flow, minus the screens: create the profile, then claim the grant.
  await engine.runMutation("sandbox/onboarding:startAnalysis", { wallet })
  await engine.runMutation("sandbox/onboarding:beginClaim", { wallet })
  const claim = await engine.runMutation("sandbox/onboarding:claim", { wallet })
  if (claim?.status !== "done") throw new Error(`Sandbox starter claim did not complete: ${JSON.stringify(claim)}`)
  await engine.runMutation("sandbox/umbrella:ensureTestWalletFixtures", { wallet })
  await engine.runMutation("sandbox/transactions:ensurePortfolioSnapshot", { wallet })

  db.startTracking()
  return engine
}

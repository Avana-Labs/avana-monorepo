/**
 * Function references for the in-browser sandbox engine.
 *
 * `api.sandbox.transactions.getPortfolio` yields a reference whose path is
 * `sandbox/transactions:getPortfolio` (the engine's module naming). Engine functions
 * carry their argument and return types; market-data reads served from the static snapshot
 * (see app/lib/sandbox-data/snapshot-resolver.ts) are typed loosely.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { RegisteredFunction } from "./server"
import type * as liquidity from "../liquidity"
import type * as prices from "../prices"
import type * as seed from "../seed"
import type * as liquidations from "../sandbox/liquidations"
import type * as onboarding from "../sandbox/onboarding"
import type * as rewards from "../sandbox/rewards"
import type * as swap from "../sandbox/swap"
import type * as transactions from "../sandbox/transactions"
import type * as umbrella from "../sandbox/umbrella"
import type * as askCheckins from "../wallet/askCheckins"
import type * as claimPositions from "../wallet/claimPositions"
import type * as collateralPositions from "../wallet/collateralPositions"
import type * as debts from "../wallet/debts"
import type * as notifications from "../wallet/notifications"
import type * as productBalances from "../wallet/productBalances"
import type * as profiles from "../wallet/profiles"

export type FunctionReference<
  Kind extends string = string,
  _Visibility extends string = string,
  Args = any,
  Return = any,
> = {
  readonly __functionPath: string
  readonly __kind?: Kind
  readonly __args?: Args
  readonly __return?: Return
}

export type FunctionArgs<Ref> = Ref extends FunctionReference<any, any, infer A, any> ? A : Record<string, unknown>
export type FunctionReturnType<Ref> = Ref extends FunctionReference<any, any, any, infer R> ? R : any

type Refs<M> = {
  [K in keyof M as M[K] extends RegisteredFunction ? K : never]: M[K] extends RegisteredFunction<
    infer Kind,
    infer A,
    infer R
  >
    ? FunctionReference<Kind, "public", A, Awaited<R>>
    : never
}

/** Snapshot-served market reads: any function name, loosely typed. */
type SnapshotModule = { readonly [fn: string]: any }

/** Common fields of a market list row (`markets.list*MarketSnapshots`). */
export type MarketSnapshotRow = {
  scope: "asset" | "pool" | "lend" | "multiply"
  slug: string
  symbol: string
  name: string
  [field: string]: any
}
type ListRef = FunctionReference<"query", "public", Record<string, never>, MarketSnapshotRow[]>

/** One FX quote row (`fx.getFxRates`). */
export type FxRateRow = { currency: string; usdPerUnit: number; source: string; status: string; updatedAt: number }

export type SandboxApi = {
  liquidity: Refs<typeof liquidity>
  prices: Refs<typeof prices>
  seed: Refs<typeof seed>
  sandbox: {
    liquidations: Refs<typeof liquidations>
    onboarding: Refs<typeof onboarding>
    rewards: Refs<typeof rewards>
    swap: Refs<typeof swap>
    transactions: Refs<typeof transactions>
    umbrella: Refs<typeof umbrella>
  }
  wallet: {
    askCheckins: Refs<typeof askCheckins>
    claimPositions: Refs<typeof claimPositions>
    collateralPositions: Refs<typeof collateralPositions>
    debts: Refs<typeof debts>
    notifications: Refs<typeof notifications>
    productBalances: Refs<typeof productBalances>
    profiles: Refs<typeof profiles>
  }
  markets: SnapshotModule & {
    listMarketSnapshots: ListRef
    listBorrowMarketSnapshots: ListRef
    listLendMarketSnapshots: ListRef
    listMultiplyMarketSnapshots: ListRef
  }
  detailHydration: SnapshotModule
  allocation: SnapshotModule
  contractAddresses: SnapshotModule
  fx: { getFxRates: FunctionReference<"query", "public", Record<string, never>, { rates: FxRateRow[] } | null> }
  borrow: { readonly [module: string]: SnapshotModule }
  lend: { readonly [module: string]: SnapshotModule }
  multiply: { readonly [module: string]: SnapshotModule }
}

export const FUNCTION_PATH = Symbol.for("avana.sandbox.functionPath")

function makeRef(segments: string[]): any {
  const path = segments.length < 2 ? segments.join("/") : `${segments.slice(0, -1).join("/")}:${segments.at(-1)}`
  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "__functionPath" || prop === FUNCTION_PATH) return path
        if (typeof prop === "symbol") return undefined
        return makeRef([...segments, prop])
      },
    },
  )
}

export const api: SandboxApi = makeRef([])
export const internal: SandboxApi = makeRef([])

export function getFunctionName(ref: FunctionReference | unknown): string {
  const path = (ref as { __functionPath?: unknown } | null)?.__functionPath
  if (typeof path !== "string") throw new Error("Not a sandbox function reference")
  return path
}

"use client"

import { getFunctionName, makeFunctionReference, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server"
import { useIsSandbox, useNetworkMode } from "@/app/lib/network-mode/client"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { useSharedQuery } from "./shared-client-query"

/** The parts of the tab's one personal query (services/convex wallet/tab.ts), by the query each part answers. */
export const TAB_PARTS = {
  "wallet/membership:get": "membership",
  "wallet/profiles:getMine": "profile",
  "onboarding:getOnboardingGateState": "gate",
  "wallet/positions:borrowAccountPointers": "pointers",
  "askAI:quota": "quota",
  "wallet/notifications:list": "notifications",
} as const

/** Rows of the bell's feed the tab's query reads (services/convex wallet/tab.ts TAB_FEED_LIMIT). */
const TAB_FEED_LIMIT = 100

type Part = (typeof TAB_PARTS)[keyof typeof TAB_PARTS]
/** The tab part a query is, or null (also for a reference that is not a function reference, as in some test mocks). */
export function tabPartOf(query: unknown): Part | null {
  try {
    return TAB_PARTS[getFunctionName(query as FunctionReference<"query">) as keyof typeof TAB_PARTS] ?? null
  } catch {
    return null
  }
}

type TabState = { authed: false } | ({ authed: true } & Record<Part, unknown>)

const TAB_STATE = makeFunctionReference<"query", { wallet: string; network?: string }, TabState>("wallet/tab:state")

/**
 * The tab's own data in one live query, for the signed-in wallet. A Sandbox page answers each read in the tab and costs
 * nothing, so it keeps them apart.
 */
function useTabState(): { wallet: string | null; state: TabState | null | undefined } {
  const sandbox = useIsSandbox()
  const { authedWallet, isSignedIn } = useSiweAuth()
  const network = useNetworkMode() ?? undefined
  const wallet = !sandbox && isSignedIn && authedWallet ? authedWallet.toLowerCase() : null
  const state = useSharedQuery(TAB_STATE, wallet ? { wallet, ...(network ? { network } : {}) } : "skip")
  return { wallet, state }
}

/**
 * COST: one of the tab's personal reads, answered by its one personal query (wallet/tab.ts) instead of a live query of
 * its own. Convex runs a tab's six personal queries as one: one call on subscribe and one per change, against six (and
 * more where two screens asked one with other arguments).
 *
 * Called like `useQuery(query, args)`. The query's own subscription is opened only when the tab's query cannot answer:
 * another wallet than the signed-in one (Borrow account pointers are public), or a deployment without wallet/tab.ts.
 * Until Convex has the wallet's session it answers `undefined` (loading), never a missing part.
 */
export function useTabRead<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
): FunctionReturnType<Query> | undefined {
  const part = tabPartOf(query)
  const tab = useTabState()
  const asked = args === "skip" ? null : (args as { wallet?: string })
  // Only the arguments the tab's query passes: the signed-in wallet, the tab's network, the bell's 100 rows.
  const fits = asked !== null && Object.entries(asked).every(([key, value]) => key === "wallet" || key === "network" || (key === "limit" && (value as unknown) === TAB_FEED_LIMIT))
  const mine = fits && (asked.wallet === undefined || asked.wallet.toLowerCase() === tab.wallet)
  // A deployment without the tab's query answers it with an error (null): each part then reads as before.
  const serves = part !== null && mine && tab.wallet !== null && tab.state !== null && (part !== "pointers" || tab.state?.authed !== false)
  const own = useSharedQuery(query, serves ? "skip" : args)
  if (!serves) return own
  if (!tab.state || !tab.state.authed) return undefined
  return tab.state[part as Part] as FunctionReturnType<Query>
}

"use client"

import { useCallback, useMemo, useSyncExternalStore } from "react"
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server"
import { getSiweConvexClient } from "./siwe-convex-provider"

/*
 * Reads and writes through the one shared browser Convex client without a provider. The site header sits above the
 * page's Convex provider (it must paint through every loading state), so its panels cannot use `useQuery`; mounting
 * a second auth provider on the shared client would re-run its sign-in. The client is already authenticated by the
 * page's provider for a signed-in wallet, so a watch here sees the same session.
 */

type QueryRef = FunctionReference<"query">

export function useSharedQuery<Query extends QueryRef>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
): FunctionReturnType<Query> | undefined {
  const key = args === "skip" ? "skip" : JSON.stringify(args)
  const watch = useMemo(() => {
    if (key === "skip") return null
    const client = getSiweConvexClient()
    return client ? client.watchQuery(query, JSON.parse(key) as FunctionArgs<Query>) : null
  }, [key, query])

  const subscribe = useCallback((onChange: () => void) => (watch ? watch.onUpdate(onChange) : () => undefined), [watch])
  const read = useCallback(() => {
    if (!watch) return undefined
    try {
      return watch.localQueryResult() as FunctionReturnType<Query> | undefined
    } catch {
      // A failed read (signed out, rate limited, a deployment without the function) shows the panel's empty state.
      return null as unknown as FunctionReturnType<Query>
    }
  }, [watch])
  return useSyncExternalStore(subscribe, read, () => undefined)
}

export async function sharedMutation<Mutation extends FunctionReference<"mutation">>(
  mutation: Mutation,
  args: FunctionArgs<Mutation>,
): Promise<FunctionReturnType<Mutation> | undefined> {
  const client = getSiweConvexClient()
  if (!client) return undefined
  return client.mutation(mutation, args)
}

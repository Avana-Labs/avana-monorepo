"use client"

import { useCallback, useMemo, useSyncExternalStore } from "react"
import { getFunctionName, makeFunctionReference } from "convex/server"
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server"
import { getSiweConvexClient } from "./siwe-convex-provider"

/* The site header sits above the page's Convex provider (it must paint through every loading state), so its panels cannot use `useQuery`; mounting a second auth provider on the shared client would re-run its sign-in. */

type QueryRef = FunctionReference<"query">

export function useSharedQuery<Query extends QueryRef>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
): FunctionReturnType<Query> | undefined {
  const key = args === "skip" ? "skip" : JSON.stringify(args)
  const name = getFunctionName(query)
  const watch = useMemo(() => {
    if (key === "skip") return null
    const client = getSiweConvexClient()
    return client ? client.watchQuery(makeFunctionReference<"query">(name) as Query, JSON.parse(key) as FunctionArgs<Query>) : null
  }, [key, name])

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

export async function sharedQueryOnce<Query extends QueryRef>(
  query: Query,
  args: FunctionArgs<Query>,
): Promise<FunctionReturnType<Query> | undefined> {
  const client = getSiweConvexClient()
  if (!client) return undefined
  return client.query(query, args)
}

export async function sharedMutation<Mutation extends FunctionReference<"mutation">>(
  mutation: Mutation,
  args: FunctionArgs<Mutation>,
): Promise<FunctionReturnType<Mutation> | undefined> {
  const client = getSiweConvexClient()
  if (!client) return undefined
  return client.mutation(mutation, args)
}

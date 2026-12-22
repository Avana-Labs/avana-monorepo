"use client"

import { useEffect, useState } from "react"
import { useConvex } from "convex/react"
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server"

/**
 * One answer from Convex, asked once per page and args: not a subscription. `useQuery` keeps the query live, so Convex
 * runs it again for every open tab whenever a row it read changes; for a figure that need not tick (a wallet's own place
 * on a board every wallet moves) that is one function call per tab per change, against one per visit here.
 * `undefined` while loading, skipped or failed.
 */
export function useOnceQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
): FunctionReturnType<Query> | undefined {
  const convex = useConvex() as ReturnType<typeof useConvex> | undefined
  const name = getFunctionName(query)
  const key = args === "skip" ? null : `${name}:${JSON.stringify(args)}`
  const [answer, setAnswer] = useState<{ key: string; value: FunctionReturnType<Query> } | null>(null)
  useEffect(() => {
    if (key === null || !convex) return
    let current = true
    convex.query(query, ...([JSON.parse(key.slice(name.length + 1))] as never)).then(
      (value) => {
        if (current) setAnswer({ key, value })
      },
      () => {
        // A failed read leaves the figure out; the page's other reads say what is wrong.
      },
    )
    return () => {
      current = false
    }
    // `query` is a new object on every access of `api.x.y`: the read is keyed on its name and args.
  }, [convex, key])
  return answer !== null && answer.key === key ? answer.value : undefined
}

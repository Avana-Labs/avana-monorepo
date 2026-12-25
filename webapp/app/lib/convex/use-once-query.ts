"use client"

import { useEffect, useState } from "react"
import { useConvex } from "convex/react"
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server"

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
  }, [convex, key])
  return answer !== null && answer.key === key ? answer.value : undefined
}

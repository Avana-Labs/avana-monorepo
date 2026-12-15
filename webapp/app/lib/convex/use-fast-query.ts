"use client"

import { useQuery } from "convex/react"
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server"
import { useEffect, useState } from "react"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { EDGE_QUERIES, edgeQueryUrl } from "./edge-queries"

/** Answers already fetched in this tab, so a second component asking the same read paints at once. */
const edgeAnswers = new Map<string, unknown>()
const edgeInFlight = new Map<string, Promise<unknown>>()

function fetchEdge(url: string): Promise<unknown> {
  const running = edgeInFlight.get(url)
  if (running) return running
  const p = fetch(url)
    .then((r) => (r.ok ? (r.json() as Promise<{ value: unknown }>) : Promise.reject(new Error(String(r.status)))))
    .then((body) => {
      edgeAnswers.set(url, body.value)
      return body.value
    })
    .finally(() => edgeInFlight.delete(url))
  edgeInFlight.set(url, p)
  return p
}

/**
 * `useQuery` for a public read, painted first from Vercel's edge cache (/api/q). Convex's live subscription starts at
 * the same time and wins as soon as it answers, so values stay live after the first paint. Sandbox pages and reads not
 * in EDGE_QUERIES behave exactly like `useQuery`.
 */
export function useFastQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
): FunctionReturnType<Query> | undefined {
  const live = useQuery(query, args as never) as FunctionReturnType<Query> | undefined
  const sandbox = useIsSandbox()
  const name = getFunctionName(query)
  const url = args === "skip" || sandbox || !EDGE_QUERIES.has(name) ? null : edgeQueryUrl(name, args as Record<string, unknown>)
  const [edge, setEdge] = useState<{ url: string; value: unknown } | null>(null)

  useEffect(() => {
    if (!url || live !== undefined || edgeAnswers.has(url)) return
    let cancelled = false
    fetchEdge(url).then(
      (value) => {
        if (!cancelled) setEdge({ url, value })
      },
      () => {
        // The edge copy is only a head start: on a failure the live subscription answers as usual.
      },
    )
    return () => {
      cancelled = true
    }
  }, [url, live])

  if (live !== undefined || !url) return live
  if (edgeAnswers.has(url)) return edgeAnswers.get(url) as FunctionReturnType<Query>
  return edge?.url === url ? (edge.value as FunctionReturnType<Query>) : undefined
}

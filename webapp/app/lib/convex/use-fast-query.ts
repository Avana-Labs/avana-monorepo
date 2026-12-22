"use client"

import { useQuery } from "convex/react"
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server"
import { useEffect, useState } from "react"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { EDGE_QUERIES, edgeQueryUrl } from "./edge-queries"
import { usePublicRead } from "./public-reads"
import { tabPartOf, useTabRead } from "./tab-state"

/** Answers already fetched in this tab, so a second component asking the same read paints at once. */
const edgeAnswers = new Map<string, unknown>()
const edgeInFlight = new Map<string, Promise<unknown>>()
/** An edge copy older than this (the sampler writes one every 5 minutes) is ignored. */
const EDGE_COPY_MAX_AGE_MS = 15 * 60_000

function fetchEdge(url: string): Promise<unknown> {
  const running = edgeInFlight.get(url)
  if (running) return running
  const p = fetch(url)
    .then((r) => (r.ok ? (r.json() as Promise<{ value: unknown; at?: number }>) : Promise.reject(new Error(String(r.status)))))
    .then((body) => {
      // A copy Convex stopped refreshing is not painted: the live subscription answers instead.
      if (typeof body.at === "number" && Date.now() - body.at > EDGE_COPY_MAX_AGE_MS) throw new Error("stale edge copy")
      edgeAnswers.set(url, body.value)
      return body.value
    })
    .finally(() => edgeInFlight.delete(url))
  edgeInFlight.set(url, p)
  return p
}

/**
 * `useQuery` for a public read. One that Convex publishes to the CDN (PUBLISHED_READS) comes from there alone and opens
 * no subscription unless its copy fails (public-reads.ts). The other EDGE_QUERIES are painted first from Vercel's edge
 * cache (/api/q) while Convex's live subscription starts, which wins as soon as it answers. Sandbox pages and every
 * other read behave exactly like `useQuery`.
 */
export function useFastQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
  { persist = false }: { persist?: boolean } = {},
): FunctionReturnType<Query> | undefined {
  const sandbox = useIsSandbox()
  const name = getFunctionName(query)
  const published = usePublicRead(name, args === "skip" || sandbox ? null : (args as Record<string, unknown>))
  const fromEdge = published !== null && published.status !== "failed"
  // The tab's personal reads come from its one personal query (tab-state.ts); which one a call site reads never changes.
  const subscribe = (tabPartOf(query) ? useTabRead : useQuery) as typeof useTabRead
  const subscribed = subscribe(query, (fromEdge ? "skip" : args) as never) as FunctionReturnType<Query> | undefined
  const copy = published && published.status !== "loading" ? (published.value as FunctionReturnType<Query> | undefined) : undefined
  const live = fromEdge ? copy : (subscribed ?? copy)
  const kept = useDeviceCopy(persist && args !== "skip" ? `${getFunctionName(query)}:${args === "skip" ? "" : JSON.stringify(args)}` : null, args === "skip" ? undefined : live)
  const url = args === "skip" || sandbox || published !== null || !EDGE_QUERIES.has(name) ? null : edgeQueryUrl(name, args as Record<string, unknown>)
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

  if (live === undefined && kept !== undefined) return kept as FunctionReturnType<Query>
  if (live !== undefined || !url) return live
  if (edgeAnswers.has(url)) return edgeAnswers.get(url) as FunctionReturnType<Query>
  return edge?.url === url ? (edge.value as FunctionReturnType<Query>) : undefined
}

const DEVICE_PREFIX = "avana:q:"
/** A device copy older than this is not painted. */
const DEVICE_COPY_MAX_AGE_MS = 24 * 60 * 60_000

/**
 * A wallet read's last live answer kept on this device (Sepolia #1): the page paints it at once, in well under 35 ms,
 * and Convex's live answer replaces it as soon as it arrives. Only the reading wallet's own answers are kept, on its own
 * device; nothing is sent anywhere.
 */
function useDeviceCopy(key: string | null, live: unknown): unknown {
  const [copy] = useState<{ key: string; value: unknown } | null>(() => {
    if (!key || typeof window === "undefined") return null
    try {
      const raw = window.localStorage.getItem(DEVICE_PREFIX + key)
      if (!raw) return null
      const body = JSON.parse(raw) as { value: unknown; at: number }
      return Date.now() - body.at > DEVICE_COPY_MAX_AGE_MS ? null : { key, value: body.value }
    } catch {
      return null
    }
  })
  useEffect(() => {
    if (!key || live === undefined) return
    try {
      window.localStorage.setItem(DEVICE_PREFIX + key, JSON.stringify({ value: live, at: Date.now() }))
    } catch {
      // A full or blocked storage only loses the head start.
    }
  }, [key, live])
  return copy?.key === key ? copy.value : undefined
}

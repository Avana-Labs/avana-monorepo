import "server-only"
import { ConvexHttpClient } from "convex/browser"
import { io } from "next/cache"
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server"
import { createPublicMetadataCache, fetchWithReadDeadline } from "@/app/lib/detail-page/public-metadata-cache"
import { requestCache } from "@/app/lib/detail-page/request-cache"
import { reportServerFetchFailure } from "@/app/lib/detail-page/report-server-fetch-failure"
import { isNetworkModeDeployed, isNetworkModeRolloutEnabled, type NetworkModeId } from "@/app/lib/network-mode/modes"
import { readNetworkMode } from "@/app/lib/network-mode/server"

/** The part of ConvexHttpClient the server readers use. */
export type PublicReadClient = {
  query<Query extends FunctionReference<"query">>(query: Query, args: FunctionArgs<Query>): Promise<FunctionReturnType<Query>>
}

/** Seconds a public read's answer serves every render on this server instance. */
export const SHARED_READ_SECONDS = 60
const sharedReads = createPublicMetadataCache(SHARED_READ_SECONDS * 1_000, 2_048)

/** Tests only: forget every kept read. */
export const resetSharedReads = () => sharedReads.clear()

/**
 * COST: a render's public reads are kept for a minute on the server instance, so 10,000 views of a page in that minute
 * ask Convex once per distinct read, not once per view (a detail page makes about 15). The figures move with the
 * 5-minute sample and the 3-minute pull, and the browser's own reads replace them after paint. Each caller gets its
 * own copy of the answer, and a failed read is not kept.
 */
function sharedReader(url: string, live: ConvexHttpClient): PublicReadClient {
  return {
    async query(query, args) {
      const key = JSON.stringify([url, getFunctionName(query), args])
      return structuredClone(await sharedReads.get(key, () => live.query(query, args))) as never
    },
  }
}

const liveClient = requestCache((): PublicReadClient | null => {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL
  if (!url || !/^https?:\/\//.test(url)) return null
  try {
    return sharedReader(url, new ConvexHttpClient(url, { fetch: fetchWithReadDeadline }))
  } catch (error) {
    reportServerFetchFailure("convexClient", error)
    return null
  }
})

const NO_DEPLOYMENT = "No deployment of this network is configured in this build."

/** True when a read failed only because the tab's network has no deployment in this build (its pages show not found). */
export function isNoDeploymentError(error: unknown): boolean {
  return error instanceof Error && error.message === NO_DEPLOYMENT
}

/** A reader bound to one network mode: Sandbox reads the Sandbox snapshot, a chain mode its deployment. */
function clientForMode(mode: NetworkModeId, live: PublicReadClient | null): PublicReadClient {
  return {
    async query(query, args) {
      if (mode === "sandbox") {
        const { sandboxServerQuery } = await import("@/app/lib/sandbox-mode/server-reads")
        return (await sandboxServerQuery(getFunctionName(query), args as Record<string, unknown>)) as never
      }
      if (!live || !isNetworkModeDeployed(mode)) throw new Error(NO_DEPLOYMENT)
      return live.query(query, args)
    },
  }
}

/**
 * Public metadata only. Reuse the client within an RSC request without importing the borrow
 * catalog and every detail-page hydration helper into the root layout.
 *
 * With network modes on, each read follows the requesting tab's mode (its session cookie): Sandbox
 * reads come from the Sandbox snapshot, a chain mode reads its deployment's services/convex, and a
 * chain mode this build has no deployment for fails each read, so its screens show empty states.
 * Code inside a cross-request cache (`unstable_cache`) cannot read cookies: it uses
 * `scopedPublicConvexClient`, which resolves the mode first and returns a key part for the cache.
 */
export const publicConvexClient = requestCache((): PublicReadClient | null => {
  if (!isNetworkModeRolloutEnabled()) return liveClient()
  return {
    async query(query, args) {
      const mode = (await readNetworkMode()) ?? "ethereum-sepolia"
      // The live client (its constructor draws Math.random) only for a chain mode, after `io()`.
      if (mode !== "sandbox") await io()
      return clientForMode(mode, mode === "sandbox" ? null : liveClient()).query(query, args)
    },
  }
})

/**
 * The request's reader with its mode already resolved, and the cache-key part of that mode. The live client is made
 * only after `io()` (Next's mark for a value drawn per request; it resolves at once in a request or a cached scope),
 * and only for a chain mode: its constructor draws `Math.random()`, which Next's prerender check reported from the root
 * layout ("encountered the unstable value Math.random() while prerendering", 23 Dec). The Sandbox reads its snapshot.
 */
export async function scopedPublicConvexClient(): Promise<{ client: PublicReadClient | null; scopeKey: string }> {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL ?? ""
  if (!isNetworkModeRolloutEnabled()) {
    await io()
    return { client: liveClient(), scopeKey: url }
  }
  const mode = (await readNetworkMode()) ?? "ethereum-sepolia"
  if (mode === "sandbox") return { client: clientForMode(mode, null), scopeKey: "sandbox" }
  await io()
  return { client: clientForMode(mode, liveClient()), scopeKey: `${mode}:${url}` }
}

/** Key part that keeps server read sharing apart per network mode. */
export async function readScopeKey(): Promise<string> {
  return (await scopedPublicConvexClient()).scopeKey
}

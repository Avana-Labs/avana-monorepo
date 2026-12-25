import "server-only"
import { ConvexHttpClient } from "convex/browser"
import { io } from "next/cache"
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server"
import { createPublicMetadataCache, fetchWithReadDeadline } from "@/app/lib/detail-page/public-metadata-cache"
import { requestCache } from "@/app/lib/detail-page/request-cache"
import { reportServerFetchFailure } from "@/app/lib/detail-page/report-server-fetch-failure"
import { isNetworkModeDeployed, isNetworkModeRolloutEnabled, type NetworkModeId } from "@/app/lib/network-mode/modes"
import { readNetworkMode } from "@/app/lib/network-mode/server"

export type PublicReadClient = {
  query<Query extends FunctionReference<"query">>(query: Query, args: FunctionArgs<Query>): Promise<FunctionReturnType<Query>>
}

/** Seconds a public read's answer serves every render on this server instance. */
export const SHARED_READ_SECONDS = 60
const sharedReads = createPublicMetadataCache(SHARED_READ_SECONDS * 1_000, 2_048)

/** Tests only: forget every kept read. */
export const resetSharedReads = () => sharedReads.clear()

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

/** Public metadata only. Reuse the client within an RSC request without importing the borrow catalog and every detail-page hydration helper into the root layout. */
export const publicConvexClient = requestCache((): PublicReadClient | null => {
  if (!isNetworkModeRolloutEnabled()) return liveClient()
  return {
    async query(query, args) {
      const mode = (await readNetworkMode()) ?? "ethereum-sepolia"
      if (mode !== "sandbox") await io()
      return clientForMode(mode, mode === "sandbox" ? null : liveClient()).query(query, args)
    },
  }
})

/** The request's reader with its mode already resolved, and the cache-key part of that mode. */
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

export async function readScopeKey(): Promise<string> {
  return (await scopedPublicConvexClient()).scopeKey
}

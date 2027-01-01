import "server-only"
import { ConvexHttpClient } from "convex/browser"
import { io, unstable_cache } from "next/cache"
import { convexToJson, jsonToConvex, type Value } from "convex/values"
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server"
import { isFreshCopy } from "./fresh-copy"
import { createPublicMetadataCache, fetchWithReadDeadline } from "@/app/lib/detail-page/public-metadata-cache"
import { requestCache } from "@/app/lib/detail-page/request-cache"
import { reportServerFetchFailure } from "@/app/lib/detail-page/report-server-fetch-failure"
import { isNetworkModeDeployed, isNetworkModeRolloutEnabled, type NetworkModeId } from "@/app/lib/network-mode/modes"
import { readNetworkMode } from "@/app/lib/network-mode/server"

export type PublicReadClient = {
  query<Query extends FunctionReference<"query">>(query: Query, args: FunctionArgs<Query>): Promise<FunctionReturnType<Query>>
}

/** Seconds a public read's answer serves every render on this server instance. */
export const SHARED_READ_SECONDS = 30
const sharedReads = createPublicMetadataCache(SHARED_READ_SECONDS * 1_000, 2_048)

/**
 * Seconds the one copy of a public read that every server instance shares stays fresh. A render after that gets the
 * copy at once while a new one is read in the background, so a quiet minute never makes the next visitor wait.
 * With the instance's own copy in front, a figure is about a minute old at most while pages are visited.
 */
export const PUBLIC_READ_FRESH_SECONDS = 30
const PUBLIC_READ_KEY = "public-read-v2"

/** Tests only: forget every kept read. */
export const resetSharedReads = () => sharedReads.clear()

/** A read whose arguments name a person (a wallet, an account, a session) is never shared between visitors. */
const PERSONAL_ARG = /wallet|owner|user|account|session|signer|holder|identity/i

export function isShareableRead(args: unknown): boolean {
  if (!args || typeof args !== "object") return true
  return !Object.keys(args).some((key) => PERSONAL_ARG.test(key))
}

/**
 * The one copy every server instance shares (Next's data cache): a failed read throws and is never kept. Where that
 * cache is out of reach (outside a Next server, an answer over its size limit), the read goes to Convex as before.
 */
async function sharedCopy<T>(url: string, name: string, args: unknown, read: () => Promise<T>): Promise<T> {
  if (!isShareableRead(args)) return read()
  let readFailed = false
  let copy: { json: ReturnType<typeof convexToJson>; readAt: number }
  try {
    copy = await unstable_cache(
      async () => {
        try {
          return { json: convexToJson((await read()) as Value), readAt: Date.now() }
        } catch (error) {
          readFailed = true
          throw error
        }
      },
      [PUBLIC_READ_KEY, url, name, JSON.stringify(args)],
      { revalidate: PUBLIC_READ_FRESH_SECONDS },
    )()
  } catch (error) {
    if (readFailed) throw error
    return read()
  }
  // A copy older than a minute is not shown: the cache hands it out however old it is while it refreshes.
  return isFreshCopy(copy.readAt) ? (jsonToConvex(copy.json) as T) : read()
}

function sharedReader(url: string, live: ConvexHttpClient): PublicReadClient {
  return {
    async query(query, args) {
      const name = getFunctionName(query)
      const key = JSON.stringify([url, name, args])
      return structuredClone(await sharedReads.get(key, () => sharedCopy(url, name, args, () => live.query(query, args)))) as never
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

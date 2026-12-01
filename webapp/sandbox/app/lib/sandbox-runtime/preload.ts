/**
 * Server-side preloading for detail pages: resolves a market-data read from the static
 * snapshot during render, so the page ships with its data instead of fetching it later.
 */
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "@sandbox/app/lib/sandbox-engine/_generated/api"
import { getFunctionName } from "@sandbox/app/lib/sandbox-engine/_generated/api"
import { resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"

export type Preloaded<Ref = FunctionReference> = { readonly __preloaded: true; readonly value: FunctionReturnType<Ref> }

export async function preloadQuery<Ref extends FunctionReference>(
  ref: Ref,
  args: FunctionArgs<Ref> = {} as FunctionArgs<Ref>,
): Promise<Preloaded<Ref>> {
  const value = await resolveSnapshotQuery(getFunctionName(ref), args as Record<string, unknown>)
  return { __preloaded: true, value }
}

export function preloadedQueryResult<Ref>(preloaded: Preloaded<Ref>): FunctionReturnType<Ref> {
  return preloaded.value
}

/**
 * Server-side preloading for detail pages: resolves a market-data read from the static
 * snapshot during render, so the page ships with its data instead of fetching it later.
 */
import type { FunctionReference, FunctionReturnType } from "@sandbox/app/lib/sandbox-engine/_generated/api"

export type Preloaded<Ref = FunctionReference> = { readonly __preloaded: true; readonly value: FunctionReturnType<Ref> }

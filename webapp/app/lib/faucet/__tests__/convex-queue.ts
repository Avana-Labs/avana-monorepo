import type { ConvexHttpClient } from "convex/browser"
import { convexTest } from "convex-test"
import { vi } from "vitest"
import schema from "@/convex/schema"
import { convexFaucetQueue } from "../store"

/** The faucet's queue on the real Convex functions, in memory. */

const modules = (import.meta as unknown as { glob: (path: string) => Record<string, () => Promise<unknown>> }).glob("../../../../../services/convex/convex/**/*.*s")

export function testQueue() {
  const secret = "s".repeat(32)
  vi.stubEnv("CONVEX_FAUCET_SECRET", secret)
  const convex = convexTest(schema, modules)
  const client = {
    mutation: (fn: Parameters<typeof convex.mutation>[0], args: never) => convex.mutation(fn, args),
    query: (fn: Parameters<typeof convex.query>[0], args: never) => convex.query(fn, args),
  } as unknown as ConvexHttpClient
  return { convex, queue: convexFaucetQueue(client, secret) }
}

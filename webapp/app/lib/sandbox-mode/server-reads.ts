import "server-only"

/* eslint-disable @typescript-eslint/no-explicit-any */
import { isSnapshotPath, resolveSnapshotQuery } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { SANDBOX_TRANSLATIONS, type SandboxReadContext } from "./translations"

/**
 * Server renders of Sandbox pages: market data from the Sandbox snapshot. Wallet reads answer null
 * here; the browser fills them from the tab's engine after hydration.
 */
const context: SandboxReadContext = {
  hasEngine: false,
  read: (path, args = {}) => (isSnapshotPath(path) ? resolveSnapshotQuery(path, args as any) : Promise.resolve(null)),
}

export async function sandboxServerQuery(path: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const translation = SANDBOX_TRANSLATIONS[path]
  if (translation) return translation(args, context)
  if (isSnapshotPath(path)) return resolveSnapshotQuery(path, args as any)
  return null
}

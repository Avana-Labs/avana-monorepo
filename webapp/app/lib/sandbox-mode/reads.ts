"use client"

/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  getSandboxEngine,
  isEnginePath,
  runSandboxAction,
  runSandboxMutation,
  runSandboxQuery,
} from "@sandbox/app/lib/sandbox-runtime/client"
import { followChanges } from "@sandbox/app/lib/sandbox-runtime/live-reads"
import { isSnapshotPath } from "@sandbox/app/lib/sandbox-data/snapshot-resolver"
import { resolveEngineFunction } from "@sandbox/app/lib/sandbox-engine/runtime/registry"
import { reportSandboxFailure } from "./session-signals"
import {
  SANDBOX_MUTATION_TRANSLATIONS,
  SANDBOX_NOOP_MUTATIONS,
  SANDBOX_TRANSLATIONS,
  type SandboxReadContext,
  type SandboxWriteContext,
} from "./translations"

/**
 * Browser reads and writes of Sandbox pages (loaded on demand by the Sandbox Convex client):
 * translated app paths first, then the Sandbox snapshot and engine under their own paths. A path
 * neither serves answers null, the same "nothing here" the screens show for an empty deployment.
 */

const warned = new Set<string>()

/** Served by the Sandbox under the same path: a snapshot read, or a function the engine registers. */
function engineOrSnapshot(path: string) {
  return isSnapshotPath(path) || (isEnginePath(path) && resolveEngineFunction(path) !== null)
}

const context: SandboxReadContext = {
  hasEngine: true,
  read: (path, args = {}) => runSandboxQuery(path, args),
}

const writeContext: SandboxWriteContext = {
  read: (path, args = {}) => runSandboxQuery(path, args),
  write: (path, args = {}) => runSandboxMutation(path, args),
}

export async function sandboxQuery(path: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const translation = SANDBOX_TRANSLATIONS[path]
  if (translation) return translation(args, context)
  if (engineOrSnapshot(path)) return runSandboxQuery(path, args)
  if (process.env.NODE_ENV !== "production" && !warned.has(path)) {
    warned.add(path)
    console.info(`[sandbox] no Sandbox data for ${path}`)
  }
  return null
}

export async function sandboxMutation(path: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const translation = SANDBOX_MUTATION_TRANSLATIONS[path]
  if (translation) return translation(args, writeContext)
  if (SANDBOX_NOOP_MUTATIONS.has(path)) return null
  if (engineOrSnapshot(path)) return runSandboxMutation(path, args)
  return null
}

export async function sandboxAction(path: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const translation = SANDBOX_TRANSLATIONS[path]
  if (translation) return translation(args, context)
  if (engineOrSnapshot(path)) return runSandboxAction(path, args)
  return null
}

/** Calls `listener` after the engine changed (simulated transactions, price refreshes). */
export async function subscribeToSandboxChanges(listener: () => void): Promise<() => void> {
  try {
    const engine = await getSandboxEngine()
    return followChanges(engine, listener)
  } catch (error) {
    reportSandboxFailure(error)
    return () => undefined
  }
}

export type { SandboxReadContext }
export { getSandboxEngine }

/** Starts the engine early: a switch to Sandbox boots it while the server render refreshes. */
export function warmSandboxEngine() {
  void getSandboxEngine().catch(reportSandboxFailure)
}

export function isSandboxPath(path: string) {
  return Boolean(SANDBOX_TRANSLATIONS[path]) || engineOrSnapshot(path)
}

export type SandboxQueryValue = any

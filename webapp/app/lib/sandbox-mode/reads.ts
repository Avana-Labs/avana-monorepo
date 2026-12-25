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

export function warmSandboxEngine() {
  void getSandboxEngine().catch(reportSandboxFailure)
}

export function isSandboxPath(path: string) {
  return Boolean(SANDBOX_TRANSLATIONS[path]) || engineOrSnapshot(path)
}

export type SandboxQueryValue = any

"use client"

import { useEffect, useState } from "react"
import { SANDBOX_WALLET_ADDRESS } from "@/app/lib/sandbox-mode/identity"

/**
 * Sandbox check-ins. The Sandbox has no wallet for Ask AI's backend to keep a check-in under, so its tab keeps them
 * (the engine's wallet/askCheckins.ts, checked each time prices refresh; an alert shows in the Sandbox bell). Ask AI's
 * create_checkin and update_checkin tools hand a Sandbox change back (services/convex lib/askAI/actionTools.ts), and the
 * tab applies it here once; each question sends the list, so Ask AI can name and change them.
 */

export type SandboxCheckinRow = { id: string; kind: string; symbol?: string; direction: string; threshold: number; paused: boolean; description: string }

const MINE = "wallet/askCheckins:mine"

async function engine() {
  return import("@sandbox/app/lib/sandbox-runtime/client")
}

export async function sandboxCheckinRows(): Promise<SandboxCheckinRow[]> {
  const { runSandboxQuery } = await engine()
  const rows = (await runSandboxQuery(MINE, { wallet: SANDBOX_WALLET_ADDRESS })) as SandboxCheckinRow[] | null
  return Array.isArray(rows) ? rows : []
}

export async function updateSandboxCheckin(id: string, change: "pause" | "resume" | "delete") {
  const { runSandboxMutation } = await engine()
  return runSandboxMutation("wallet/askCheckins:update", { wallet: SANDBOX_WALLET_ADDRESS, id, change })
}

type ToolPart = { type?: unknown; toolCallId?: unknown; state?: unknown; output?: unknown }
type SandboxCreate = { sandbox: true; checkin: { kind: "price" | "health" | "rate"; symbol?: string; direction: "above" | "below"; threshold: number; position?: { product: "loop" | "borrow"; marketId: string; label: string } } }
type SandboxUpdate = { sandbox: true; id: string; change: "pause" | "resume" | "delete" }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

/** The Sandbox check-in changes in a message's tool parts, each with the tool call it came from. */
type CheckinChange = { key: string; create?: SandboxCreate["checkin"]; update?: Omit<SandboxUpdate, "sandbox"> }

export function sandboxCheckinChanges(parts: unknown): CheckinChange[] {
  if (!Array.isArray(parts)) return []
  return parts.flatMap((raw): CheckinChange[] => {
    const part = raw as ToolPart
    if (part.state !== "output-available" || typeof part.toolCallId !== "string" || !isObject(part.output) || part.output.sandbox !== true) return []
    const output = part.output
    if (part.type === "tool-create_checkin" && isObject(output.checkin)) return [{ key: part.toolCallId, create: output.checkin as SandboxCreate["checkin"] }]
    if (part.type === "tool-update_checkin" && typeof output.id === "string" && typeof output.change === "string") {
      return [{ key: part.toolCallId, update: { id: output.id, change: output.change as SandboxUpdate["change"] } }]
    }
    return []
  })
}

/** A change is applied once per tab session; an answer older than this is history, never applied again. */
export const SANDBOX_CHECKIN_APPLY_MS = 15 * 60 * 1000
const APPLIED_KEY = "avana.ask-ai.sandbox-checkins-applied"
const applied = new Set<string>()

function readApplied(): Set<string> {
  if (applied.size === 0 && typeof sessionStorage !== "undefined") {
    try {
      for (const key of JSON.parse(sessionStorage.getItem(APPLIED_KEY) ?? "[]") as string[]) applied.add(key)
    } catch {
      // A broken entry only means a change may be offered again; creating is keyed, so it is still set once.
    }
  }
  return applied
}

function markApplied(key: string) {
  readApplied().add(key)
  try {
    sessionStorage.setItem(APPLIED_KEY, JSON.stringify([...applied].slice(-200)))
  } catch {
    // Storage full or blocked: the in-memory set still covers this tab.
  }
}

/** Whether the tab already keeps this check-in, on: two answers that set the same one leave one. */
export function alreadyWatched(checkin: SandboxCreate["checkin"], rows: readonly SandboxCheckinRow[]): boolean {
  const health = checkin.position ? `${checkin.position.label} health factor` : "Lowest health factor of all positions"
  return rows.some(
    (row) =>
      !row.paused &&
      row.kind === checkin.kind &&
      row.direction === checkin.direction &&
      row.threshold === checkin.threshold &&
      (checkin.kind === "health" ? row.description.startsWith(`${health} `) : (row.symbol ?? "").toLowerCase() === (checkin.symbol ?? "").toLowerCase()),
  )
}

/** Applies the Sandbox check-in changes in the latest answers to the tab's engine, once each. */
export async function applySandboxCheckinChanges(
  messages: ReadonlyArray<{ parts?: unknown; _creationTime?: number }>,
  now = Date.now(),
  /** The chat the answers are in: the check-in's alert opens it. */
  threadId?: string | null,
) {
  const done = readApplied()
  const pending = messages
    .filter((message) => (message._creationTime ?? now) > now - SANDBOX_CHECKIN_APPLY_MS)
    .flatMap((message) => sandboxCheckinChanges(message.parts))
    .filter((change) => !done.has(change.key))
  if (!pending.length) return
  const { runSandboxMutation } = await engine()
  for (const change of pending) {
    markApplied(change.key)
    if (change.create && alreadyWatched(change.create, await sandboxCheckinRows())) continue
    if (change.create) await runSandboxMutation("wallet/askCheckins:create", {
        wallet: SANDBOX_WALLET_ADDRESS,
        key: change.key,
        ...change.create,
        ...(threadId ? { threadId } : {}),
      })
    else if (change.update) await updateSandboxCheckin(change.update.id, change.update.change)
  }
}

/** The Sandbox's check-ins, live: read again after every engine change (a new one set, one paused). */
export function useSandboxCheckinList(enabled: boolean): SandboxCheckinRow[] {
  const [rows, setRows] = useState<SandboxCheckinRow[]>([])
  useEffect(() => {
    if (!enabled) return
    let live = true
    let unsubscribe: (() => void) | undefined
    const read = () => void sandboxCheckinRows().then((next) => live && setRows(next), () => undefined)
    read()
    void engine()
      .then(({ getSandboxEngine }) => getSandboxEngine())
      .then((sandboxEngine) => {
        if (live) unsubscribe = sandboxEngine.subscribe(read)
      }, () => undefined)
    return () => {
      live = false
      unsubscribe?.()
    }
  }, [enabled])
  return rows
}

"use client"

/* eslint-disable @typescript-eslint/no-explicit-any */
import { getFunctionName } from "convex/server"
import type { ConvexReactClient } from "convex/react"
import { startTransition } from "react"
import { sameValue } from "@/app/lib/same-value"
import { applyTogether } from "@sandbox/app/lib/sandbox-runtime/live-reads"
import { reportSandboxFailure } from "./session-signals"

/**
 * A Convex client for Sandbox pages. The app's screens read markets, prices and wallet data with
 * `useQuery(api.…)`; on a Sandbox page those reads are answered in this tab by the Sandbox engine
 * and its market snapshot (`./reads`), so every screen keeps one implementation and only its data
 * changes. Reads re-run when the engine's state changes (a simulated transaction, a price refresh).
 *
 * Implements the part of ConvexReactClient the React bindings use: watchQuery, query, mutation,
 * action, setAuth/clearAuth and the connection state.
 */

type Listener = () => void
type Entry = {
  name: string
  args: Record<string, unknown>
  value: unknown
  error: unknown
  loaded: boolean
  listeners: Set<Listener>
  ticket: number
}

const keyOf = (name: string, args: Record<string, unknown>) => `${name}|${JSON.stringify(args)}`

async function readsModule() {
  return import("./reads")
}

class SandboxConvexClient {
  readonly url = "sandbox://this-tab"
  private readonly entries = new Map<string, Entry>()
  private engineHooked = false
  private closed = false

  private hookEngine() {
    if (this.engineHooked || typeof window === "undefined") return
    this.engineHooked = true
    void readsModule()
      .then(({ subscribeToSandboxChanges }) =>
        subscribeToSandboxChanges(() => {
          for (const [key, entry] of this.entries) {
            if (entry.listeners.size > 0) this.load(entry)
            else this.entries.delete(key)
          }
        }),
      )
      .catch(reportSandboxFailure)
  }

  private load(entry: Entry) {
    const ticket = ++entry.ticket
    readsModule()
      .then(({ sandboxQuery }) => sandboxQuery(entry.name, entry.args))
      .then(
        (value) => applyTogether(() => this.answer(entry, ticket, value)),
        (error) => {
          if (ticket !== entry.ticket) return
          // A read the Sandbox cannot answer stays empty rather than breaking the page.
          console.warn(`[sandbox] ${entry.name} failed`, error)
          applyTogether(() => this.answer(entry, ticket, null))
        },
      )
  }

  private answer(entry: Entry, ticket: number, value: unknown) {
    if (ticket !== entry.ticket || (entry.loaded && sameValue(entry.value, value))) return
    entry.value = value
    entry.error = undefined
    entry.loaded = true
    // In small steps, as the Sandbox's own reads (sandbox-runtime/react.tsx).
    startTransition(() => {
      for (const listener of [...entry.listeners]) listener()
    })
  }

  private entryFor(name: string, args: Record<string, unknown>): Entry {
    const key = keyOf(name, args)
    let entry = this.entries.get(key)
    if (!entry) {
      entry = { name, args, value: undefined, error: undefined, loaded: false, listeners: new Set(), ticket: 0 }
      this.entries.set(key, entry)
      this.load(entry)
    }
    return entry
  }

  watchQuery(query: any, ...argsAndOptions: any[]) {
    const name = getFunctionName(query)
    const args = (argsAndOptions[0] ?? {}) as Record<string, unknown>
    this.hookEngine()
    const entry = typeof window === "undefined" ? null : this.entryFor(name, args)
    return {
      onUpdate: (callback: Listener) => {
        if (!entry) return () => undefined
        entry.listeners.add(callback)
        if (!this.entries.has(keyOf(name, args))) {
          this.entries.set(keyOf(name, args), entry)
          this.load(entry)
        }
        return () => {
          entry.listeners.delete(callback)
        }
      },
      localQueryResult: () => {
        if (!entry || !entry.loaded) return undefined
        if (entry.error) throw entry.error
        return entry.value
      },
      localQueryLogs: () => undefined,
      journal: () => undefined,
    }
  }

  watchPaginatedQuery(query: any, args: any) {
    const name = getFunctionName(query)
    const watch = this.watchQuery(query, args)
    return {
      onUpdate: watch.onUpdate,
      localQueryResult: () => {
        const value = watch.localQueryResult() as any
        if (value === undefined) return undefined
        const page = Array.isArray(value) ? value : (value?.page ?? [])
        return { results: page, status: "Exhausted", isLoading: false, loadMore: () => false, _name: name }
      },
    }
  }

  prewarmQuery() {}

  async query(query: any, args?: Record<string, unknown>) {
    const { sandboxQuery } = await readsModule()
    return sandboxQuery(getFunctionName(query), args ?? {})
  }

  async mutation(mutation: any, args?: Record<string, unknown>) {
    const { sandboxMutation } = await readsModule()
    return sandboxMutation(getFunctionName(mutation), args ?? {})
  }

  async action(action: any, args?: Record<string, unknown>) {
    const { sandboxAction } = await readsModule()
    return sandboxAction(getFunctionName(action), args ?? {})
  }

  /** The Sandbox wallet is always signed in: there is no token to fetch. */
  setAuth(_fetchToken: unknown, onChange?: (isAuthenticated: boolean) => void) {
    onChange?.(true)
  }

  clearAuth() {}

  connectionState() {
    return {
      hasInflightRequests: false,
      isWebSocketConnected: true,
      timeOfOldestInflightRequest: null,
      hasEverConnected: true,
      connectionCount: 1,
      connectionRetries: 0,
      inflightMutations: 0,
      inflightActions: 0,
    }
  }

  subscribeToConnectionState() {
    return () => undefined
  }

  async close() {
    this.closed = true
  }

  get isClosed() {
    return this.closed
  }
}

let sharedClient: SandboxConvexClient | null = null

/** The tab's one Sandbox client, typed as the ConvexReactClient the providers take. */
export function getSandboxConvexClient(): ConvexReactClient {
  sharedClient ??= new SandboxConvexClient()
  return sharedClient as unknown as ConvexReactClient
}

/** Drops the tab's Sandbox client (Retry after a failed start): the next mount reads afresh. */
export function resetSandboxConvexClient() {
  void sharedClient?.close()
  sharedClient = null
}

"use client"

/**
 * React bindings for the in-browser sandbox backend, with the same contract the app's
 * components were written against: `useQuery` returns `undefined` while loading and
 * re-renders whenever the visitor's data changes; `useMutation` returns an async function.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useDeferredValue, useMemo, useSyncExternalStore } from "react"
import {
  getFunctionName,
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
} from "@sandbox/app/lib/sandbox-engine/_generated/api"
import { sameValue } from "@/app/lib/same-value"
import { applyTogether, followChanges } from "./live-reads"
import { getSandboxEngine, isLiveReadPath, runSandboxMutation, runSandboxQuery, sandboxClient } from "./client"

type EntryState = { key: string; value: any; error: unknown; loaded: boolean }
type Entry = {
  path: string
  args: Record<string, unknown>
  state: EntryState
  listeners: Set<() => void>
  inflight: number
}

const entries = new Map<string, Entry>()
let engineHooked = false

function hookEngine() {
  if (engineHooked || typeof window === "undefined") return
  engineHooked = true
  void getSandboxEngine()
    .then((engine) =>
      followChanges(engine, () => {
        for (const entry of entries.values()) {
          if (!isLiveReadPath(entry.path)) continue
          if (entry.listeners.size > 0) load(entry)
          else entries.delete(keyOf(entry.path, entry.args))
        }
      }),
    )
    .catch((error) => console.error("[sandbox] engine failed to start", error))
}

const keyOf = (path: string, args: Record<string, unknown>) => `${path}|${JSON.stringify(args)}`

function setState(entry: Entry, state: EntryState) {
  entry.state = state
  for (const listener of [...entry.listeners]) listener()
}

function load(entry: Entry) {
  const ticket = ++entry.inflight
  runSandboxQuery(entry.path, entry.args).then(
    (value) => {
      applyTogether(() => {
        if (ticket !== entry.inflight) return
        if (entry.state.loaded && !entry.state.error && sameValue(entry.state.value, value)) return
        setState(entry, { ...entry.state, value, error: undefined, loaded: true })
      })
    },
    (error) => {
      applyTogether(() => {
        if (ticket === entry.inflight) setState(entry, { ...entry.state, value: undefined, error, loaded: true })
      })
    },
  )
}

function entryFor(path: string, args: Record<string, unknown>): Entry {
  const key = keyOf(path, args)
  let entry = entries.get(key)
  if (!entry) {
    entry = {
      path,
      args,
      state: { key, value: undefined, error: undefined, loaded: false },
      listeners: new Set(),
      inflight: 0,
    }
    entries.set(key, entry)
    if (typeof window !== "undefined") load(entry)
  }
  return entry
}

const SKIP_STATE: EntryState = { key: "", value: undefined, error: undefined, loaded: false }
const noopSubscribe = () => () => {}

export function useQuery<Ref extends FunctionReference>(
  ref: Ref,
  ...rest: [args?: FunctionArgs<Ref> | "skip"]
): FunctionReturnType<Ref> | undefined {
  const args = rest[0]
  const path = getFunctionName(ref)
  const skip = args === "skip"
  const argsKey = skip ? "skip" : JSON.stringify(args ?? {})
  hookEngine()

  const entry = useMemo(
    () => (skip ? null : entryFor(path, JSON.parse(argsKey) as Record<string, unknown>)),
    // Keyed on the serialized args so a new-but-equal args object reuses the subscription.
    [path, argsKey],
  )
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!entry) return () => {}
      entry.listeners.add(listener)
      if (!entries.has(keyOf(entry.path, entry.args))) {
        entries.set(keyOf(entry.path, entry.args), entry)
        load(entry)
      }
      return () => entry.listeners.delete(listener)
    },
    [entry],
  )
  // The server's read and the hydrating render's are this entry's unanswered state itself: the same object the browser
  // reads next, so a page never draws again, in one blocking pass, just for having hydrated.
  const latest = useSyncExternalStore(
    entry ? subscribe : noopSubscribe,
    () => (entry ? entry.state : SKIP_STATE),
    () => (entry && !entry.state.loaded ? entry.state : SKIP_STATE),
  )
  // A new answer draws in small steps, so a tap or a scroll never waits for the page to redraw around it.
  const drawn = useDeferredValue(latest)
  // Never another read's answer: with new arguments the new read's own state shows at once.
  const state = drawn.key === latest.key ? drawn : latest
  if (state.error) throw state.error
  return state.value
}

export function useMutation<Ref extends FunctionReference>(ref: Ref) {
  const path = getFunctionName(ref)
  return useMemo(() => {
    const run = (args: FunctionArgs<Ref> = {} as FunctionArgs<Ref>): Promise<FunctionReturnType<Ref>> =>
      runSandboxMutation(path, args as Record<string, unknown>)
    return Object.assign(run, { withOptimisticUpdate: () => run })
  }, [path])
}

export function useConvex() {
  return sandboxClient
}

/** There is no sign-in: the sandbox wallet is always the authenticated identity. */
export function useConvexAuth() {
  return { isLoading: false, isAuthenticated: true }
}

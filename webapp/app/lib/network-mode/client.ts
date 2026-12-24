"use client"

import { createContext, createElement, useContext, useEffect, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react"
import {
  isNetworkModeDeployed,
  isNetworkModeRolloutEnabled,
  LAST_CHAIN_MODE_COOKIE,
  LAST_CHAIN_MODE_COOKIE_SECONDS,
  LAST_CHAIN_MODE_STORAGE_KEY,
  NETWORK_MODE_COOKIE,
  NETWORK_MODE_STORAGE_KEY,
  parseNetworkMode,
  type NetworkModeId,
} from "./modes"

/**
 * Remembers the chain mode an onboarded wallet uses in this browser, so a new tab opens there instead of Sandbox
 * (`networkModeBootstrapScript`).
 */
export function rememberChainMode(mode: NetworkModeId) {
  if (mode === "sandbox") return
  try {
    if (window.localStorage.getItem(LAST_CHAIN_MODE_STORAGE_KEY) === mode) return
    window.localStorage.setItem(LAST_CHAIN_MODE_STORAGE_KEY, mode)
    document.cookie = `${LAST_CHAIN_MODE_COOKIE}=${mode}; path=/; max-age=${LAST_CHAIN_MODE_COOKIE_SECONDS}; SameSite=Lax`
  } catch {
    // Storage blocked: new tabs open on the default.
  }
}

const MODE_ATTRIBUTE = "data-network-mode"

const NetworkModeContext = createContext<NetworkModeId | null>(null)

const modeListeners = new Set<() => void>()

/** Calls `listener` after a new mode is on screen (module-level stores that derive from the mode). */
export function onNetworkModeChange(listener: () => void): () => void {
  modeListeners.add(listener)
  return () => {
    modeListeners.delete(listener)
  }
}

/**
 * Provides the mode the server rendered this page for (from the tab's cookie). A switch refreshes
 * the server render, so the value changes in the same commit as the new server data.
 *
 * `<html data-network-mode>` follows the value while the tree renders, so module-level readers
 * (`currentNetworkMode`) agree with the components below on the first render of a new mode.
 */
export function NetworkModeProvider({ mode, children }: { mode: NetworkModeId | null; children: ReactNode }) {
  if (mode && typeof document !== "undefined" && document.documentElement.getAttribute(MODE_ATTRIBUTE) !== mode) {
    document.documentElement.setAttribute(MODE_ATTRIBUTE, mode)
  }
  useLayoutEffect(() => {
    if (!mode) return
    document.documentElement.setAttribute(MODE_ATTRIBUTE, mode)
    for (const listener of [...modeListeners]) listener()
  }, [mode])
  // The cookie is shared by every tab: the tab being used writes its own mode back before it fetches, or a switch in
  // another tab would hand this one the other network's page (a search result opening a 404).
  useEffect(() => {
    if (!mode) return
    const claim = () => {
      if (!networkSwitchState() && document.visibilityState === "visible") document.cookie = `${NETWORK_MODE_COOKIE}=${mode}; path=/; SameSite=Lax`
    }
    const events = ["focus", "pointerdown", "keydown"] as const
    for (const name of events) window.addEventListener(name, claim, true)
    document.addEventListener("visibilitychange", claim)
    return () => {
      for (const name of events) window.removeEventListener(name, claim, true)
      document.removeEventListener("visibilitychange", claim)
    }
  }, [mode])
  return createElement(NetworkModeContext.Provider, { value: mode }, children)
}

/** The mode this page renders, or null with the rollout flag off. Changes when a switch lands. */
export function useNetworkMode(): NetworkModeId | null {
  return useContext(NetworkModeContext)
}

export function useIsSandbox(): boolean {
  return useNetworkMode() === "sandbox"
}

/** The page's mode outside React (module-level clients, adapters). Null on the server or with the flag off. */
export function currentNetworkMode(): NetworkModeId | null {
  if (!isNetworkModeRolloutEnabled() || typeof document === "undefined") return null
  return parseNetworkMode(document.documentElement.getAttribute(MODE_ATTRIBUTE))
}

export function isSandboxPage(): boolean {
  return currentNetworkMode() === "sandbox"
}

/**
 * `isSandboxPage` as it was when the component mounted, for a hook that branches on it. During a switch the outgoing
 * tree can render once more after `<html data-network-mode>` has changed: reading the page then took the other branch,
 * so React saw the hooks change order and the session crashed on its way out (24 Dec).
 */
export function useSandboxPage(): boolean {
  const [sandbox] = useState(isSandboxPage)
  return sandbox
}

/**
 * A switch in progress. `loading` until the new mode is on screen (and, in Sandbox, the tab's
 * engine is up); `slow` after 20 seconds; `failed` when the Sandbox engine fails to start.
 */
export type NetworkSwitch = {
  target: NetworkModeId
  from: NetworkModeId | null
  startedAt: number
  /** A first Sandbox visit in this tab: the switch funds a new $1M portfolio. */
  funding: boolean
  phase: "loading" | "slow" | "failed"
}

const switchListeners = new Set<() => void>()
let active: NetworkSwitch | null = null
let generation = 0

function notifySwitch() {
  for (const listener of [...switchListeners]) listener()
}

function subscribeSwitch(listener: () => void) {
  switchListeners.add(listener)
  return () => {
    switchListeners.delete(listener)
  }
}

export function networkSwitchState(): NetworkSwitch | null {
  return active
}

/** The switch in progress, or null. */
export function useNetworkSwitch(): NetworkSwitch | null {
  return useSyncExternalStore(subscribeSwitch, networkSwitchState, () => null)
}

/** Bumped by Retry so the mode's client tree mounts again from scratch. */
export function useNetworkModeGeneration(): number {
  return useSyncExternalStore(
    subscribeSwitch,
    () => generation,
    () => 0,
  )
}

/** The mode the header shows: a switch's destination from the moment it is picked, else the page's mode. */
export function useDisplayedNetworkMode(): NetworkModeId | null {
  const mode = useNetworkMode()
  const pending = useNetworkSwitch()
  return mode ? (pending?.target ?? mode) : null
}

/**
 * Starts a switch: saves the tab's mode and mirrors it into the session cookie, so the next server
 * render (the caller's router refresh) renders the new mode. Returns false when `target` is
 * already the mode on screen or on its way.
 */
export function beginNetworkSwitch(
  target: NetworkModeId,
  from: NetworkModeId | null,
  options: { funding?: boolean; now?: number } = {},
): boolean {
  if (typeof window === "undefined") return false
  if (target === (active?.target ?? from)) return false
  try {
    window.sessionStorage.setItem(NETWORK_MODE_STORAGE_KEY, target)
  } catch {
    // Storage blocked: the cookie below still carries the mode for this tab's server renders.
  }
  document.cookie = `${NETWORK_MODE_COOKIE}=${target}; path=/; SameSite=Lax`
  active = { target, from, startedAt: options.now ?? Date.now(), funding: options.funding ?? false, phase: "loading" }
  notifySwitch()
  return true
}

/** Marks the switch slow or failed (the inline banner offers Retry and a way back). */
export function setNetworkSwitchPhase(phase: NetworkSwitch["phase"]) {
  if (!active || active.phase === phase) return
  // A failure stays a failure until Retry.
  if (active.phase === "failed" && phase === "slow") return
  active = { ...active, phase }
  notifySwitch()
}

/** Retry: the same destination, with its client tree mounted again. */
export function restartNetworkSwitch(now = Date.now()) {
  if (!active) return
  generation += 1
  active = { ...active, phase: "loading", startedAt: now }
  notifySwitch()
}

/** The switch landed (or was dismissed). */
export function finishNetworkSwitch() {
  if (!active) return
  active = null
  notifySwitch()
}

/**
 * True when this tab's network mode has no deployment in this build: its reads never answer, so
 * screens show their empty state at once instead of waiting.
 */
export function useNetworkModeUndeployed(): boolean {
  const mode = useNetworkMode()
  return mode !== null && !isNetworkModeDeployed(mode)
}

/**
 * Whether a mode has its deployment data in this build. Sandbox always does; a chain mode needs the build's chain id
 * for it (`isNetworkModeDeployed`) and a services/convex deployment (NEXT_PUBLIC_CONVEX_URL), which a Sepolia build
 * lacks until its Convex deployment is set up. Env is read on each call (the bundler inlines it by name).
 */
export function isNetworkModeConnected(mode: NetworkModeId): boolean {
  if (mode === "sandbox") return true
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL
  return isNetworkModeDeployed(mode) && Boolean(convexUrl && /^https?:\/\//.test(convexUrl))
}

/** The page's chain mode when it has no deployment data in this build, else null (and null with the rollout off). */
export function useUnconnectedNetworkMode(): NetworkModeId | null {
  const mode = useNetworkMode()
  return mode && !isNetworkModeConnected(mode) ? mode : null
}

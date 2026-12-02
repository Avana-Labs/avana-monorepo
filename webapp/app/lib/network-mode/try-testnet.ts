"use client"

import { useCallback, useEffect, useSyncExternalStore } from "react"
import { useSiweToken } from "@/app/lib/siwe/use-siwe-auth"
import { markGetStartedIntent, useGetStarted } from "@/app/lib/web3/get-started-intent"
import { useNetworkMode, useNetworkSwitch } from "./client"
import { parseNetworkMode, type NetworkModeId } from "./modes"
import { useSwitchNetworkMode } from "./use-switch-network-mode"

/**
 * From Sandbox to the real testnet: the Sandbox notice's action and the one-time invitation both switch the tab to
 * Ethereum Sepolia (never Base Sepolia) and, once the switch has landed, open the wallet's connect and sign-in, which
 * leads into the testnet's one onboarding page.
 */

export const TESTNET_INVITE_MODE: NetworkModeId = "ethereum-sepolia"

// ─── Connect once the switch has landed ───

let connectRequest: NetworkModeId | null = null
const requestListeners = new Set<() => void>()

function setConnectRequest(next: NetworkModeId | null) {
  connectRequest = next
  for (const listener of [...requestListeners]) listener()
}

function subscribeRequest(listener: () => void) {
  requestListeners.add(listener)
  return () => {
    requestListeners.delete(listener)
  }
}

/** Opens the wallet's connect once the tab is on `mode` (asked before the switch to it starts). */
export function requestConnectAfterSwitch(mode: NetworkModeId) {
  setConnectRequest(mode)
}

/** In the site chrome: opens connect for a pending request once its mode is on screen and no switch is running. */
export function useConnectAfterSwitch() {
  const mode = useNetworkMode()
  const pending = useNetworkSwitch()
  const request = useSyncExternalStore(
    subscribeRequest,
    () => connectRequest,
    () => null,
  )
  const getStarted = useGetStarted()
  useEffect(() => {
    if (!request || pending || mode !== request) return
    setConnectRequest(null)
    getStarted()
  }, [getStarted, mode, pending, request])
}

// ─── The one-time invitation in Sandbox ───

/** localStorage: "dismissed", "accepted" or "visited" (the tab was on a Sepolia network). Present: never shown again. */
export const TESTNET_INVITE_STORAGE_KEY = "avana.sandbox-testnet-invite"
/** sessionStorage: when this tab first rendered Sandbox, so a reload keeps the clock. */
export const SANDBOX_SINCE_STORAGE_KEY = "avana.sandbox-since"
/** About a minute and a half in Sandbox. */
export const TESTNET_INVITE_AFTER_MS = 90_000

export function testnetInviteSeen(): boolean {
  try {
    return window.localStorage.getItem(TESTNET_INVITE_STORAGE_KEY) !== null
  } catch {
    // Storage blocked: never show it, rather than on every page load.
    return true
  }
}

export function markTestnetInviteSeen(reason: "dismissed" | "accepted" | "visited") {
  try {
    if (window.localStorage.getItem(TESTNET_INVITE_STORAGE_KEY) === null) {
      window.localStorage.setItem(TESTNET_INVITE_STORAGE_KEY, reason)
    }
  } catch {
    // Storage blocked: nothing to remember.
  }
}

/** When this tab entered Sandbox (set on first call). */
export function sandboxSince(now = Date.now()): number {
  try {
    const saved = Number(window.sessionStorage.getItem(SANDBOX_SINCE_STORAGE_KEY))
    if (Number.isFinite(saved) && saved > 0 && saved <= now) return saved
    window.sessionStorage.setItem(SANDBOX_SINCE_STORAGE_KEY, String(now))
  } catch {
    // Storage blocked: count from this page load.
  }
  return now
}

/** Whether this build lists Ethereum Sepolia, the only network the invitation offers. */
export function isTestnetInviteAvailable(): boolean {
  return parseNetworkMode(TESTNET_INVITE_MODE) !== null
}

/**
 * Switch to Ethereum Sepolia and open the wallet's connect when it has landed; null when this build does not list
 * Ethereum Sepolia. A wallet already signed in skips the connect: the signed-in gate opens the onboarding page when
 * this wallet has not entered the testnet yet (the Get Started intent), and keeps the page otherwise.
 */
export function useTryRealTestnet(): (() => void) | null {
  const { switchTo } = useSwitchNetworkMode()
  const signedIn = useSiweToken() !== null
  const go = useCallback(() => {
    markTestnetInviteSeen("accepted")
    if (signedIn) markGetStartedIntent()
    else requestConnectAfterSwitch(TESTNET_INVITE_MODE)
    switchTo(TESTNET_INVITE_MODE)
  }, [signedIn, switchTo])
  return isTestnetInviteAvailable() ? go : null
}

/** Test reset. */
export function resetTryTestnetForTests() {
  connectRequest = null
}

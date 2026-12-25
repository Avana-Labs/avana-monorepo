"use client"

import { useCallback, useEffect, useSyncExternalStore } from "react"
import { useSiweToken } from "@/app/lib/siwe/use-siwe-auth"
import { markGetStartedIntent, useGetStarted } from "@/app/lib/web3/get-started-intent"
import { isNetworkModeConnected, useNetworkMode, useNetworkSwitch } from "./client"
import { defaultChainMode, networkModeFor, type NetworkModeId } from "./modes"
import { useSwitchNetworkMode } from "./use-switch-network-mode"

/** From Sandbox to the real testnet: the Sandbox notice's action switches the tab to the build's chain mode and, once the switch has landed, opens the wallet's connect and sign-in, which leads into the testnet's one onboarding page. */

export function tryTestnetMode(): NetworkModeId | null {
  return defaultChainMode()
}

export function tryTestnetName(): string | null {
  const mode = tryTestnetMode()
  if (!mode) return null
  const entry = networkModeFor(mode)
  return entry.shortLabel ?? entry.label
}

/** Null when the build deploys none, so it never lands on a mode with no deployment, as it did with Ethereum Sepolia in a build without it (R7). */
export function testnetInviteMode(): NetworkModeId | null {
  return defaultChainMode()
}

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

export function requestConnectAfterSwitch(mode: NetworkModeId) {
  setConnectRequest(mode)
}

/** In the site chrome: opens connect for a pending request once its mode is on screen and no switch is running. */
export function useConnectAfterSwitch(enabled = true) {
  const mode = useNetworkMode()
  const pending = useNetworkSwitch()
  const request = useSyncExternalStore(
    subscribeRequest,
    () => connectRequest,
    () => null,
  )
  const getStarted = useGetStarted()
  useEffect(() => {
    if (!enabled || !request || pending || mode !== request) return
    setConnectRequest(null)
    if (isNetworkModeConnected(mode)) getStarted()
  }, [enabled, getStarted, mode, pending, request])
}

/** A wallet already signed in skips the connect: the signed-in gate opens the onboarding page when this wallet has not entered the testnet yet (the Get Started intent), and keeps the page otherwise. */
export function useTryRealTestnet(): (() => void) | null {
  const { switchTo } = useSwitchNetworkMode()
  const signedIn = useSiweToken() !== null
  const target = tryTestnetMode()
  const go = useCallback(() => {
    if (!target) return
    if (signedIn) markGetStartedIntent()
    else requestConnectAfterSwitch(target)
    switchTo(target)
  }, [signedIn, switchTo, target])
  return target ? go : null
}

export function resetTryTestnetForTests() {
  connectRequest = null
}

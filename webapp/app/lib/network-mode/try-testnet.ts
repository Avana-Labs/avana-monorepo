"use client"

import { useCallback, useEffect, useSyncExternalStore } from "react"
import { useSiweToken } from "@/app/lib/siwe/use-siwe-auth"
import { markGetStartedIntent, useGetStarted } from "@/app/lib/web3/get-started-intent"
import { isNetworkModeConnected, useNetworkMode, useNetworkSwitch } from "./client"
import { availableNetworkModes, defaultChainMode, type NetworkModeId } from "./modes"
import { useSwitchNetworkMode } from "./use-switch-network-mode"

/**
 * From Sandbox to the real testnet: the Sandbox notice's action switches the tab to Ethereum Sepolia and, once the
 * switch has landed, opens the wallet's connect and sign-in, which leads into the testnet's one onboarding page.
 * Visitors switch themselves: nothing prompts them on a timer (2 Dec 2026).
 */

/** The real testnet the Sandbox notice opens, Ethereum Sepolia (M14). */
const TRY_TESTNET_MODE: NetworkModeId = "ethereum-sepolia"

/** The notice's name for it: "Try the real testnet on Sepolia", the header switch's short name. Untranslated. */
export const TRY_TESTNET_NAME = "Sepolia"

/**
 * The chain mode the Sandbox notice switches to: Ethereum Sepolia, in every build. A build without the Sepolia
 * deployment (a developer build on the local chain) shows the read-only empty states of a chain mode with no
 * deployment there (`useNetworkModeUndeployed`), while its header switch and /onboarding keep the build's deployed
 * chain mode (Anvil). Null when the build does not list it, since a tab could not stay on an unlisted mode.
 */
export function tryTestnetMode(): NetworkModeId | null {
  return availableNetworkModes().some((mode) => mode.id === TRY_TESTNET_MODE) ? TRY_TESTNET_MODE : null
}

/**
 * The chain mode /onboarding switches to: the header switch's chain mode when this build deploys it, else its first
 * deployed chain mode (`defaultChainMode`). Null when the build deploys none, so it never lands on a mode with no
 * deployment, as it did with Ethereum Sepolia in a build without it (R7).
 */
export function testnetInviteMode(): NetworkModeId | null {
  return defaultChainMode()
}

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
    // A mode with no deployment data here shows its "coming soon" panel: no wallet connect over it.
    if (isNetworkModeConnected(mode)) getStarted()
  }, [enabled, getStarted, mode, pending, request])
}

/**
 * Switch to Ethereum Sepolia and open the wallet's connect when it has landed; null when this build does not list it.
 * A wallet already signed in skips the connect: the signed-in gate opens the onboarding page when this wallet has not
 * entered the testnet yet (the Get Started intent), and keeps the page otherwise.
 */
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

/** Test reset. */
export function resetTryTestnetForTests() {
  connectRequest = null
}

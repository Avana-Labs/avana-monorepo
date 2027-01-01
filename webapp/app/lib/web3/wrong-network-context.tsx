"use client"

import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react"
import { chainIds, defaultChainKey, walletChainName } from "@/app/lib/chains"

// The default chain as `target-chain.ts` names it (TARGET_CHAIN_ID, TARGET_CHAIN_NAME), without the chain definitions it
// imports: an action page reads this on both networks.
const TARGET_KEY = defaultChainKey()
const TARGET_CHAIN_ID = chainIds()[TARGET_KEY]
const TARGET_CHAIN_NAME = walletChainName(TARGET_KEY)

/**
 * Wrong-network state, published by the (lazily-mounted) wallet provider and read by the
 * wrong-network banner and the action-page submit guard.
 *
 * This module is deliberately wagmi-free: the guard is reached statically from the home
 * home page (which embeds the borrow client), so importing wagmi here would drag the wallet
 * SDK back onto the guest critical path. Instead the wagmi hook runs INSIDE the mounted
 * `Web3Provider`, which feeds this context; consumers outside a mounted provider read the
 * inert default (a guest with no wallet can't be on the wrong network).
 */
export type WrongNetworkState = {
  isWrongNetwork: boolean
  targetChainName: string
  targetChainId: number
  walletChainName: string | null
  isSwitching: boolean
  switchError: string | null
  switchToTargetChain: () => Promise<boolean>
}

const INERT: WrongNetworkState = {
  isWrongNetwork: false,
  targetChainName: TARGET_CHAIN_NAME,
  targetChainId: TARGET_CHAIN_ID,
  walletChainName: null,
  isSwitching: false,
  switchError: null,
  switchToTargetChain: async () => false,
}

const WrongNetworkContext = createContext<WrongNetworkState | null>(null)

export function WrongNetworkStateProvider({ value, children }: { value: WrongNetworkState; children: ReactNode }) {
  return <WrongNetworkContext.Provider value={value}>{children}</WrongNetworkContext.Provider>
}

// The wallet SDK is mounted as a SIBLING of the app (so mounting it never remounts the app), which means it cannot be an ancestor of the action pages.
let published: WrongNetworkState | null = null
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const getSnapshot = () => published
const getServerSnapshot = () => null

export function publishWrongNetworkState(state: WrongNetworkState | null) {
  published = state
  for (const listener of listeners) listener()
}

export function useWrongNetworkState(): WrongNetworkState {
  const fromContext = useContext(WrongNetworkContext)
  const fromStore = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
  return fromContext ?? fromStore ?? INERT
}

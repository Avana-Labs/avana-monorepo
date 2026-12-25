"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { getSiweSession, subscribeSiwe } from "@/app/lib/siwe/auth-store"
import { useSiweToken } from "@/app/lib/siwe/use-siwe-auth"
import { IS_DEV_SHORTCUT_MODE } from "@/app/lib/test-mode"
import { scheduleIdle } from "./schedule-idle"

/** Guests who never connect never download it. */
type WalletGate = {
  active: boolean
  connect: () => void
  openRequest: number
  activate: () => void
  consumeAutoOpen: () => boolean
  peekAutoOpen: () => boolean
  modalOpen: boolean
  setModalOpen: (open: boolean) => void
}

const WalletGateContext = createContext<WalletGate | null>(null)

let web3ModulePromise: Promise<typeof import("@/app/lib/web3/web3-provider")> | null = null
export function loadWeb3Module() {
  if (!web3ModulePromise) {
    web3ModulePromise = import("@/app/lib/web3/web3-provider")
  }
  return web3ModulePromise
}
const preloadWeb3 = loadWeb3Module

export function WalletGateProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [openRequest, setOpenRequest] = useState(0)
  const autoOpenRef = useRef(false)
  const activatedRef = useRef(false)

  const goActive = useCallback((autoOpen: boolean) => {
    if (autoOpen) autoOpenRef.current = true
    if (activatedRef.current) return
    activatedRef.current = true
    void preloadWeb3().then(() => setActive(true))
  }, [])

  const activate = useCallback(() => goActive(false), [goActive])
  const connect = useCallback(() => {
    autoOpenRef.current = true
    if (activatedRef.current) setOpenRequest((count) => count + 1)
    else goActive(true)
  }, [goActive])

  const consumeAutoOpen = useCallback(() => {
    const value = autoOpenRef.current
    autoOpenRef.current = false
    return value
  }, [])

  const peekAutoOpen = useCallback(() => autoOpenRef.current, [])

  // Returning signed-in users: a persisted SIWE token means the wallet stack is worth mounting (account pill, wrong-network detection, disconnect).
  useEffect(() => {
    if (IS_DEV_SHORTCUT_MODE) return
    // Wait for `load` first: the ~500KB (gzipped) SDK otherwise starts downloading during hydration and starves the session/Convex chunks and the Convex WebSocket handshake on slow links (measured: +3s to first content for returning users on a throttled mobile).
    let cancelIdle = () => {}
    const startWhenSettled = () => {
      cancelIdle = scheduleIdle(activate, 8000)
    }
    const hasToken = getSiweSession() != null
    if (hasToken && document.readyState === "complete") startWhenSettled()
    else if (hasToken) window.addEventListener("load", startWhenSettled, { once: true })
    // A token can also appear later — e.g. sign-in completing in another tab.
    const unsubscribe = subscribeSiwe(() => {
      if (getSiweSession() != null) activate()
    })
    return () => {
      window.removeEventListener("load", startWhenSettled)
      cancelIdle()
      unsubscribe()
    }
  }, [activate])

  const value = useMemo<WalletGate>(
    () => ({ active, connect, openRequest, activate, consumeAutoOpen, peekAutoOpen, modalOpen, setModalOpen }),
    [active, connect, openRequest, activate, consumeAutoOpen, peekAutoOpen, modalOpen],
  )

  return <WalletGateContext.Provider value={value}>{children}</WalletGateContext.Provider>
}

export function useOptionalWalletGate(): WalletGate | null {
  return useContext(WalletGateContext)
}

/** Restore a signed-in wallet when the user opens a dedicated transaction screen. */
export function useWarmActionWallet(onActionScreen: boolean) {
  const activate = useOptionalWalletGate()?.activate
  const wallet = useSiweToken()?.wallet
  useEffect(() => {
    if (onActionScreen && wallet) activate?.()
  }, [activate, onActionScreen, wallet])
}

export function useWalletGate(): WalletGate {
  const ctx = useContext(WalletGateContext)
  if (!ctx) {
    throw new Error("useWalletGate must be used within a WalletGateProvider")
  }
  return ctx
}

"use client"

import { useEffect } from "react"
import dynamic from "next/dynamic"
import {
  useAccountPanelSlots,
  useAccountPanelWarm,
  warmAccountPanel,
} from "@/app/components/site-chrome/account-panel-slots"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"

const AccountPanelData = dynamic(
  () => import("@/app/components/account-panel-data").then((mod) => mod.AccountPanelData),
  { ssr: false },
)

/** The longest a signed-in page waits for an idle moment before it starts settling the panel's total. */
const IDLE_FALLBACK_MS = 3_000

/**
 * Sits in the page tree, below the product sessions, prices and the display currency, and draws the open account
 * panel's live parts into its slots (`account-panel-slots.ts`). Once a signed-in page is idle (or sooner, when the
 * account trigger is reached) the panel's total starts settling, so the first click opens the panel on it (UX8).
 */
export function AccountPanelDataHost() {
  const slots = useAccountPanelSlots()
  const warm = useAccountPanelWarm()
  const { isSignedIn } = useSiweAuth()
  useEffect(() => {
    if (!isSignedIn) return
    if (typeof window.requestIdleCallback !== "function") {
      const id = window.setTimeout(warmAccountPanel, IDLE_FALLBACK_MS)
      return () => window.clearTimeout(id)
    }
    const id = window.requestIdleCallback(warmAccountPanel, { timeout: IDLE_FALLBACK_MS })
    return () => window.cancelIdleCallback(id)
  }, [isSignedIn])
  if (!isSignedIn || (slots.length === 0 && !warm)) return null
  return <AccountPanelData slots={slots} />
}

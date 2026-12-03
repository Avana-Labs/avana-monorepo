"use client"

import dynamic from "next/dynamic"
import { useAccountPanelSlots } from "@/app/components/site-chrome/account-panel-slots"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"

const AccountPanelData = dynamic(
  () => import("@/app/components/account-panel-data").then((mod) => mod.AccountPanelData),
  { ssr: false },
)

/**
 * Sits in the page tree, below the product sessions, prices and the display currency, and draws the open account
 * panel's live parts into its slots (`account-panel-slots.ts`). Nothing loads until a signed-in wallet opens it.
 */
export function AccountPanelDataHost() {
  const slots = useAccountPanelSlots()
  const { isSignedIn } = useSiweAuth()
  if (!isSignedIn || slots.length === 0) return null
  return <AccountPanelData slots={slots} />
}

"use client"

import dynamic from "next/dynamic"
import { useCallback, useEffect, useRef, useState } from "react"
import { networkSwitchState, useNetworkMode } from "@/app/lib/network-mode/client"
import { useSiweToken } from "@/app/lib/siwe/use-siwe-auth"
import { useOptionalWalletGate } from "@/app/lib/web3/wallet-gate"
import {
  isTestnetInviteAvailable,
  markTestnetInviteSeen,
  sandboxSince,
  TESTNET_INVITE_AFTER_MS,
  testnetInviteSeen,
  useTryRealTestnet,
} from "@/app/lib/network-mode/try-testnet"

// The card loads only when it is shown.
const SandboxTestnetInviteDialog = dynamic(
  () => import("./sandbox-testnet-invite-dialog").then((mod) => mod.SandboxTestnetInviteDialog),
  { ssr: false },
)

/** While the invitation waits for a free moment (a wallet's connect or another dialog open), it looks again this often. */
export const TESTNET_INVITE_RECHECK_MS = 5_000

/** Another dialog is open (search, pickers, the wallet's connect): the invitation never covers one. */
function anotherDialogOpen(): boolean {
  return document.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"]') !== null
}

/**
 * After about a minute and a half in Sandbox with no wallet signed in, invites the visitor once to the real testnet on
 * Ethereum Sepolia. Never shown again in this browser once dismissed or accepted, or after any visit to a Sepolia
 * network; never while a wallet is signed in, a switch runs, or another dialog is open.
 */
export function SandboxTestnetInvite() {
  const mode = useNetworkMode()
  const signedIn = useSiweToken() !== null
  const gate = useOptionalWalletGate()
  const tryRealTestnet = useTryRealTestnet()
  const [open, setOpen] = useState(false)
  // Read inside the timer, so a sign-in or a dialog opening while it waits is seen.
  const blocked = useRef(false)
  blocked.current = signedIn || Boolean(gate?.modalOpen)

  useEffect(() => {
    if (mode === "ethereum-sepolia" || mode === "base-sepolia") markTestnetInviteSeen("visited")
  }, [mode])

  useEffect(() => {
    if (mode !== "sandbox" || !isTestnetInviteAvailable() || testnetInviteSeen()) return
    let timer = 0
    const check = () => {
      if (testnetInviteSeen()) return
      if (blocked.current || networkSwitchState() !== null || anotherDialogOpen()) {
        timer = window.setTimeout(check, TESTNET_INVITE_RECHECK_MS)
        return
      }
      setOpen(true)
    }
    timer = window.setTimeout(check, Math.max(0, sandboxSince() + TESTNET_INVITE_AFTER_MS - Date.now()))
    return () => window.clearTimeout(timer)
  }, [mode])

  // A sign-in or a switch away from Sandbox while it is open closes it without counting as an answer.
  useEffect(() => {
    if (open && (signedIn || mode !== "sandbox")) setOpen(false)
  }, [mode, open, signedIn])

  const dismiss = useCallback(() => {
    markTestnetInviteSeen("dismissed")
    setOpen(false)
  }, [])
  const enter = useCallback(() => {
    setOpen(false)
    tryRealTestnet?.()
  }, [tryRealTestnet])

  if (!open || !tryRealTestnet) return null
  return <SandboxTestnetInviteDialog onDismiss={dismiss} onEnter={enter} />
}

"use client"

import { useEffect, useRef, useState } from "react"
import { ConnectKitButton, useSIWE } from "connectkit"
import { useAccount, useDisconnect } from "wagmi"
import { ChevronDown } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { useWrongNetwork } from "@/app/lib/web3/use-wrong-network"
import { useWalletGate } from "@/app/lib/web3/wallet-gate"
import { markGetStartedIntent } from "@/app/lib/web3/get-started-intent"
import { AccountPanelMenu } from "@/app/components/site-chrome/account-panel"
import { ConnectWalletPanel } from "@/app/components/site-chrome/connect-wallet-panel"
import {
  WALLET_CTA_BUTTON,
  WALLET_CTA_LABEL,
  walletButtonClasses,
  type WalletControlSize,
} from "@/app/components/wallet-control-shared"
import { Button } from "@/components/ui/button"

/** Wallets already auto-prompted this page load; the header mounts this control twice. */
const autoSignInPrompted = new Set<string>()

/**
 * How long a sign-in signature may wait unanswered. A request the wallet drops (its account switched while it was
 * open) never settles, so without this the header stayed on "Signing in…" for good; after it the wallet disconnects
 * and Connect shows again.
 */
export const SIGN_IN_TIMEOUT_MS = 120_000

/**
 * Whether this control is the one on screen: the header mounts a desktop control (1024px and up) and a phone one, and
 * only the visible one opens its panel for a Get Started click.
 */
function isOnScreen(size: WalletControlSize): boolean {
  const desktop = typeof window.matchMedia === "function" ? window.matchMedia("(min-width: 1024px)").matches : true
  return size === "desktop" ? desktop : !desktop
}

/**
 * Full wallet control, dynamically loaded ONLY once the wallet SDK is mounted (see
 * `wallet-control.tsx`). Everything in this module statically imports connectkit + wagmi, so
 * it must never be on the critical path for a guest. wagmi + SIWE drive a three-state flow:
 *   not connected  → "Connect" (opens the Connect a wallet panel; its Other wallets opens the ConnectKit modal)
 *   connected only → "Sign in" (runs the SIWE signature once)
 *   signed in      → the avatar and short address, opening the account panel (its Disconnect signs out)
 * Clicking the signed-in control opens the account panel — it never silently signs you out.
 *
 * Connecting during the session chains straight into the SIWE signature, so the user does not
 * have to find and click "Sign in" as a second step. A wallet restored on reload is not prompted
 * (a signature request on page load is unexpected); it keeps the "Sign in" button.
 */

export function ConnectedWalletControl({ size }: { size: WalletControlSize }) {
  const { t } = useTranslation()
  const siwe = useSIWE()
  const isSignedIn = Boolean(siwe?.isSignedIn)
  const signingIn = Boolean(siwe?.isLoading)
  const { isWrongNetwork, targetChainName, isSwitching, switchToTargetChain } = useWrongNetwork()
  const { consumeAutoOpen, openRequest } = useWalletGate()
  const { address: accountAddress, status: accountStatus } = useAccount()
  const { disconnect } = useDisconnect()

  // The latest SIWE and disconnect handles, for the timers below (their identities change between renders).
  const siweRef = useRef(siwe)
  const disconnectRef = useRef(disconnect)
  useEffect(() => {
    siweRef.current = siwe
    disconnectRef.current = disconnect
  })

  // A signature asked of one account while the wallet switches to another never settles: drop it at once, so the
  // auto-prompt below asks the new account (or "Sign in" shows for it).
  const signingForRef = useRef<string | null>(null)
  useEffect(() => {
    if (!signingIn || !isOnScreen(size)) {
      signingForRef.current = null
      return
    }
    const current = accountAddress?.toLowerCase() ?? null
    if (signingForRef.current == null) {
      signingForRef.current = current
      return
    }
    if (current && current !== signingForRef.current) {
      signingForRef.current = null
      siweRef.current?.reset?.()
    }
  }, [accountAddress, signingIn, size])

  // A signature left unanswered ends the attempt: the wallet disconnects and Connect shows again. Only the control on
  // screen keeps the timer, so the header's two controls do not both disconnect.
  useEffect(() => {
    if (!signingIn || !isOnScreen(size)) return
    const timer = window.setTimeout(() => {
      siweRef.current?.reset?.()
      disconnectRef.current()
    }, SIGN_IN_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [signingIn, size])

  // A user-initiated connect goes "connecting" → "connected"; a session restored on reload goes
  // "reconnecting" → "connected" and is left alone. The flag survives a wrong-network detour, so
  // switching chains after connecting still chains into the signature.
  const previousStatusRef = useRef(accountStatus)
  const userConnectedRef = useRef(false)
  useEffect(() => {
    if (accountStatus === "connected" && previousStatusRef.current === "connecting") userConnectedRef.current = true
    if (accountStatus === "disconnected") {
      userConnectedRef.current = false
      // A later connect (same or another wallet) is a new intent and may prompt again.
      autoSignInPrompted.clear()
    }
    previousStatusRef.current = accountStatus

    if (!userConnectedRef.current || accountStatus !== "connected" || !accountAddress || !siwe?.signIn) return
    if (isSignedIn || signingIn || isWrongNetwork) return
    const key = accountAddress.toLowerCase()
    if (autoSignInPrompted.has(key)) return
    autoSignInPrompted.add(key)
    // A rejected signature leaves the "Sign in" button; it is not re-prompted.
    void Promise.resolve(siwe.signIn()).catch(() => undefined)
  }, [accountStatus, accountAddress, isSignedIn, signingIn, isWrongNetwork, siwe])

  const { base, cta, pill } = walletButtonClasses(size)

  // The Connect a wallet panel (H15): the header's panel on desktop, a full-screen sheet on phones.
  const [panelOpen, setPanelOpen] = useState(false)
  const panelVariant = size === "desktop" ? "popover" : "sheet"

  // A Get Started click (this control's mount after the SDK loaded, or `openRequest` when a click elsewhere on the
  // page came while it was mounted) leaves one ask with the gate, which the control on screen takes. It stays pending
  // here while wagmi restores a saved connection, so an effect re-run (StrictMode, a status change) never drops it; a
  // wallet that reconnects needs no panel.
  const pendingOpenRef = useRef(false)
  useEffect(() => {
    if (!isOnScreen(size)) return
    if (consumeAutoOpen()) pendingOpenRef.current = true
    if (!pendingOpenRef.current) return
    if (accountStatus === "connected") {
      pendingOpenRef.current = false
      return
    }
    if (accountStatus === "reconnecting") return
    pendingOpenRef.current = false
    setPanelOpen(true)
  }, [openRequest, accountStatus, consumeAutoOpen, size])

  return (
    <ConnectKitButton.Custom>
      {({ isConnected, show, truncatedAddress, ensName, address }) => {
        if (!isConnected) {
          // Always the same label: a "Connecting…" label only resized the button (shifting the
          // mobile header) without telling the user anything the open panel does not.
          return (
            <ConnectWalletPanel
              variant={panelVariant}
              open={panelOpen}
              onOpenChange={setPanelOpen}
              onOtherWallets={() => {
                setPanelOpen(false)
                show?.()
              }}
            >
              <Button
                type="button"
                {...WALLET_CTA_BUTTON}
                onClick={() => markGetStartedIntent()}
                className={cta}
                aria-label={t(WALLET_CTA_LABEL[size])}
              >
                {t(WALLET_CTA_LABEL[size])}
              </Button>
            </ConnectWalletPanel>
          )
        }
        if (isWrongNetwork) {
          // Block the sign-in gate (and thus every authed action) until the wallet is
          // on the target chain. The switch prompt replaces the normal wallet states.
          const switchLabel = t("Switch to {chain}").replace("{chain}", targetChainName)
          return (
            <button
              type="button"
              onClick={() => void switchToTargetChain()}
              disabled={isSwitching}
              className={cn(
                base,
                "border border-amber-500/40 bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 disabled:opacity-70 dark:text-amber-200",
              )}
              aria-label={switchLabel}
            >
              {isSwitching ? t("Switching…") : t("Wrong network")}
            </button>
          )
        }
        if (!isSignedIn && signingIn) {
          // Waiting on the wallet's signature: still a control, whose menu asks again or disconnects, so a request the
          // wallet lost never leaves the header stuck.
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  {...WALLET_CTA_BUTTON}
                  className={cn(cta, "gap-1.5")}
                  aria-label={t("Signing in…")}
                  data-signing-in=""
                >
                  {t("Signing in…")}
                  <ChevronDown aria-hidden className="size-3.5 shrink-0" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() => {
                    siwe?.reset?.()
                    void Promise.resolve(siwe?.signIn?.()).catch(() => undefined)
                  }}
                >
                  {t("Try again")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    siwe?.reset?.()
                    disconnect()
                  }}
                >
                  {t("Disconnect")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
        if (!isSignedIn) {
          return (
            <Button
              type="button"
              {...WALLET_CTA_BUTTON}
              onClick={() => {
                markGetStartedIntent()
                void Promise.resolve(siwe?.signIn?.()).catch(() => undefined)
              }}
              className={cta}
              aria-label={t("Sign in")}
            >
              {t("Sign in")}
            </Button>
          )
        }
        if (!address) {
          // Signed in with no account address yet (a reconnect still landing): the account's frame, nothing to open.
          return (
            <span className={pill} aria-hidden>
              {ensName ?? truncatedAddress}
            </span>
          )
        }
        return <SignedInAccountMenu size={size} address={address} label={ensName ?? undefined} />
      }}
    </ConnectKitButton.Custom>
  )
}

/** A signed-in wallet's account panel (H15), whose Disconnect disconnects the wallet (and so signs out). */
function SignedInAccountMenu({ size, address, label }: { size: WalletControlSize; address: string; label?: string }) {
  const { disconnect } = useDisconnect()
  return <AccountPanelMenu size={size} address={address} label={label} onDisconnect={() => disconnect()} />
}

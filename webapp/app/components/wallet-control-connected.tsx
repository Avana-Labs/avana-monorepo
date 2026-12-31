"use client"

import { useEffect, useRef } from "react"
import { ConnectKitButton, useModal, useSIWE } from "connectkit"
import { useAccount, useDisconnect } from "wagmi"
import { ChevronDown } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { useWrongNetwork } from "@/app/lib/web3/use-wrong-network"
import { useWalletGate } from "@/app/lib/web3/wallet-gate"
import { markGetStartedIntent } from "@/app/lib/web3/get-started-intent"
import { AccountPanelMenu } from "@/app/components/site-chrome/account-panel"
import { WalletCtaText } from "@/app/components/wallet-cta-text"
import {
  WALLET_CTA_BUTTON,
  WALLET_CTA_LABEL,
  walletButtonClasses,
  type WalletControlSize,
} from "@/app/components/wallet-control-shared"
import { Button } from "@/components/ui/button"
import { parkSiweSession } from "@/app/lib/siwe/auth-store"
import { setSiweSigning } from "@/app/lib/siwe/signing-state"
import { useSiweToken } from "@/app/lib/siwe/use-siwe-auth"
import { requestWalletDisconnect } from "@/app/lib/web3/wallet-disconnect-request"

const autoSignInPrompted = new Set<string>()

/** How long a sign-in signature may wait unanswered. */
export const SIGN_IN_TIMEOUT_MS = 120_000

function isOnScreen(size: WalletControlSize): boolean {
  const desktop = typeof window.matchMedia === "function" ? window.matchMedia("(min-width: 1024px)").matches : true
  return size === "desktop" ? desktop : !desktop
}

/** Everything in this module statically imports connectkit + wagmi, so it must never be on the critical path for a guest. wagmi + SIWE drive a three-state flow: not connected  → "Connect" (opens the ConnectKit wallet modal: a centred card on desktop, its own sheet on phones) connected only → "Sign in" (runs the SIWE signature once) signed in      → the avatar and short address, opening the account panel (its Disconnect signs out) Clicking the signed-in control opens the account panel — it never silently signs you out. */

export function ConnectedWalletControl({ size }: { size: WalletControlSize }) {
  const { t } = useTranslation()
  const siwe = useSIWE()
  const isSignedIn = Boolean(siwe?.isSignedIn)
  const signingIn = Boolean(siwe?.isLoading)
  const { isWrongNetwork, switchToTargetChain } = useWrongNetwork()
  const { consumeAutoOpen, openRequest } = useWalletGate()
  const { address: accountAddress, status: accountStatus } = useAccount()
  const { disconnect } = useDisconnect()
  const sessionWallet = useSiweToken()?.wallet

  const siweRef = useRef(siwe)
  useEffect(() => {
    siweRef.current = siwe
  })

  // A signature asked of one account while the wallet switches to another never settles: drop it at once, so the auto-prompt below asks the new account (or "Sign in" shows for it).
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

  // Buttons outside this tree say "Confirm in wallet" while the signature waits.
  const awaitingSignature = signingIn && !isSignedIn && accountStatus === "connected"
  useEffect(() => {
    if (!isOnScreen(size)) return
    setSiweSigning(awaitingSignature)
    return () => setSiweSigning(false)
  }, [awaitingSignature, size])

  // A signature left unanswered ends the attempt: the wallet stays connected and "Sign in" shows again.
  useEffect(() => {
    if (!signingIn || !isOnScreen(size)) return
    const timer = window.setTimeout(() => {
      siweRef.current?.reset?.()
    }, SIGN_IN_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [signingIn, size])

  // The flag survives a wrong-network detour, so switching chains after connecting still chains into the signature.
  const previousStatusRef = useRef(accountStatus)
  const userConnectedRef = useRef(false)
  useEffect(() => {
    if (accountStatus === "connected" && previousStatusRef.current === "connecting") userConnectedRef.current = true
    if (accountStatus === "disconnected") {
      userConnectedRef.current = false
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

  const { cta, pill } = walletButtonClasses(size)

  // Once signed in, the account panel on the right takes over.
  const { open: modalOpen, setOpen: setModalOpen } = useModal()

  // It stays pending here while wagmi restores a saved connection, so an effect re-run (StrictMode, a status change) never drops it; a wallet that reconnects needs no panel.
  const pendingOpenRef = useRef(false)
  useEffect(() => {
    if (!isOnScreen(size)) return
    if (consumeAutoOpen()) pendingOpenRef.current = true
    if (!pendingOpenRef.current) return
    if (accountStatus === "connected") {
      pendingOpenRef.current = false
      // Get Started on a wallet that is connected but not signed in (its signature turned down earlier, or its
      // connection restored on reload): it asks for the sign-in, as the header's Sign in does, after a network switch
      // when the wallet is on another chain (the auto prompt above then asks). A signed-in wallet asks nothing.
      const key = accountAddress?.toLowerCase()
      const current = siweRef.current
      if (!key || sessionWallet || !current?.signIn || current.isSignedIn || current.isLoading) return
      userConnectedRef.current = true
      autoSignInPrompted.delete(key)
      if (isWrongNetwork) {
        void switchToTargetChain()
        return
      }
      autoSignInPrompted.add(key)
      void Promise.resolve(current.signIn()).catch(() => undefined)
      return
    }
    if (accountStatus === "reconnecting") return
    pendingOpenRef.current = false
    openTriesRef.current = 1
    setModalOpen(true)
  }, [openRequest, accountStatus, accountAddress, sessionWallet, isWrongNetwork, switchToTargetChain, consumeAutoOpen, size, setModalOpen])

  // An open asked for while the SDK is still starting (the first tap of a visit) is dropped by ConnectKit: wagmi's first connect check runs after it and the modal never shows, so the phone needed a second tap.
  const openTriesRef = useRef(0)
  useEffect(() => {
    if (openTriesRef.current === 0) return
    if (modalOpen || accountStatus === "connected") {
      openTriesRef.current = 0
      return
    }
    if (accountStatus !== "disconnected") return
    if (openTriesRef.current >= 3) return
    const timer = window.setTimeout(() => {
      openTriesRef.current += 1
      setModalOpen(true)
    }, 150)
    return () => window.clearTimeout(timer)
  }, [modalOpen, accountStatus, setModalOpen])

  return (
    <ConnectKitButton.Custom>
      {({ isConnected, truncatedAddress, ensName, address }) => {
        if (!isConnected && sessionWallet && !modalOpen) {
          // The page knows its signed-in wallet while the SDK is still restoring it (the header read "Connect" for about 3 s after each full page load).
          return (
            <AccountPanelMenu
              size={size}
              address={sessionWallet}
              onDisconnect={() => {
                requestWalletDisconnect()
                parkSiweSession()
              }}
            />
          )
        }
        if (!isConnected) {
          // The wallet list shows its own progress, and a closed WalletConnect window leaves wagmi "connecting" for good, so the label never changes.
          return (
            <Button
              type="button"
              {...WALLET_CTA_BUTTON}
              onClick={() => {
                markGetStartedIntent()
                setModalOpen(true)
              }}
              className={cta}
              aria-label={t(WALLET_CTA_LABEL[size])}
            >
              <WalletCtaText size={size} />
            </Button>
          )
        }
        if (!isSignedIn && signingIn) {
          // Waiting on the wallet's signature: still a control, whose menu asks again or disconnects, so a request the wallet lost never leaves the header stuck.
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
        // The same element as the restoring wallet's menu above, so a panel open meanwhile stays open. Its Disconnect disconnects the wallet, and so signs out.
        return <AccountPanelMenu size={size} address={address} label={ensName ?? undefined} onDisconnect={() => disconnect()} />
      }}
    </ConnectKitButton.Custom>
  )
}

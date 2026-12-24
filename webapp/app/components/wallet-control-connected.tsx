"use client"

import { useEffect, useRef, useState } from "react"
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

/** Wallets already auto-prompted this page load; the header mounts this control twice. */
const autoSignInPrompted = new Set<string>()

/**
 * How long a sign-in signature may wait unanswered. A request the wallet drops (its account switched while it was
 * open) never settles, so without this the header stayed on "Signing in…" for good; after it the attempt ends and
 * "Sign in" shows, with the wallet still connected so a retry needs no new Connect.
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
 *   not connected  → "Connect" (opens the ConnectKit wallet modal: a centred card on desktop, its own sheet on phones)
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
  const { isWrongNetwork } = useWrongNetwork()
  const { consumeAutoOpen, peekAutoOpen, openRequest } = useWalletGate()
  const { address: accountAddress, status: accountStatus } = useAccount()
  const { disconnect } = useDisconnect()
  const sessionWallet = useSiweToken()?.wallet

  // The latest SIWE handle, for the timers below (its identity changes between renders).
  const siweRef = useRef(siwe)
  useEffect(() => {
    siweRef.current = siwe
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

  // Buttons outside this tree say "Confirm in wallet" while the signature waits. Only with a wallet connected: the SIWE
  // provider is also "loading" for about a second when the SDK starts (it checks for a session), and the onboarding
  // button flashed grey "Confirm in wallet" on a guest's click before the wallet modal even showed (Josue, 24 Dec).
  const awaitingSignature = signingIn && !isSignedIn && accountStatus === "connected"
  useEffect(() => {
    if (!isOnScreen(size)) return
    setSiweSigning(awaitingSignature)
    return () => setSiweSigning(false)
  }, [awaitingSignature, size])

  // A signature left unanswered ends the attempt: the wallet stays connected and "Sign in" shows again. Only the
  // control on screen keeps the timer, so the header's two controls do not both reset.
  useEffect(() => {
    if (!signingIn || !isOnScreen(size)) return
    const timer = window.setTimeout(() => {
      siweRef.current?.reset?.()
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

  const { cta, pill } = walletButtonClasses(size)

  // Connect opens ConnectKit's wallet modal on every screen (Josue, 23 Dec): it lists MetaMask and Coinbase whether
  // installed or not and hands off to the wallet app on a phone, where our own panel found no wallet and showed only
  // "Other wallets". Once signed in, the account panel on the right takes over.
  const { open: modalOpen, setOpen: setModalOpen } = useModal()

  // A Get Started click (this control's mount after the SDK loaded, or `openRequest` when a click elsewhere on the
  // page came while it was mounted) leaves one ask with the gate, which the control on screen takes. It stays pending
  // here while wagmi restores a saved connection, so an effect re-run (StrictMode, a status change) never drops it; a
  // wallet that reconnects needs no panel.
  const pendingOpenRef = useRef(false)
  // From the click until the modal is up: "Connecting…" holds through the SDK's first frames, when the modal is asked
  // for but not open yet (it read "Connect wallet" for a few frames there).
  const [opening, setOpening] = useState(() => isOnScreen(size) && peekAutoOpen())
  useEffect(() => {
    if (!isOnScreen(size)) return
    if (consumeAutoOpen()) pendingOpenRef.current = true
    if (!pendingOpenRef.current) return
    if (accountStatus === "connected") {
      pendingOpenRef.current = false
      setOpening(false)
      return
    }
    if (accountStatus === "reconnecting") return
    pendingOpenRef.current = false
    openTriesRef.current = 1
    setOpening(true)
    setModalOpen(true)
  }, [openRequest, accountStatus, consumeAutoOpen, size, setModalOpen])

  // An open asked for while the SDK is still starting (the first tap of a visit) is dropped by ConnectKit: wagmi's
  // first connect check runs after it and the modal never shows, so the phone needed a second tap. Ask again until it
  // is open, a few times at most, and never once it has opened (closing it stays closed).
  const openTriesRef = useRef(0)
  useEffect(() => {
    if (openTriesRef.current === 0) return
    if (modalOpen || accountStatus === "connected") {
      openTriesRef.current = 0
      setOpening(false)
      return
    }
    if (accountStatus !== "disconnected") return
    if (openTriesRef.current >= 3) {
      setOpening(false)
      return
    }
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
          // The page knows its signed-in wallet while the SDK is still restoring it (S7-07: the header read "Connect" for
          // about 3 s after each full page load). Its pill stays, as `IdleWalletControl` drew it; a wallet that does not
          // come back parks the session, and then this is Connect.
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
          // "Connecting…" from the click while the wallet modal is open (it stays open through the wallet's approval),
          // then the account once connected; closing the modal brings "Connect wallet" back (Josue, 23 Dec 2026). Not
          // wagmi's "connecting": it stays there with no wallet installed. Both words share one box (WalletCtaText), so
          // the header never moves.
          const connecting = opening || modalOpen
          return (
            <Button
              type="button"
              {...WALLET_CTA_BUTTON}
              onClick={() => {
                markGetStartedIntent()
                setModalOpen(true)
              }}
              className={cta}
              aria-label={t(connecting ? "Connecting…" : WALLET_CTA_LABEL[size])}
              aria-busy={connecting || undefined}
            >
              <WalletCtaText size={size} connecting={connecting} />
            </Button>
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

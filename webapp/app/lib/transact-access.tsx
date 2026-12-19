"use client"

import { createContext, useContext, type MouseEvent } from "react"
import { useGetStarted } from "@/app/lib/web3/get-started-intent"
import { onboardingPath } from "@/app/lib/route-access"
import { markEnterTestnetIntent } from "@/app/lib/onboarding/enter-testnet-intent"
import { useSiweSigning } from "@/app/lib/siwe/signing-state"

/**
 * Whether the viewer may submit a transaction. The onboarding gate provides it: guests browse open
 * routes, and a signed-in wallet must finish onboarding (on the dashboard) before transacting.
 * Defaults to "ready" outside the gate (dev open gate, tests).
 */
export type TransactAccess = "ready" | "guest" | "needs-onboarding"

export const TransactAccessContext = createContext<TransactAccess>("ready")

export function useTransactAccess() {
  return useContext(TransactAccessContext)
}

/** Where a blocked primary CTA sends a signed-in wallet: the onboarding flow. */
export const TRANSACT_ACCESS_HREF = onboardingPath()

/**
 * Primary CTA label for a viewer who cannot transact yet, or null when they can. On the testnet one "Enter the testnet"
 * click connects, signs in, funds the wallet and finishes its setup; a mainnet card reads "Connect wallet" and
 * "Finish setup" (empty-states spec, Josue 2 Dec 2026). The app runs on test networks only today.
 */
export function transactAccessCtaLabel(access: TransactAccess, network: "testnet" | "mainnet" = "testnet") {
  if (access === "guest") return network === "testnet" ? "Enter the testnet" : "Connect wallet"
  if (access === "needs-onboarding") return network === "testnet" ? "Enter the testnet" : "Finish setup"
  return null
}

/**
 * A blocked primary CTA: its label, and a click handler. For a guest it runs the same flow as the header (connect, then
 * onboarding only if the wallet needs it) instead of following the link; for a guest and for a wallet still onboarding
 * it marks the "Enter the testnet" click, so the onboarding page funds the wallet without asking again. Put `onClick` on
 * the link (or pass it as the footer's `onPrimary`).
 */
export function useTransactAccessCta() {
  const access = useTransactAccess()
  const getStarted = useGetStarted()
  const signing = useSiweSigning()
  const label = access === "guest" && signing ? "Confirm in wallet" : transactAccessCtaLabel(access)
  const onClick =
    access === "guest"
      ? (event?: MouseEvent) => {
          event?.preventDefault()
          markEnterTestnetIntent()
          getStarted()
        }
      : access === "needs-onboarding"
        ? () => markEnterTestnetIntent()
        : undefined
  return { label, href: TRANSACT_ACCESS_HREF, onClick }
}

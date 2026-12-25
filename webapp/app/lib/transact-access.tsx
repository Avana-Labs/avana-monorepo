"use client"

import { createContext, useContext, type MouseEvent } from "react"
import { useGetStarted } from "@/app/lib/web3/get-started-intent"
import { onboardingPath } from "@/app/lib/route-access"
import { markEnterTestnetIntent } from "@/app/lib/onboarding/enter-testnet-intent"
import { useSiweSigning } from "@/app/lib/siwe/signing-state"

/** Whether the viewer may submit a transaction. The onboarding gate provides it: guests browse open routes, and a signed-in wallet must finish onboarding (on the dashboard) before transacting. */
export type TransactAccess = "ready" | "guest" | "needs-onboarding"

export const TransactAccessContext = createContext<TransactAccess>("ready")

export function useTransactAccess() {
  return useContext(TransactAccessContext)
}

/** Where a blocked primary CTA sends a signed-in wallet: the onboarding flow. */
export const TRANSACT_ACCESS_HREF = onboardingPath()

/** A guest's one "Get Started" click connects, signs in, and on the testnet funds the wallet and finishes its setup; a connected wallet still onboarding reads "Enter the testnet" (a mainnet card "Finish setup"). */
export function transactAccessCtaLabel(access: TransactAccess, network: "testnet" | "mainnet" = "testnet") {
  if (access === "guest") return "Get Started"
  if (access === "needs-onboarding") return network === "testnet" ? "Enter the testnet" : "Finish setup"
  return null
}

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

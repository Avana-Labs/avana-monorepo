"use client"

import Link from "next/link"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import { useGetStarted } from "@/app/lib/web3/get-started-intent"
import { onboardingPath } from "@/app/lib/route-access"
import { markEnterTestnetIntent } from "@/app/lib/onboarding/enter-testnet-intent"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { isNetworkModeDeployed, networkModeFor } from "@/app/lib/network-mode/modes"

const BUTTON =
  "inline-flex h-10 shrink-0 items-center justify-center rounded-full bg-foreground px-5 text-sm font-medium text-background transition-colors hover:bg-foreground/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/50"

/**
 * The read-only Dashboard's call to action on a chain network: "Enter the testnet" for a guest (the header's connect
 * flow) and for a wallet still onboarding, one name for the one-click setup (empty-states spec, Josue 2 Dec 2026), and a
 * note when this build has no deployment of the selected network. Nothing for a ready wallet or in Sandbox.
 */
export function DashboardAccessNotice() {
  const { t } = useTranslation()
  const mode = useNetworkMode()
  const access = useTransactAccess()
  const getStarted = useGetStarted()
  if (!mode || mode === "sandbox") return null

  if (!isNetworkModeDeployed(mode)) {
    return (
      <Notice text={t(`${networkModeFor(mode).label} is not available in this build yet. Markets and balances appear once it is deployed.`)} />
    )
  }
  if (access === "guest") {
    // Signed out, the Portfolio keeps its own layout at $0 with one Connect button over it, as Aave's dashboard does:
    // no sentence beside it, and none repeated in the cards.
    return (
      <div className="mb-8 flex">
        <button
          type="button"
          className={BUTTON}
          data-testid="portfolio-connect"
          onClick={() => {
            markEnterTestnetIntent()
            getStarted()
          }}
        >
          {t("Connect wallet")}
        </button>
      </div>
    )
  }
  if (access === "needs-onboarding") {
    return (
      <Notice text={t("Finish setting up your wallet to start transacting.")}>
        <Link href={onboardingPath()} className={BUTTON} onClick={() => markEnterTestnetIntent()}>
          {t("Enter the testnet")}
        </Link>
      </Notice>
    )
  }
  return null
}

function Notice({ text, children }: { text: string; children?: React.ReactNode }) {
  return (
    <div
      role="status"
      className="mb-8 flex flex-col gap-3 rounded-[20px] border border-border bg-surface px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="text-[15px] leading-6 text-foreground">{text}</p>
      {children}
    </div>
  )
}

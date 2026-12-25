"use client"

import { usePageNotice } from "@/app/components/network-mode/network-notice"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import { onboardingPath } from "@/app/lib/route-access"
import { markEnterTestnetIntent } from "@/app/lib/onboarding/enter-testnet-intent"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { isNetworkModeDeployed, networkModeFor } from "@/app/lib/network-mode/modes"

/**
 * The read-only Portfolio's call to action on a chain network: "Enter the testnet" for a wallet still onboarding (the
 * one-click setup, empty-states spec), and a note when this build has no deployment of the selected network. It shows
 * in the notice place under the header, as every notice does. Nothing for a ready wallet or in Sandbox; a guest never
 * reaches the Portfolio (the gate shows onboarding).
 */
export function DashboardAccessNotice() {
  const { t } = useTranslation()
  const mode = useNetworkMode()
  const access = useTransactAccess()
  const notice =
    !mode || mode === "sandbox"
      ? null
      : !isNetworkModeDeployed(mode)
        ? { text: t(`${networkModeFor(mode).label} is not available in this build yet. Markets and balances appear once it is deployed.`) }
        : access === "needs-onboarding"
          ? {
              text: t("Finish setting up your wallet to start transacting."),
              link: { href: onboardingPath(), label: t("Enter the testnet"), onClick: markEnterTestnetIntent },
            }
          : null
  usePageNotice(notice)
  return null
}

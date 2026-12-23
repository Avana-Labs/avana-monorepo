import type { Metadata } from "next"
import { SchemaMarkup, buildWebPageSchema } from "@/app/components/seo/schema"
import { OnboardingPageClient } from "./onboarding-page-client"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { PageTransition } from "@/app/components/page-transition"
import { localizedTitle } from "@/app/lib/i18n/server-title"

export async function generateMetadata(): Promise<Metadata> {
  return buildSeoMetadata({
    title: await localizedTitle("Onboarding"),
    description: "Connect a wallet and enter the Avana testnet: real transactions with test tokens.",
    path: "/onboarding",
    keywords: ["Avana onboarding", "wallet connect", "Avana testnet", "Sepolia testnet"],
  })
}

/**
 * Live onboarding entry: the testnet's one card (`TestnetWelcome`, app/components/onboarding/), where the home Swap
 * card sits. Before sign-in its button opens the wallet's connect and sign-in (`GuestOnboardingFlow`); after it, the
 * same button finishes the wallet's setup in Convex and sends the test funds, and the card shows them arriving
 * (`OnboardingFlow`). Opened in Sandbox, the page first switches the tab to Ethereum Sepolia.
 */
export default function OnboardingPage() {
  return (
    <PageTransition>
      <>
        <SchemaMarkup
          data={buildWebPageSchema({
            name: "Onboarding",
            description: "Connect a wallet and enter the Avana testnet: real transactions with test tokens.",
            url: `${SITE_URL}/onboarding`,
          })}
        />
        <OnboardingPageClient />
      </>
    </PageTransition>
  )
}

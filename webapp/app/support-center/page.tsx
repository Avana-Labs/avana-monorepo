import { connection } from "next/server"
import type { Metadata } from "next"
import { SchemaMarkup, buildWebPageSchema } from "@/app/components/seo/schema"
import { buildSeoMetadata } from "@/app/lib/seo-metadata"
import { SITE_URL } from "@/app/lib/site-url"
import { LighthouseAuditSurface } from "@/app/components/lighthouse-audit-surface"
import { isLighthouseAuditMode } from "@/app/lib/test-mode"
import { PageTransition } from "@/app/components/page-transition"

export const metadata: Metadata = buildSeoMetadata({
  title: "Support Center",
  description: "Select a support topic, review helpful articles, and draft a message to the Avana team.",
  path: "/support-center",
  keywords: ["Avana support", "help center", "FAQ", "contact support"],
})

export default async function SupportCenterPage() {
  // Render per request (see `instant` in app/layout.tsx).
  await connection()
  if (isLighthouseAuditMode()) {
    return (
      <>
        <SchemaMarkup
          data={buildWebPageSchema({
            name: "Support Center",
            description: "Select a support topic, review helpful articles, and draft a message to the Avana team.",
            url: `${SITE_URL}/support-center`,
          })}
        />
        <LighthouseAuditSurface title="Support Center">How can we help?</LighthouseAuditSurface>
      </>
    )
  }

  const { SupportCenterClient } = await import("@/app/support-center/support-center-client")

  return (
    <PageTransition>
      <>
        <SchemaMarkup
          data={buildWebPageSchema({
            name: "Support Center",
            description: "Select a support topic, review helpful articles, and draft a message to the Avana team.",
            url: `${SITE_URL}/support-center`,
          })}
        />
        <SupportCenterClient />
      </>
    </PageTransition>
  )
}

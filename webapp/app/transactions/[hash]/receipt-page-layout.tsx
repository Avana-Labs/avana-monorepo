"use client"

import Link from "next/link"
import type { ReactNode } from "react"
import { ExternalLink } from "@/app/components/icons"
import { primaryCtaClass, secondaryCtaClass } from "@/app/components/action-page/action-cta"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/**
 * The receipt page's frame, shared by Sandbox and chain receipts so both modes look the same: the title, the receipt,
 * then the actions. With a block explorer the brand button opens the transaction there (white text on the brand
 * fill) and the Dashboard link steps back to secondary; without one (Sandbox, Anvil) the Dashboard link is the brand
 * button.
 */
export function ReceiptPageLayout({
  children,
  explorer,
}: {
  children: ReactNode
  explorer?: { href: string; label: string } | null
}) {
  const { t } = useTranslation()
  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-md flex-col px-5 py-12 md:py-16">
      <header className="mb-6">
        <h1 className="text-[22px] font-medium leading-none tracking-[-0.03em] text-foreground md:text-[24px]">
          {t("Transaction receipt")}
        </h1>
      </header>

      {children}

      <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
        {explorer ? (
          <a
            href={explorer.href}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="receipt-explorer-link"
            className={primaryCtaClass({ size: "compact", className: "w-full gap-2 sm:flex-1" })}
          >
            {t(explorer.label)}
            <ExternalLink className="size-4" aria-hidden="true" />
          </a>
        ) : null}
        <Link
          href="/dashboard"
          className={
            explorer
              ? secondaryCtaClass({ size: "compact", className: "w-full sm:flex-1" })
              : primaryCtaClass({ size: "compact", className: "w-full sm:flex-1" })
          }
        >
          {t("Back to dashboard")}
        </Link>
      </div>
    </main>
  )
}

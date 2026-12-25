"use client"

import { useState } from "react"
import Link from "next/link"
import { MESSAGE_PAGE_MAIN_ACTION, MessagePage } from "@/app/components/message-page"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { OpenInNetwork } from "./open-in-network"

const PRODUCTS = {
  borrow: { href: "/borrow", label: "Borrow" },
  earn: { href: "/earn", label: "Earn" },
  loop: { href: "/loop", label: "Loop" },
} as const

/** A Sandbox market's address on a chain network: says why it is not here, and leads to this network's own markets. */
export function SandboxOnlyMarket({ product, network }: { product: keyof typeof PRODUCTS; network: string }) {
  const { t } = useTranslation()
  const [opening, setOpening] = useState(false)
  if (opening) return <OpenInNetwork mode="sandbox" />
  const { href, label } = PRODUCTS[product]
  return (
    <MessagePage
      testId="sandbox-only-market"
      title={t("Oops, this market is only in the Sandbox.")}
      text={t("It's a practice market with simulated funds, so it isn't on {network}.").replace("{network}", network)}
    >
      <Link href={href} className={MESSAGE_PAGE_MAIN_ACTION}>
        {network} {t(label)}
      </Link>
      <button
        type="button"
        onClick={() => setOpening(true)}
        className="inline-flex h-11 items-center text-sm font-medium text-foreground transition hover:text-brand-readable"
      >
        {t("Use Sandbox")}
      </button>
    </MessagePage>
  )
}

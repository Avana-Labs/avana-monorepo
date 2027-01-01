"use client"

import { useState } from "react"
import Link from "next/link"
import { MESSAGE_PAGE_MAIN_ACTION, MessagePage } from "@/app/components/message-page"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { OpenInNetwork } from "./open-in-network"

const PRODUCTS = {
  borrow: { href: "/borrow", label: "Borrow" },
  earn: { href: "/earn", label: "Earn" },
  loop: { href: "/leverage", label: "Leverage" },
} as const

export function SandboxOnlyMarket({
  product,
  network,
  twin,
}: {
  product: keyof typeof PRODUCTS
  network: string
  /** The same token's market on `network`: a Sandbox link to a token both networks list opens that one. */
  twin?: { href: string; symbol: string }
}) {
  const { t } = useTranslation()
  const [opening, setOpening] = useState(false)
  if (opening) return <OpenInNetwork mode="sandbox" />
  const { href, label } = PRODUCTS[product]
  if (twin)
    return (
      <MessagePage testId="sandbox-market" title={t("This is a Sandbox asset.")} text={t("Try the real testnet on Ethereum Sepolia")}>
        <Link href={twin.href} className={MESSAGE_PAGE_MAIN_ACTION}>
          {network} {twin.symbol}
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

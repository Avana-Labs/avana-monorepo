"use client"

import { useState } from "react"
import Link from "next/link"
import { OpenInNetwork } from "@/app/components/network-mode/open-in-network"
import { MESSAGE_PAGE_MAIN_ACTION, MessagePage } from "@/app/components/message-page"
import { SandboxOnlyMarket } from "@/app/components/network-mode/sandbox-only-market"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/** The 404 page; `otherNetwork` names the network a market's address belongs to when it is not the tab's. */
export function NotFoundContent({
  otherNetwork,
  product,
  twin,
}: {
  otherNetwork?: "sandbox" | "sepolia" | null
  product?: "borrow" | "earn" | "loop"
  /** The same token's market on the tab's network, when it lists one. */
  twin?: { href: string; symbol: string }
} = {}) {
  const { t } = useTranslation()
  const [opening, setOpening] = useState(false)
  if (opening) return <OpenInNetwork mode="ethereum-sepolia" />
  // A shared Sepolia link opened in Sandbox (a first visit): one button opens it. The address alone never switches.
  if (otherNetwork === "sepolia" && product)
    return (
      <MessagePage testId="sepolia-market" title={t("This is a Sepolia asset.")} text={t("Try the real testnet on Ethereum Sepolia")}>
        <button type="button" onClick={() => setOpening(true)} className={MESSAGE_PAGE_MAIN_ACTION}>
          {t("Switch to {chain}").replace("{chain}", "Sepolia")}
        </button>
      </MessagePage>
    )
  if (otherNetwork === "sandbox" && product) return <SandboxOnlyMarket product={product} network="Sepolia" twin={twin} />
  return (
    <MessagePage
      title={t("Page not found")}
      text={t("The address may be wrong or the page may have moved.")}
      note={
        otherNetwork === "sandbox"
          ? t("This is a Sandbox asset.")
          : otherNetwork === "sepolia"
            ? t("This is a Sepolia asset.")
            : undefined
      }
    >
      <Link href="/" className={MESSAGE_PAGE_MAIN_ACTION}>
        {t("Home")}
      </Link>
    </MessagePage>
  )
}

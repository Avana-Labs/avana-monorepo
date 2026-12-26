"use client"

import Link from "next/link"
import { MESSAGE_PAGE_MAIN_ACTION, MessagePage } from "@/app/components/message-page"
import { SandboxOnlyMarket } from "@/app/components/network-mode/sandbox-only-market"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/** The 404 page; `otherNetwork` names the network a market's address belongs to when it is not the tab's. */
export function NotFoundContent({
  otherNetwork,
  product,
}: { otherNetwork?: "sandbox" | "sepolia" | null; product?: "borrow" | "earn" | "loop" } = {}) {
  const { t } = useTranslation()
  if (otherNetwork === "sandbox" && product) return <SandboxOnlyMarket product={product} network="Sepolia" />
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

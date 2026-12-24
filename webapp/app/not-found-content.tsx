"use client"

import Link from "next/link"
import { MESSAGE_PAGE_MAIN_ACTION, MessagePage } from "@/app/components/message-page"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/** The not-found page's copy, in the viewer's language (R1#12, 23 Dec 2026: it stayed English on every language). */
export function NotFoundContent() {
  const { t } = useTranslation()
  return (
    <MessagePage title={t("Page not found")} text={t("The address may be wrong or the page may have moved.")}>
      <Link href="/" className={MESSAGE_PAGE_MAIN_ACTION}>
        {t("Home")}
      </Link>
    </MessagePage>
  )
}

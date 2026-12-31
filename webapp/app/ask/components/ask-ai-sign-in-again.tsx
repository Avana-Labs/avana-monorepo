"use client"

import Link from "next/link"
import { primaryCtaClass } from "@/app/components/action-page/action-cta"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccessCta } from "@/app/lib/transact-access"

/** In place of Ask AI when this tab's sign-in ended: the same connect step Ask AI shows a signed-out wallet, so the person signs in again instead of asking as the browser's guest. */
export function AskAISignInAgain() {
  const { t } = useTranslation()
  const cta = useTransactAccessCta()
  return (
    <main
      data-testid="ask-ai-sign-in-again"
      className="flex min-h-[50vh] flex-col items-center justify-center gap-4 px-6 text-sm text-muted-foreground"
    >
      <p className="mb-0 text-[13px] leading-5 text-muted-foreground">{t("Connect a wallet first.")}</p>
      <Link href={cta.href} onClick={cta.onClick} className={primaryCtaClass({ size: "compact", className: "px-5" })}>
        {t(cta.label ?? "Get Started")}
      </Link>
    </main>
  )
}

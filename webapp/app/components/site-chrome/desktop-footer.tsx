"use client"

import Link from "next/link"
import { ArrowRight, ArrowUpRight, MessageSquare, XLogo } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { SITE_LINKS } from "./site-links"

const FOOTER_LINK_CLASS =
  "inline-flex items-center gap-1 whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40"

function Divider() {
  return <span aria-hidden className="h-3.5 w-px shrink-0 bg-border" />
}

/** The desktop footer: fixed, 32px, a top border; status, help and the operator line left, social and legal right. */
export function DesktopFooter() {
  const { t } = useTranslation()

  return (
    <footer className="fixed inset-x-0 bottom-0 z-30 hidden h-8 items-center justify-between gap-4 border-t border-border bg-background px-4 text-[12px] lg:flex xl:px-5">
      <div className="flex min-w-0 items-center gap-3">
        <a href={SITE_LINKS.status} target="_blank" rel="noopener noreferrer" className={FOOTER_LINK_CLASS}>
          <span aria-hidden className="size-1.5 rounded-full bg-emerald-500" />
          {t("Operational")}
          <ArrowUpRight className="size-3" aria-hidden />
        </a>
        <Divider />
        <Link href={SITE_LINKS.support} prefetch={false} className={FOOTER_LINK_CLASS}>
          <MessageSquare className="size-3.5" aria-hidden />
          {t("Help & Support")}
        </Link>
        <Divider />
        <p className="min-w-0 truncate text-muted-foreground">
          {t("This site is operated by Avana Labs. Contracts are open source and formally verified.")}{" "}
          <Link href={SITE_LINKS.audits} prefetch={false} className="inline-flex items-center gap-1 text-brand hover:text-brand/80">
            {t("Learn more")}
            <ArrowRight className="size-3" aria-hidden />
          </Link>
        </p>
      </div>
      <nav aria-label={t("Footer")} className="flex shrink-0 items-center gap-4">
        <a href={SITE_LINKS.x} target="_blank" rel="noopener noreferrer" aria-label="X" className={FOOTER_LINK_CLASS}>
          <XLogo className="size-3.5" />
        </a>
        <a href={SITE_LINKS.docs} target="_blank" rel="noopener noreferrer" className={FOOTER_LINK_CLASS}>
          {t("Docs")}
        </a>
        <a href={SITE_LINKS.terms} target="_blank" rel="noopener noreferrer" className={FOOTER_LINK_CLASS}>
          {t("Terms")}
        </a>
        <a href={SITE_LINKS.privacy} target="_blank" rel="noopener noreferrer" className={FOOTER_LINK_CLASS}>
          {t("Privacy")}
        </a>
      </nav>
    </footer>
  )
}

"use client"

import dynamic from "next/dynamic"
import Link from "next/link"
import { useEffect, useState } from "react"
import { ArrowUpRight, MessageSquare, XLogo } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode, useNetworkModeGeneration } from "@/app/lib/network-mode/client"
import type { SiteHealth } from "@/app/lib/site-health"
import { useStatusPageHealth, worseHealth } from "@/app/lib/status-page"
import { useMediaQuery } from "@/app/lib/use-media-query"
import { scheduleIdle } from "@/app/lib/web3/schedule-idle"
import { TALL_SCRIPT_LEADING_CLASS } from "@/app/lib/ui/tall-script-leading"
import { cn } from "@/lib/utils"
import { SITE_LINKS } from "./site-links"

const SiteHealthSource = dynamic(() => import("@/app/lib/site-health").then((mod) => mod.SiteHealthSource), {
  ssr: false,
})

const FOOTER_LINK_CLASS =
  "tap-area relative inline-flex h-full items-center gap-1 whitespace-nowrap leading-none text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40"

const STATUS_DOT_CLASS: Record<SiteHealth, string> = {
  operational: "bg-emerald-500",
  degraded: "bg-amber-500",
  outage: "bg-danger",
}

function Divider() {
  return <span aria-hidden className="h-3.5 w-px shrink-0 bg-border" />
}

function useReadsHealth() {
  const desktop = useMediaQuery("(min-width: 1024px)", false, true)
  const [idle, setIdle] = useState(false)
  useEffect(() => scheduleIdle(() => setIdle(true)), [])
  return desktop && idle
}

const COMPACT_FOOTER_LINK_CLASS =
  "tap-area relative inline-flex items-center gap-1 whitespace-nowrap text-muted-foreground outline-none [--tap-min:28px] transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/40"

/** Below lg, where the fixed footer is hidden: the same links in one compact strip at the page's end, in the flow, so Status, Help, Docs, Terms and Privacy stay reachable on phones and tablets. */
export function CompactFooter() {
  const { t } = useTranslation()
  return (
    <footer
      data-testid="compact-footer"
      className="border-t border-border px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] text-[12px] leading-none lg:hidden [body[data-mobile-bar]_&]:pb-[calc(5.25rem+env(safe-area-inset-bottom))]"
    >
      <nav aria-label={t("Footer")} className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
        <a href={SITE_LINKS.status} target="_blank" rel="noopener noreferrer" className={COMPACT_FOOTER_LINK_CLASS}>
          {t("Status")}
          <ArrowUpRight className="size-3" aria-hidden />
        </a>
        <Link href={SITE_LINKS.support} prefetch={false} className={COMPACT_FOOTER_LINK_CLASS}>
          {t("Help")}
        </Link>
        <a href={SITE_LINKS.docs} target="_blank" rel="noopener noreferrer" className={COMPACT_FOOTER_LINK_CLASS}>
          {t("Docs")}
        </a>
        <a href={SITE_LINKS.terms} target="_blank" rel="noopener noreferrer" className={COMPACT_FOOTER_LINK_CLASS}>
          {t("Terms")}
        </a>
        <a href={SITE_LINKS.privacy} target="_blank" rel="noopener noreferrer" className={COMPACT_FOOTER_LINK_CLASS}>
          {t("Privacy")}
        </a>
        <a href={SITE_LINKS.x} target="_blank" rel="noopener noreferrer" aria-label="X" className={COMPACT_FOOTER_LINK_CLASS}>
          <XLogo className="size-3.5" />
        </a>
      </nav>
    </footer>
  )
}

export function DesktopFooter() {
  const { t } = useTranslation()
  const readsHealth = useReadsHealth()
  const mode = useNetworkMode()
  const generation = useNetworkModeGeneration()
  const [health, setHealth] = useState<SiteHealth | null>(null)
  const pageHealth = useStatusPageHealth(readsHealth)
  // The site's health (empty-states spec, section 5): "Operational" only when markets, wallet reads and prices load, and only while status.avana.cc says so too: the footer shows the worse of the two, so it never disagrees with the page it links to.
  const status = worseHealth(health, pageHealth) ?? "operational"
  const statusLabel = status === "outage" ? t("Outage") : status === "degraded" ? t("Degraded") : t("Operational")

  return (
    <footer className="fixed inset-x-0 bottom-0 z-30 hidden h-8 items-center justify-between gap-4 border-t border-border bg-background px-4 text-[12px] leading-none lg:flex xl:px-5">
      <div className="flex h-full min-w-0 items-center gap-3">
        <a
          href={SITE_LINKS.status}
          target="_blank"
          rel="noopener noreferrer"
          className={FOOTER_LINK_CLASS}
          data-testid="footer-status"
          data-health={status}
        >
          <span aria-hidden className={cn("size-1.5 rounded-full", STATUS_DOT_CLASS[status])} />
          {statusLabel}
          <ArrowUpRight className="size-3" aria-hidden />
        </a>
        {/* A network switch or a Retry reads the new mode's health from scratch. */}
        {readsHealth ? <SiteHealthSource key={`${mode ?? "app"}:${generation}`} onChange={setHealth} /> : null}
        <Divider />
        <Link href={SITE_LINKS.support} prefetch={false} className={FOOTER_LINK_CLASS}>
          <MessageSquare className="size-3.5" aria-hidden />
          {t("Help & Support")}
        </Link>
        <Divider />
        {/* One flex row (a div: the global p rule adds a margin) so the sentence and its link share the icons' centre line. */}
        <div className="flex h-full min-w-0 items-center gap-1.5 text-muted-foreground">
          <span className={cn("min-w-0 truncate", TALL_SCRIPT_LEADING_CLASS)}>
            {t("This site is operated by Avana Labs. Contracts are open source.")}
          </span>
          {/* The contract addresses live on the docs site, so the link opens a new tab and keeps the app open. */}
          <a
            href={SITE_LINKS.contractAddresses}
            target="_blank"
            rel="noopener noreferrer"
            className="tap-area relative inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-brand hover:text-brand/80"
          >
            {t("Learn more")}
            {/* Search engines and screen readers get where the link goes; the eye sees "Learn more" beside the sentence. */}
            <span className="sr-only">: {t("Contract addresses")}</span>
            <ArrowUpRight className="size-3" aria-hidden />
          </a>
        </div>
      </div>
      <nav aria-label={t("Footer")} className="flex h-full shrink-0 items-center gap-4">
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

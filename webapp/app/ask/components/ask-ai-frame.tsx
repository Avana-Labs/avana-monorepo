"use client"

import Link from "next/link"
import type { ReactNode } from "react"
import { BrandIcon, BrandLogo } from "@/app/components/brand-logo"
import { PageCloseButton } from "@/app/components/page-close-button"
import { NetworkNoticeSlot } from "@/app/components/network-mode/network-notice"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/**
 * The /ask page's frame, shared by the page (ask-page-client.tsx, ask-ai-page-client.tsx) and its loading states
 * (app/ask/loading.tsx, AskAILoadingBody), so the page replaces them without moving.
 */

/** The page under the site header (desktop) or under its own header (phones). */
export const ASK_AI_ROOT_CLASS = "flex min-h-[100dvh] flex-col bg-background text-foreground max-lg:h-[100dvh] lg:min-h-0 lg:flex-1"

/**
 * The thread list and the thread, filling the screen under the header: the page's own 56px header on phones; from `lg`
 * the room the site chrome leaves. Below lg the Sandbox / testnet notice sits under the phones' header, so the thread
 * takes what is left (flex-1) rather than a fixed 100dvh − 56px; from lg (header, any network notice, footer), the chrome being a window-tall column there.
 */
export const ASK_AI_MAIN_CLASS =
  "relative flex min-h-0 flex-1 w-full overflow-hidden lg:h-auto lg:min-h-0 lg:flex-1 [@media(min-height:684px)]:min-h-[620px] lg:[@media(min-height:684px)]:min-h-0"

/**
 * The phones' header: home, the thread's title in the middle, and Close (the plain × every full-page flow uses). The
 * loading state has no close handler yet: its Close is a link home.
 */
export function AskAIMobileHeader({ title, onClose }: { title: ReactNode; onClose?: () => void }) {
  const { t } = useTranslation()
  return (
    <header className="sticky top-0 z-40 flex h-14 items-center border-b border-border bg-background px-4 text-foreground sm:px-6 lg:hidden">
      <Link href="/" aria-label={t("Home")} title={t("Home")} className="inline-flex min-w-0 items-center">
        <BrandIcon className="xl:hidden" />
        <BrandLogo className="hidden xl:inline-flex" visibleFrom="xl" />
      </Link>

      <div className="pointer-events-none absolute left-1/2 w-[min(520px,calc(100%-128px))] -translate-x-1/2 text-center sm:w-[min(560px,calc(100%-192px))]">
        {title}
      </div>

      <PageCloseButton onClick={onClose} href="/" className="ml-auto" />
    </header>
  )
}

/** The network notice under the phones' header, as on every other page; from lg it sits under the site header. */
export function AskAIMobileNotice() {
  return (
    <div className="lg:hidden">
      <NetworkNoticeSlot connectAfterSwitch={false} />
    </div>
  )
}

"use client"

import Link from "next/link"
import type { ReactNode } from "react"
import { BrandIcon, BrandLogo } from "@/app/components/brand-logo"
import { X } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/**
 * The /ask page's frame, shared by the page (ask-page-client.tsx, ask-ai-page-client.tsx) and its loading states
 * (app/ask/loading.tsx, AskAILoadingBody), so the page replaces them without moving.
 */

/** The page under the site header (desktop) or under its own header (phones). */
export const ASK_AI_ROOT_CLASS = "flex min-h-[100dvh] flex-col bg-background text-foreground lg:min-h-0"

/**
 * The thread list and the thread, filling the screen under the header: the page's own 56px header on phones, the site
 * header (80px) from `lg`.
 */
export const ASK_AI_MAIN_CLASS =
  "flex h-[calc(100dvh-56px)] w-full overflow-hidden lg:h-[calc(100dvh-80px)] [@media(min-height:684px)]:min-h-[620px] lg:[@media(min-height:684px)]:min-h-0"

const CLOSE_CLASS =
  "ml-auto inline-flex size-11 items-center justify-center rounded-full border border-brand/25 bg-brand text-white shadow-elev-1 transition-colors hover:bg-brand/90"

/**
 * The phones' header: home, the thread's title in the middle, and Close (white on Avana cyan). The loading state has no
 * close handler yet: its Close is a link home.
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

      {onClose ? (
        <button type="button" aria-label={t("Close")} onClick={onClose} className={CLOSE_CLASS}>
          <X className="size-5" />
        </button>
      ) : (
        <Link href="/" aria-label={t("Close")} className={CLOSE_CLASS}>
          <X className="size-5" />
        </Link>
      )}
    </header>
  )
}

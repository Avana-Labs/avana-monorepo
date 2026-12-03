"use client"

import Link from "next/link"
import { X } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

/**
 * Close at the right end of a full-page flow's top bar below lg (/swap, /actions/*, /ask): a plain × in a 40px hit
 * area, muted until hovered. It was a filled Avana-cyan circle that read as the page's main button (M7, 3 Dec 2026).
 * The -mr-2.5 pulls the box out by the icon's inset, so the × lines up with the page's gutter as the logo does on the
 * left.
 */
export const PAGE_CLOSE_BUTTON_CLASS =
  "-mr-2.5 inline-flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"

export function PageCloseButton({
  onClick,
  href,
  className,
}: {
  onClick?: () => void
  /** Without a handler (a loading state), Close is a link to this page. */
  href?: string
  className?: string
}) {
  const { t } = useTranslation()
  const classes = cn(PAGE_CLOSE_BUTTON_CLASS, className)
  const icon = <X className="size-5" aria-hidden />
  if (!onClick && href) {
    return (
      <Link href={href} aria-label={t("Close")} className={classes}>
        {icon}
      </Link>
    )
  }
  return (
    <button type="button" aria-label={t("Close")} onClick={onClick} className={classes}>
      {icon}
    </button>
  )
}

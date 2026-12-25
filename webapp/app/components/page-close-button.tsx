"use client"

import Link from "next/link"
import { X } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

export const PAGE_CLOSE_BUTTON_CLASS =
  "-mr-2.5 inline-flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"

export function PageCloseButton({
  onClick,
  href,
  className,
}: {
  onClick?: () => void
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

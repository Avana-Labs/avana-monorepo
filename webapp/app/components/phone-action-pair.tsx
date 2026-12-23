"use client"

import Link from "next/link"
import { lazy, Suspense, useState } from "react"
import { ActionIcon } from "@/app/components/action-icon"
import { MoreHorizontal } from "@/app/components/icons"
import { primaryCtaClass, secondaryCtaClass } from "@/app/components/action-page/action-cta"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/** One action of a phone bar: a link to its action page, or a button that opens something on this page. */
export type PhoneAction = {
  key: string
  /** The English label (translated here), which also picks its ActionIcon. */
  label: string
  href?: string
  onSelect?: () => void
  ariaLabel?: string
  /** Shown but not available yet (Rewards' "Redeem at 1,000 AVA"). */
  disabled?: boolean
}

/** Two wide buttons, each with its icon. */
const PAIR_BUTTON_CLASS = "gap-2.5 font-normal [&_svg]:size-5"

/** The sheet's code (Radix Dialog) loads on the first Manage tap, never with the page. */
const ManageSheet = lazy(() => import("./manage-sheet").then((module) => ({ default: module.ManageSheet })))

/**
 * A phone action bar's two buttons (C23, Josue 7 Dec 2026): the page's main action on the left in brand, and on the
 * right either its one other action or, when it has two or more, Manage, which opens a sheet listing them. Never three
 * or four buttons on a phone. `placeholder` draws the same boxes without links (the loading shell).
 */
export function PhoneActionPair({
  main,
  more,
  placeholder = false,
}: {
  main: PhoneAction
  more: readonly PhoneAction[]
  placeholder?: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const manage = more.length > 1
  const second: PhoneAction | null = manage
    ? { key: "manage", label: "Manage", onSelect: () => (setLoaded(true), setOpen(true)) }
    : (more[0] ?? null)
  return (
    <>
      <PhoneActionButton action={main} tone="primary" placeholder={placeholder} />
      {second ? (
        <PhoneActionButton
          action={second}
          tone="secondary"
          placeholder={placeholder}
          icon={manage ? <MoreHorizontal aria-hidden="true" /> : undefined}
          expanded={manage ? open : undefined}
        />
      ) : null}
      {manage && loaded ? (
        <Suspense fallback={null}>
          <ManageSheet open={open} onOpenChange={setOpen} title={t("Manage")} actions={more} />
        </Suspense>
      ) : null}
    </>
  )
}

function PhoneActionButton({
  action,
  tone,
  placeholder,
  icon,
  expanded,
}: {
  action: PhoneAction
  tone: "primary" | "secondary"
  placeholder: boolean
  icon?: React.ReactNode
  expanded?: boolean
}) {
  const { t } = useTranslation()
  const className = (tone === "primary" ? primaryCtaClass : secondaryCtaClass)({
    size: "compact",
    className: PAIR_BUTTON_CLASS,
  })
  const content = (
    <>
      {icon ?? <ActionIcon label={action.label} />}
      {t(action.label)}
    </>
  )
  if (placeholder) return <span className={className}>{content}</span>
  if (action.disabled) {
    return (
      <button type="button" disabled aria-label={action.ariaLabel ? t(action.ariaLabel) : undefined} className={className}>
        {content}
      </button>
    )
  }
  if (action.href) {
    return (
      <Link href={action.href} aria-label={action.ariaLabel ? t(action.ariaLabel) : undefined} className={className}>
        {content}
      </Link>
    )
  }
  return (
    <button
      type="button"
      onClick={action.onSelect}
      aria-label={action.ariaLabel ? t(action.ariaLabel) : undefined}
      aria-haspopup={expanded === undefined ? undefined : "dialog"}
      aria-expanded={expanded}
      className={className}
    >
      {content}
    </button>
  )
}

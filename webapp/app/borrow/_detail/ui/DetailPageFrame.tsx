"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { ActionIcon } from "@/app/components/action-icon"
import { primaryCtaClass, secondaryCtaClass } from "@/app/components/action-page/action-cta"
import { DetailPageWidth, MobileDetailActionBar } from "@/app/components/detail-page-primitives"
import { NAV_BACK } from "@/app/components/page-transition"
import type { BorrowActionKind, LendActionKind, LoopActionKind } from "@/app/lib/action-system/contracts"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

/**
 * The detail pages' frame (Lend, Borrow pool, Borrow asset and Loop): the page's wrappers, the breadcrumb, the two
 * column grid with the identity row over the main column only (UX18, as tokens.xyz: its links end at the column's
 * edge and the sidebar stands on its own, still starting below the row), the main column, the sidebar column and the phones' action bar. The
 * pages and their loading shell (app/components/loading-states.tsx) both draw this one frame, so every box of the shell
 * is the page's own and the page replaces the shell without moving.
 */

export type DetailProduct = "lend" | "pool" | "asset" | "loop"

/** The breadcrumb's first link and the page's own name after it. */
const CRUMB_LINK_CLASS = "transition-colors hover:text-foreground"

export function DetailPageFrame({
  rootClassName = "bg-background",
  rootRef,
  mainTestId,
  crumbLabel,
  crumbHref,
  name,
  crumbLinks,
  identity,
  children,
  sidebar,
  sidebarTestId,
  stickySidebar = false,
  mobileBar,
}: {
  /** The page's outer wrapper: the Borrow asset page also fills the screen's height. */
  rootClassName?: string
  /** The loading shell makes the whole frame inert through this. */
  rootRef?: (node: HTMLDivElement | null) => void
  mainTestId?: string
  /** The product's list page: a link on the page, the same text without one in the loading shell. */
  crumbLabel: ReactNode
  crumbHref?: string
  name: ReactNode
  /**
   * The page's round links (website, X, share) at the end of the breadcrumb row on phones. From `sm` up the identity
   * row shows them instead (HeroIdentityFrame's `linksFrom="sm"`). The loading shell passes the same links.
   */
  crumbLinks?: ReactNode
  identity: ReactNode
  /** The main column: the hero, then the sections. */
  children: ReactNode
  sidebar: ReactNode
  sidebarTestId?: string
  /** The Borrow asset page's sidebar sticks under the header. */
  stickySidebar?: boolean
  /** The phones' action bar (DetailMobileActions), after the main. */
  mobileBar?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <div className={rootClassName} ref={rootRef}>
      <main className="pb-24 pt-6 md:pb-12 md:pt-10" data-testid={mainTestId}>
        <div className="container mx-auto px-4">
          <DetailPageWidth>
            {/* The breadcrumb, then on phones the page's round links at the row's end: a long name truncates so the
                links always fit beside it. */}
            <div className="mb-4 flex items-center justify-between gap-3">
              <nav
                aria-label={t("Breadcrumb")}
                className="flex min-w-0 items-center gap-1.5 text-[15px] text-muted-foreground md:text-[16px]"
                data-frame="crumb"
              >
                {crumbHref ? (
                  <Link href={crumbHref} transitionTypes={[NAV_BACK]} className={CRUMB_LINK_CLASS}>
                    {crumbLabel}
                  </Link>
                ) : (
                  <span className={CRUMB_LINK_CLASS}>{crumbLabel}</span>
                )}
                <span aria-hidden className="font-normal text-muted-foreground">
                  ›
                </span>
                <span className="min-w-0 truncate font-normal text-foreground">{name}</span>
              </nav>
              {crumbLinks ? (
                // The 40px round buttons overhang the text line (-my-2), so the row keeps about its text's height.
                <div className="-my-2 flex shrink-0 items-center gap-2 sm:hidden" data-frame="crumb-links">
                  {crumbLinks}
                </div>
              ) : null}
            </div>

            <div className="grid lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[auto_1fr] lg:gap-x-20">
              <div className="min-w-0 border-b border-border pb-5 lg:col-start-1 lg:row-start-1" data-frame="identity">
                {identity}
              </div>

              <div className="min-w-0 lg:col-start-1 lg:row-start-2" data-frame="content">
                {children}
              </div>

              <aside
                className="hidden lg:col-start-2 lg:row-start-2 lg:block lg:self-start"
                data-frame="sidebar"
                data-testid={sidebarTestId}
              >
                <div>{stickySidebar ? <div className="sticky top-20">{sidebar}</div> : sidebar}</div>
              </aside>
            </div>
          </DetailPageWidth>
        </div>
      </main>
      {mobileBar}
    </div>
  )
}

type MobileAction = {
  kind: LendActionKind | BorrowActionKind | LoopActionKind
  label: string
  tone: "primary" | "secondary"
}

/** Two wide buttons, each with its icon. */
const WIDE_ACTION_CLASS = "gap-2.5 font-normal [&_svg]:size-5"

/** Three or four buttons: icons from `sm` up, and a label that may wrap rather than overflow its cell. */
export const NARROW_ACTION_CLASS =
  "min-w-0 gap-2.5 whitespace-normal px-2 text-center font-normal leading-tight max-sm:[&_svg]:hidden [&_svg]:size-5"

const BAR_COLUMNS = { 2: "grid-cols-2", 3: "grid-cols-3", 4: "grid-cols-4" } as const

/** Each page's phone action bar: the same actions as its desktop sidebar, in its grid. */
export const DETAIL_MOBILE_BARS = {
  lend: {
    gapClassName: "gap-3",
    itemClassName: WIDE_ACTION_CLASS,
    actions: [
      { kind: "deposit", label: "Deposit", tone: "primary" },
      { kind: "withdraw", label: "Withdraw", tone: "secondary" },
    ],
  },
  asset: {
    gapClassName: "gap-3",
    itemClassName: WIDE_ACTION_CLASS,
    actions: [
      { kind: "borrow", label: "Borrow", tone: "primary" },
      { kind: "repay", label: "Repay", tone: "secondary" },
    ],
  },
  loop: {
    gapClassName: "gap-2 sm:gap-3",
    itemClassName: NARROW_ACTION_CLASS,
    actions: [
      { kind: "loop", label: "Loop", tone: "primary" },
      { kind: "deleverage", label: "Deleverage", tone: "secondary" },
      { kind: "close", label: "Close", tone: "secondary" },
    ],
  },
  pool: {
    gapClassName: "gap-2 sm:gap-3",
    itemClassName: NARROW_ACTION_CLASS,
    actions: [
      { kind: "supply", label: "Pledge", tone: "secondary" },
      { kind: "remove", label: "Remove", tone: "secondary" },
      { kind: "claim", label: "Collect fees", tone: "secondary" },
    ],
  },
} as const satisfies Record<
  DetailProduct,
  { gapClassName: string; itemClassName: string; actions: readonly MobileAction[] }
>

/** The actions a page's bar links to: Deposit and Withdraw on Lend, Pledge (supply), Remove and Claim on a pool… */
export type DetailMobileActionKind<P extends DetailProduct> = (typeof DETAIL_MOBILE_BARS)[P]["actions"][number]["kind"]

/**
 * A detail page's phone action bar. On the page every button links to its action; in the loading shell (no `href`)
 * each is the same box without a link. A guest's bar is the one access button, on the page and in the shell alike
 * (MobileDetailActionBar). `extra` ends the row (the pool's Increase) and takes a column of its own.
 */
export function DetailMobileActions<P extends DetailProduct>({
  product,
  href,
  extra,
}: {
  product: P
  href?: (kind: DetailMobileActionKind<P>) => string
  extra?: ReactNode
}) {
  const { t } = useTranslation()
  const bar: { gapClassName: string; itemClassName: string; actions: readonly MobileAction[] } =
    DETAIL_MOBILE_BARS[product]
  const columns = (bar.actions.length + (extra ? 1 : 0)) as keyof typeof BAR_COLUMNS
  return (
    <MobileDetailActionBar className={cn("grid", BAR_COLUMNS[columns], bar.gapClassName)}>
      {bar.actions.map((action) => {
        const className = (action.tone === "primary" ? primaryCtaClass : secondaryCtaClass)({
          size: "compact",
          className: bar.itemClassName,
        })
        const content = (
          <>
            <ActionIcon label={action.label} />
            {t(action.label)}
          </>
        )
        const to = href?.(action.kind as DetailMobileActionKind<P>)
        return to ? (
          <Link key={action.kind} href={to} className={className}>
            {content}
          </Link>
        ) : (
          <span key={action.kind} className={className}>
            {content}
          </span>
        )
      })}
      {extra}
    </MobileDetailActionBar>
  )
}

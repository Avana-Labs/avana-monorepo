"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { DetailPageWidth, MobileDetailActionBar } from "@/app/components/detail-page-primitives"
import { ChevronLeft } from "@/app/components/icons"
import { NAV_BACK } from "@/app/components/page-transition"
import { PhoneActionPair, type PhoneAction } from "@/app/components/phone-action-pair"
import type { BorrowActionKind, LendActionKind, LoopActionKind } from "@/app/lib/action-system/contracts"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

/**
 * The detail pages' frame (Lend, Borrow pool, Borrow asset and Loop): the page's wrappers, the breadcrumb, the two
 * column grid with the identity row over the main column only (as tokens.xyz: its links end at the column's
 * edge and the sidebar stands on its own, still starting below the row), the main column, the sidebar column and the phones' action bar. The
 * pages and their loading shell (app/components/loading-states.tsx) both draw this one frame, so every box of the shell
 * is the page's own and the page replaces the shell without moving.
 */

export type DetailProduct = "lend" | "pool" | "asset" | "loop"

/** The breadcrumb's first link and the page's own name after it. */
// On a touch screen the crumb's tap box is 32px tall (it is drawn 21px).
const CRUMB_LINK_CLASS = "tap-area-y relative inline-flex items-center transition-colors [--tap-min:32px] hover:text-foreground"

/** A phone's back chevron before the list page's name: the breadcrumb is a back link there. */
const BACK_CHEVRON_CLASS = "-ml-1 size-[18px] sm:hidden"

export function DetailPageFrame({
  rootClassName = "bg-background",
  rootRef,
  mainTestId,
  crumbLabel,
  crumbHref,
  name,
  identity,
  crumbLinks,
  children,
  sidebar,
  sidebarTestId,
  stickySidebar = true,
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
  identity: ReactNode
  /**
   * The page's three round links on the back row's right end, below lg (phones and tablets have
   * room there); from lg they sit in the identity row instead.
   */
  crumbLinks?: ReactNode
  /** The main column: the hero, then the sections. */
  children: ReactNode
  sidebar: ReactNode
  sidebarTestId?: string
  /**
   * The sidebar sticks under the header as the main column scrolls (at 1440 the right 40% of the page went
   * blank once scrolled). The aside itself sticks: a sticky box inside a start-aligned aside had no room to move.
   */
  stickySidebar?: boolean
  /** The phones' action bar (DetailMobileActions), after the main. */
  mobileBar?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <div className={rootClassName} ref={rootRef}>
      {/* Clipped sideways, never scrolled (clip keeps the sticky aside working): an info icon at the content's edge
          has a 44 px touch area that reached past a phone's screen and let the page slide 2 px. */}
      <main className="overflow-x-clip pb-24 pt-6 md:pb-12 md:pt-10" data-testid={mainTestId}>
        <div className="container mx-auto px-4">
          <DetailPageWidth>
            {/* The breadcrumb; a long name truncates. Phones show only a back link, "‹ Loop": the page's name is the
                title right under it (C25). Below lg the round links end this row (C40); from lg, the identity row's. */}
            <div className="mb-4 flex items-center justify-between gap-3">
              <nav
                aria-label={t("Breadcrumb")}
                className="flex min-w-0 items-center gap-1.5 text-[15px] text-muted-foreground md:text-[16px]"
                data-frame="crumb"
              >
                {crumbHref ? (
                  <Link href={crumbHref} transitionTypes={[NAV_BACK]} className={CRUMB_LINK_CLASS}>
                    <ChevronLeft aria-hidden="true" className={BACK_CHEVRON_CLASS} />
                    {crumbLabel}
                  </Link>
                ) : (
                  <span className={CRUMB_LINK_CLASS}>
                    <ChevronLeft aria-hidden="true" className={BACK_CHEVRON_CLASS} />
                    {crumbLabel}
                  </span>
                )}
                <span aria-hidden className="font-normal text-muted-foreground max-sm:hidden">
                  ›
                </span>
                <span className="min-w-0 truncate font-normal text-foreground max-sm:hidden">{name}</span>
              </nav>
              {crumbLinks ? (
                <div className="-my-2 flex shrink-0 items-center gap-1 lg:hidden" data-frame="crumb-links">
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
                className={cn(
                  "hidden lg:col-start-2 lg:row-start-2 lg:block lg:self-start",
                  // Below the pinned header (48px) and the network strip's band under it (to 89px, kept when the strip is
                  // closed), with room to spare: at 80px the band hid the top of the Borrow / Repay / Swap tabs.
                  stickySidebar && "lg:sticky lg:top-[112px]",
                  // Never taller than the screen under it and above the 48px footer bar: a Remove review at 1024×768 ran
                  // 75px past the window with its button out of reach. The review folds to fit this box first
                  // (use-fits-screen measures a scroll box's bottom); anything left scrolls inside it. No overscroll-contain:
                  // it kept the wheel from reaching the page while the pointer was over the card.
                  stickySidebar && "lg:max-h-[calc(100dvh-176px)] lg:overflow-y-auto lg:[scrollbar-width:thin]",
                )}
                data-frame="sidebar"
                data-testid={sidebarTestId}
              >
                <div>{sidebar}</div>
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
}

/**
 * Each page's phone action bar: its main action, then its other actions, which PhoneActionPair
 * shows as one button when there is one and behind Manage when there are more. The desktop sidebar keeps them all.
 */
export const DETAIL_MOBILE_BARS = {
  lend: {
    main: { kind: "deposit", label: "Deposit" },
    more: [{ kind: "withdraw", label: "Withdraw" }],
  },
  asset: {
    main: { kind: "borrow", label: "Borrow" },
    more: [{ kind: "repay", label: "Repay" }],
  },
  loop: {
    main: { kind: "loop", label: "Loop" },
    more: [
      { kind: "deleverage", label: "Deleverage" },
      { kind: "close", label: "Close" },
    ],
  },
  pool: {
    main: { kind: "supply", label: "Pledge" },
    more: [
      { kind: "remove", label: "Remove" },
      { kind: "claim", label: "Collect" },
    ],
  },
} as const satisfies Record<DetailProduct, { main: MobileAction; more: readonly MobileAction[] }>

/** The actions a page's bar links to: Deposit and Withdraw on Lend, Pledge (supply), Remove and Claim on a pool… */
export type DetailMobileActionKind<P extends DetailProduct> =
  (typeof DETAIL_MOBILE_BARS)[P]["main"]["kind"] | (typeof DETAIL_MOBILE_BARS)[P]["more"][number]["kind"]

/**
 * A detail page's phone action bar: two buttons, the main action and its other one or Manage (PhoneActionPair). On the
 * page every action links to its action page; in the loading shell (no `href`) each is the same box without a link. A
 * guest's bar is the one access button, on the page and in the shell alike (MobileDetailActionBar). `more` adds actions
 * that open on the page itself (the pool's Increase) to the Manage sheet.
 */
export function DetailMobileActions<P extends DetailProduct>({
  product,
  href,
  more,
}: {
  product: P
  href?: (kind: DetailMobileActionKind<P>) => string
  more?: readonly PhoneAction[]
}) {
  const bar: { main: MobileAction; more: readonly MobileAction[] } = DETAIL_MOBILE_BARS[product]
  const action = (entry: MobileAction): PhoneAction => ({
    key: entry.kind,
    label: entry.label,
    href: href?.(entry.kind as DetailMobileActionKind<P>),
  })
  return (
    <MobileDetailActionBar className="grid grid-cols-2 gap-3">
      <PhoneActionPair main={action(bar.main)} more={[...bar.more.map(action), ...(more ?? [])]} placeholder={!href} />
    </MobileDetailActionBar>
  )
}

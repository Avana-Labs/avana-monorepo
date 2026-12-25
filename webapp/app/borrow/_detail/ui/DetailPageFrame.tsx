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

export type DetailProduct = "lend" | "pool" | "asset" | "loop"

const CRUMB_LINK_CLASS = "tap-area-y relative inline-flex items-center transition-colors [--tap-min:32px] hover:text-foreground"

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
  rootClassName?: string
  rootRef?: (node: HTMLDivElement | null) => void
  mainTestId?: string
  crumbLabel: ReactNode
  crumbHref?: string
  name: ReactNode
  identity: ReactNode
  /** The page's three round links on the back row's right end, below lg (phones and tablets have room there); from lg they sit in the identity row instead. */
  crumbLinks?: ReactNode
  children: ReactNode
  sidebar: ReactNode
  sidebarTestId?: string
  stickySidebar?: boolean
  mobileBar?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <div className={rootClassName} ref={rootRef}>
      <main className="pb-24 pt-6 md:pb-12 md:pt-10" data-testid={mainTestId}>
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
                  stickySidebar && "lg:sticky lg:top-[112px]",
                  // Never taller than the screen under it and above the 48px footer bar: a Remove review at 1024×768 ran 75px past the window with its button out of reach.
                  stickySidebar && "lg:max-h-[calc(100dvh-176px)] lg:overflow-y-auto lg:overscroll-contain lg:[scrollbar-width:thin]",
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

export type DetailMobileActionKind<P extends DetailProduct> =
  (typeof DETAIL_MOBILE_BARS)[P]["main"]["kind"] | (typeof DETAIL_MOBILE_BARS)[P]["more"][number]["kind"]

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

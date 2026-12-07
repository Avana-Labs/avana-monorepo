"use client"

import { lazy, Suspense, useState, type ReactNode } from "react"
import { CommentOutline, GlobeOutline, XLogo } from "@/app/components/icons"
import type { DexLinks } from "@/app/lib/detail-page/dex-links"
import { cn } from "@/lib/utils"
import { sizedLocalIconSrc } from "@/app/lib/local-asset-icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { MorphPart } from "@/app/components/morph"

/**
 * The detail heroes' layout (Lend, Borrow pool, Borrow asset and Loop), shared with the pages' loading shell
 * (app/components/loading-states.tsx). The shell draws these same pieces with grey bars where the values go, so the
 * page replaces it box for box instead of shifting when its data arrives.
 */

/** The title row: the title, then the symbol on single-asset pages ("wide" leaves Lend's larger gap before it). */
const TITLE_ROW_CLASS = {
  tight: "flex min-w-0 translate-y-1 items-baseline gap-2.5 whitespace-nowrap",
  wide: "flex min-w-0 translate-y-1 items-baseline gap-3 whitespace-nowrap",
} as const

export const HERO_TITLE_CLASS = "min-w-0 truncate text-[24px] font-normal leading-8 tracking-[-0.01em] text-foreground"

/** The dot between a Loop title's pair and its debt ("USDC / GHO · Borrow GHO", translateLoopMarketTitle). */
const TITLE_PART_SEPARATOR = " · "

/** A two-part title's part after the dot ("Borrow GHO"), or null for a title without one. */
function titleSecondPart(title: string): string | null {
  const at = title.indexOf(TITLE_PART_SEPARATOR)
  return at < 0 ? null : title.slice(at + TITLE_PART_SEPARATOR.length)
}

/**
 * A title in two parts, the Loop page's "USDC / GHO · Borrow GHO", inside the hero's h1. From sm up it is one line; a
 * phone keeps only the pair on the title line (C25, Josue 7 Dec 2026: one line, never two) and shows the part after
 * the dot muted on the chip row (HeroTitlePhoneTag). The page's hero and its loading shell both draw it, so the shell's
 * title block is the page's. A title without the dot is drawn as it is.
 */
export function HeroTwoPartTitle({ title }: { title: string }) {
  const second = titleSecondPart(title)
  if (second === null) return <>{title}</>
  return (
    <>
      <span>{title.slice(0, title.indexOf(TITLE_PART_SEPARATOR))}</span>
      <span className="max-sm:hidden">
        {TITLE_PART_SEPARATOR}
        {second}
      </span>
    </>
  )
}

/** The muted text a phone's chip row starts with: a two-part title's part after the dot (C25). */
export const HERO_TITLE_PHONE_TAG_CLASS =
  "inline-flex h-6 shrink-0 items-center text-[13px] text-muted-foreground sm:hidden"

/** A phone's "Borrow GHO" on the chip row, beside the address (C25); nothing for a one-part title or from sm up. */
export function HeroTitlePhoneTag({ title }: { title: string }) {
  const second = titleSecondPart(title)
  if (second === null) return null
  return (
    <span className={HERO_TITLE_PHONE_TAG_CLASS} data-testid="hero-title-phone-tag">
      {second}
    </span>
  )
}

export const HERO_SUBTITLE_CLASS = "shrink-0 text-[18px] font-medium leading-none tracking-[-0.01em] text-foreground/55"

/** The Borrow pool hero draws its share icon smaller than the other pages'. */
export const POOL_SHARE_ICON_CLASS = "h-3.5 w-3.5"

/** The Borrow asset hero draws a token without an icon with a slightly larger short label. */
export const ASSET_SHORT_LABEL_CLASS = "text-[13px] font-medium"

/**
 * The identity row's round links (website, X, share): a desktop thing, from `lg` up on every detail page; phones and
 * tablets show none (C20, Josue 7 Dec). They sit on the chips' line (UX20, Josue 5 Dec): the 36px buttons end 6px under
 * the 24px chips, so both share one centre line.
 */
const LINKS_CLASS = "hidden shrink-0 items-center gap-2 self-end -mb-1.5 pl-5 lg:flex"

/** The identity row: token icons, the title with the contract line under it, and the round links at the end. */
export function HeroIdentityFrame({
  icons,
  leading,
  title,
  subtitle,
  titleRow = "tight",
  contractLine,
  links,
  actions,
  titleMorphKey,
  className,
}: {
  icons: ReactNode
  leading?: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  titleRow?: keyof typeof TITLE_ROW_CLASS
  contractLine: ReactNode
  links: ReactNode
  actions?: ReactNode
  /**
   * The morph key of the title row (T4): the title and the symbol after it fly as one part ("title"), so the symbol
   * never sits off the title's baseline while the title moves.
   */
  titleMorphKey?: string
  className?: string
}) {
  return (
    <header className={cn("pb-5", className)}>
      <div className="flex items-center justify-between gap-6">
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          <div className="relative shrink-0" data-frame="icons">
            {leading}
            {icons}
          </div>

          <div className="min-w-0">
            {titleMorphKey ? (
              <MorphPart morphKey={titleMorphKey} part="title">
                <div className={TITLE_ROW_CLASS[titleRow]} data-frame="title">
                  {title}
                  {subtitle}
                </div>
              </MorphPart>
            ) : (
              <div className={TITLE_ROW_CLASS[titleRow]} data-frame="title">
                {title}
                {subtitle}
              </div>
            )}
            {contractLine}
          </div>
        </div>

        <div className={LINKS_CLASS} data-frame="links">
          {links}
          {actions}
        </div>
      </div>
    </header>
  )
}

/** A pair's two token icons, the second tucked under the first. */
export function HeroAvatarPair({ children }: { children: ReactNode }) {
  return <div className="flex -space-x-2 sm:-space-x-2.5">{children}</div>
}

/**
 * The icon box: 36px on a phone (C25, Josue 7 Dec 2026: a shorter header), 48px from sm. It is inline, so in the identity row's icon cell it sits on a text line, and the cell is that
 * line's height (53.6px with the 14px body text), not 48px. The loading shell's grey circle sits in the same box, so
 * the cell is the same height before and after the page comes in (T3).
 */
export const HERO_AVATAR_CLASS = "inline-flex size-9 items-center justify-center sm:size-12"

/** The icon itself and the loading shell's grey circle: the box's size. */
export const HERO_AVATAR_SIZE_CLASS = "size-9 sm:size-12"

/** One 48px token icon, or its short label when the token has no icon. */
export function HeroTokenAvatar({
  label,
  iconUrl,
  shortLabel,
  textClass,
  shortLabelClassName = "text-[12px] font-medium",
}: {
  label: string
  iconUrl?: string | null
  shortLabel: string
  textClass?: string
  shortLabelClassName?: string
}) {
  // A file that fails to load draws the token's letter, never a broken image (C12).
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const showIcon = Boolean(iconUrl) && failedUrl !== iconUrl
  return (
    <span role="img" className={cn(HERO_AVATAR_CLASS, textClass)} aria-label={label}>
      {showIcon && iconUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={sizedLocalIconSrc(iconUrl, 64)}
          alt=""
          className={cn(HERO_AVATAR_SIZE_CLASS, "object-contain")}
          width={48}
          height={48}
          fetchPriority="high"
          onError={() => setFailedUrl(iconUrl)}
        />
      ) : (
        <span className={shortLabelClassName}>{shortLabel}</span>
      )}
    </span>
  )
}

/** Every round link's box: 40px on phones, 36px from md, the icon in the foreground colour. */
export const HERO_LINK_BUTTON_CLASS =
  "flex size-10 items-center justify-center rounded-full text-foreground transition-colors hover:bg-hover md:size-9"

export function HeroLinkButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className={HERO_LINK_BUTTON_CLASS}>
      {children}
    </button>
  )
}

/**
 * The identity row's three round links: website, X and share, drawn as tokens.xyz draws them (UX21, Josue 5 Dec): one
 * outline family at 18px, a plain globe, the X mark and a plain speech bubble, in the foreground colour.
 */
export function HeroLinks({
  xLabel,
  onWebsite,
  onX,
  onShare,
  shareIconClassName = "h-[18px] w-[18px]",
  dex,
  explorerHref = null,
}: {
  xLabel: string
  onWebsite: () => void
  onX: () => void
  onShare: () => void
  shareIconClassName?: string
  /** An LP page's DEX: the globe then opens a menu of the pool on its DEX, the DEX's website and the explorer. */
  dex?: DexLinks | null
  /** The pool contract's explorer page, the menu's last row; left out when there is none. */
  explorerHref?: string | null
}) {
  const { t } = useTranslation()
  return (
    <>
      {dex ? (
        <HeroDexMenuSlot dex={dex} explorerHref={explorerHref} />
      ) : (
        <HeroLinkButton label={t("Website")} onClick={onWebsite}>
          <GlobeOutline className="h-[18px] w-[18px]" />
        </HeroLinkButton>
      )}
      <HeroLinkButton label={xLabel} onClick={onX}>
        <XLogo className="h-[18px] w-[18px]" />
      </HeroLinkButton>
      <HeroLinkButton label={t("Share")} onClick={onShare}>
        <CommentOutline className={shareIconClassName} />
      </HeroLinkButton>
    </>
  )
}

/**
 * An LP page's globe menu, loaded only where a page has a DEX: the dropdown it needs (Radix and its positioning) stays
 * out of every other page using this title row (the token pages, Rewards). Until it loads, the same globe holds its
 * place, so the row does not move.
 */
const HeroDexMenu = lazy(() => import("./hero-dex-menu").then((module) => ({ default: module.HeroDexMenu })))

function HeroDexMenuSlot({ dex, explorerHref }: { dex: DexLinks; explorerHref: string | null }) {
  const { t } = useTranslation()
  return (
    <Suspense
      fallback={
        <button type="button" aria-label={t("Website")} className={HERO_LINK_BUTTON_CLASS}>
          <GlobeOutline className="h-[18px] w-[18px]" />
        </button>
      }
    >
      <HeroDexMenu dex={dex} explorerHref={explorerHref} />
    </Suspense>
  )
}

/** The hero under the identity row; its bottom margin differs per page (Loop's stats strip follows closer). */
export function HeroSection({
  className,
  testId,
  children,
}: {
  className?: string
  testId?: string
  children: ReactNode
}) {
  return (
    <section className={cn("flex flex-col gap-5", className)} data-testid={testId} data-frame="hero">
      {children}
    </section>
  )
}

/** The chart's card: its top padding puts the figure and the chart where every detail page draws them. */
export function HeroChartCard({ testId, children }: { testId?: string; children: ReactNode }) {
  return (
    <div className="pt-4" data-testid={testId} data-frame="chart-card">
      {children}
    </div>
  )
}

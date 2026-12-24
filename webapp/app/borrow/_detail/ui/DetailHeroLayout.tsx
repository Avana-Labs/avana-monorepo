"use client"

import { useState, type ReactNode } from "react"
import { GlobeOutline, XLogo } from "@/app/components/icons"
import type { LearnLink } from "@/app/lib/detail-page/learn-links"
import { cn } from "@/lib/utils"
import { localIconSrc } from "@/app/lib/local-asset-icons"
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

export const HERO_TITLE_CLASS = "min-w-0 break-words text-[24px] font-normal leading-8 tracking-[-0.01em] text-foreground"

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

/** The Borrow asset hero draws a token without an icon with a slightly larger short label. */
export const ASSET_SHORT_LABEL_CLASS = "text-[13px] font-medium"

/**
 * The identity row's round links, from `lg` up on every detail page; below lg the page's back row carries them instead
 * (C40, DetailPageFrame's `crumbLinks`). They sit on the chips' line (UX20, Josue 5 Dec): the 36px buttons end 6px under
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
  return <div className="flex -space-x-2.5">{children}</div>
}

/**
 * The icon box: 48px at every width, the Borrow page's Trending cards' size (C45, Josue 7 Dec 2026: C25's 36px phone icon was too small). It is inline, so in the identity row's icon cell it sits on a text line, and the cell is that
 * line's height (53.6px with the 14px body text), not 48px. The loading shell's grey circle sits in the same box, so
 * the cell is the same height before and after the page comes in (T3).
 */
export const HERO_AVATAR_CLASS = "inline-flex size-12 items-center justify-center"

/** The icon itself and the loading shell's grey circle: the box's size. */
export const HERO_AVATAR_SIZE_CLASS = "size-12"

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
          src={localIconSrc(iconUrl)}
          alt=""
          className={cn(HERO_AVATAR_SIZE_CLASS, "object-contain")}
          width={48}
          height={48}
          decoding="sync"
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

/** A learn-more link's mark: the site's own logo at 18px (C36: real logos only), X's mark for X. */
function LearnLinkIcon({ link }: { link: LearnLink }) {
  if (link.logoSrc) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a site's small local logo at a fixed box
      <img
        src={localIconSrc(link.logoSrc)}
        alt=""
        width={18}
        height={18}
        className="size-[18px] rounded-full object-contain"
      />
    )
  }
  return link.kind === "x" ? <XLogo className="h-[18px] w-[18px]" /> : <GlobeOutline className="h-[18px] w-[18px]" />
}

/**
 * The identity row's three round links, each opening its page in a new tab (C36, Josue 7 Dec 2026: no menu, no
 * copy-link button). Pool pages: the pool on its DEX, X, DeFiLlama; token pages: CoinGecko, X, Google News
 * (lib/detail-page/learn-links.ts). `links` null is the loading shell: `slots` empty round slots of the same size (a
 * testnet pool page has two, X and DeFiLlama).
 */
export function HeroLinks({ links, slots = 3 }: { links: readonly LearnLink[] | null; slots?: number }) {
  const { t } = useTranslation()
  if (!links) {
    return (
      <>
        {Array.from({ length: slots }, (_, slot) => (
          <span key={slot} aria-hidden className={HERO_LINK_BUTTON_CLASS} data-testid="hero-link-slot">
            <span className="size-[18px] rounded-full bg-muted" />
          </span>
        ))}
      </>
    )
  }
  return (
    <>
      {links.map((link) => (
        <a
          key={link.kind}
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t(link.label)}
          title={t(link.label)}
          className={HERO_LINK_BUTTON_CLASS}
          data-testid={`hero-link-${link.kind}`}
        >
          <LearnLinkIcon link={link} />
        </a>
      ))}
    </>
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

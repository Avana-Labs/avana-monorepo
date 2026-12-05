"use client"

import { useState, type ReactNode } from "react"
import { ArrowUpRight, CommentOutline, GlobeOutline, Search, XLogo } from "@/app/components/icons"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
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

/**
 * A title in two parts, the Loop page's "USDC / GHO · Borrow GHO", inside the hero's h1. Phones keep the pair on the
 * title line and give the part after the dot the line under it (QA, 3 Dec 2026: at 390px the one 24px line was cut);
 * from sm up it is the one line it was. The page's hero and its loading shell both draw it, so the shell's title
 * block is the page's. A title without the dot is drawn as it is.
 */
export function HeroTwoPartTitle({ title }: { title: string }) {
  const at = title.indexOf(TITLE_PART_SEPARATOR)
  if (at < 0) return <>{title}</>
  return (
    <>
      <span>{title.slice(0, at)}</span>
      <span className="max-sm:hidden">{TITLE_PART_SEPARATOR}</span>
      <span className="max-sm:block max-sm:truncate">{title.slice(at + TITLE_PART_SEPARATOR.length)}</span>
    </>
  )
}

export const HERO_SUBTITLE_CLASS =
  "shrink-0 text-[18px] font-medium leading-none tracking-[-0.01em] text-foreground/55"

/** The Borrow pool hero draws its share icon smaller than the other pages'. */
export const POOL_SHARE_ICON_CLASS = "h-3.5 w-3.5"

/** The Borrow asset hero draws a token without an icon with a slightly larger short label. */
export const ASSET_SHORT_LABEL_CLASS = "text-[13px] font-medium"

/**
 * Where the identity row shows its round links: from `lg` up on most pages; from `sm` up on the Borrow pool page,
 * whose phones show them at the end of the breadcrumb row instead (DetailPageFrame's `crumbLinks`). They sit on the
 * chips' line (UX20, Josue 5 Dec): the 36px buttons end 6px under the 24px chips, so both share one centre line.
 */
const LINKS_CLASS = {
  sm: "hidden shrink-0 items-center gap-2 self-end -mb-1.5 pl-5 sm:flex",
  lg: "hidden shrink-0 items-center gap-2 self-end -mb-1.5 pl-5 lg:flex",
} as const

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
  linksFrom = "lg",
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
  /** The smallest screen the row shows its round links on (LINKS_CLASS). */
  linksFrom?: keyof typeof LINKS_CLASS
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
        <div className="flex min-w-0 items-center gap-4">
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

        <div className={LINKS_CLASS[linksFrom]} data-frame="links">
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
 * The 48px icon box. It is inline, so in the identity row's icon cell it sits on a text line, and the cell is that
 * line's height (53.6px with the 14px body text), not 48px. The loading shell's grey circle sits in the same box, so
 * the cell is the same height before and after the page comes in (T3).
 */
export const HERO_AVATAR_CLASS = "inline-flex size-12 items-center justify-center"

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
          className="size-12 object-contain"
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
const HERO_LINK_BUTTON_CLASS =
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
        <HeroDexMenu dex={dex} explorerHref={explorerHref} />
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

/** A menu row: its mark, its text and the outbound arrow, opening in a new tab. */
function DexMenuLink({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) {
  return (
    <DropdownMenuItem asChild>
      <a href={href} target="_blank" rel="noopener noreferrer">
        {icon}
        <span className="flex-1">{children}</span>
        <ArrowUpRight aria-hidden className="text-muted-foreground" />
      </a>
    </DropdownMenuItem>
  )
}

/**
 * An LP page's globe (UX21, Josue 5 Dec): a menu, as the Activity rail's options menu draws one, with the pool on its
 * DEX (its own page on a real chain, else the DEX's pools list), the DEX's website and the pool contract on the
 * explorer. The trigger is the same 18px globe in the same round box, so the row does not move.
 */
function HeroDexMenu({ dex, explorerHref }: { dex: DexLinks; explorerHref: string | null }) {
  const { t } = useTranslation()
  const poolLabel = (dex.poolIsExact ? t("Pool on {dex}") : t("Pools on {dex}")).replace("{dex}", dex.name)
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={t("Website")} className={HERO_LINK_BUTTON_CLASS}>
          <GlobeOutline className="h-[18px] w-[18px]" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56" data-testid="hero-dex-menu">
        <DexMenuLink
          href={dex.poolHref}
          icon={
            dex.logoSrc ? (
              // eslint-disable-next-line @next/next/no-img-element -- a tiny local DEX mark at a fixed box
              <img
                src={sizedLocalIconSrc(dex.logoSrc, 14)}
                alt=""
                aria-hidden="true"
                width={14}
                height={14}
                className="size-3.5 shrink-0 rounded-full"
              />
            ) : null
          }
        >
          {poolLabel}
        </DexMenuLink>
        <DexMenuLink href={dex.websiteHref} icon={<GlobeOutline aria-hidden />}>
          {t("{dex} website").replace("{dex}", dex.name)}
        </DexMenuLink>
        {explorerHref ? (
          <DexMenuLink href={explorerHref} icon={<Search aria-hidden />}>
            {t("View on explorer")}
          </DexMenuLink>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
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

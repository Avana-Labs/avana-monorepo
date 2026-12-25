"use client"

import { useState, type ReactNode } from "react"
import { GlobeOutline, XLogo } from "@/app/components/icons"
import type { LearnLink } from "@/app/lib/detail-page/learn-links"
import { cn } from "@/lib/utils"
import { localIconSrc } from "@/app/lib/local-asset-icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { MorphPart } from "@/app/components/morph"

const TITLE_ROW_CLASS = {
  tight: "flex min-w-0 translate-y-1 items-baseline gap-2.5 whitespace-nowrap",
  wide: "flex min-w-0 translate-y-1 items-baseline gap-3 whitespace-nowrap",
} as const

export const HERO_TITLE_CLASS = "min-w-0 break-words text-[24px] font-normal leading-8 tracking-[-0.01em] text-foreground"

const TITLE_PART_SEPARATOR = " · "

function titleSecondPart(title: string): string | null {
  const at = title.indexOf(TITLE_PART_SEPARATOR)
  return at < 0 ? null : title.slice(at + TITLE_PART_SEPARATOR.length)
}

/** From sm up it is one line; a phone keeps only the pair on the title line (one line, never two) and shows the part after the dot muted on the chip row (HeroTitlePhoneTag). */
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

export const HERO_TITLE_PHONE_TAG_CLASS =
  "inline-flex h-6 shrink-0 items-center text-[13px] text-muted-foreground sm:hidden"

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

export const ASSET_SHORT_LABEL_CLASS = "text-[13px] font-medium"

/** The identity row's round links, from `lg` up on every detail page; below lg the page's back row carries them instead (DetailPageFrame's `crumbLinks`). */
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
  /** The morph key of the title row: the title and the symbol after it fly as one part ("title"), so the symbol never sits off the title's baseline while the title moves. */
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

export function HeroAvatarPair({ children }: { children: ReactNode }) {
  return <div className="flex -space-x-2.5">{children}</div>
}

export const HERO_AVATAR_CLASS = "inline-flex size-12 items-center justify-center"

export const HERO_AVATAR_SIZE_CLASS = "size-12"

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
  // A file that fails to load draws the token's letter, never a broken image.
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

/** The identity row's three round links, each opening its page in a new tab (no menu, no copy-link button). */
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

export function HeroChartCard({ testId, children }: { testId?: string; children: ReactNode }) {
  return (
    <div className="pt-4" data-testid={testId} data-frame="chart-card">
      {children}
    </div>
  )
}

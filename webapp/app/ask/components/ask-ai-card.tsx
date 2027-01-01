"use client"

import { useState, type ReactNode } from "react"
import Link from "next/link"
import { ActionTokenIcon, ActionTokenPairIcon } from "@/app/components/action-page/action-token-icon"
import { ArrowUpRight } from "@/app/components/icons"
import { getTokenIconMeta } from "@/app/lib/token-icons"
import { VenueIcon } from "@/app/portfolio-2/tabs/group-primitives"
import { cn } from "@/lib/utils"

/** A token the app can draw: it has artwork or its own colours. Any other word ("Uniswap", "Show") would draw as letters in a grey circle. */
export function isToken(symbol: string): boolean {
  const meta = getTokenIconMeta(symbol)
  return Boolean(meta.iconUrl) || meta.bgClass !== "bg-muted"
}

/** The token symbols a market's name leads with ("WETH / USDT · Uniswap v2" → WETH, USDT). */
export function marketIcons(label: string): string[] {
  return label
    .split("·")[0]!
    .replace(/^\s*\d{1,2}\s*\/\s*\d{1,2}\s+/, "")
    .split(/[/-]/)
    .map((part) => part.trim().split(/\s+/)[0] ?? "")
    .filter((symbol) => /^[A-Za-z][A-Za-z0-9.]{1,11}$/.test(symbol) && isToken(symbol))
    .slice(0, 2)
}

/** Every card in a reply: the search pop-up's frame, heading and rows. */
export function AskCard({
  title,
  aside,
  footer,
  children,
  label,
  testId,
  className,
  titleClassName,
}: {
  title?: ReactNode
  aside?: ReactNode
  footer?: ReactNode
  children: ReactNode
  label?: string
  testId?: string
  className?: string
  titleClassName?: string
}) {
  return (
    <section
      aria-label={label}
      data-testid={testId}
      className={cn("w-full min-w-0 overflow-hidden rounded-radius-xl border border-border bg-background", className)}
    >
      {title || aside ? (
        <div className="flex items-center gap-2 px-4 pb-1 pt-3 text-[13px] font-medium leading-5 text-muted-foreground">
          <h3 className={cn("min-w-0 truncate", titleClassName)} data-testid="ask-ai-result-title">
            {title}
          </h3>
          {/* Half the row at most, wrapping past that: a long header never runs out of a phone's card. */}
          {aside ? <span className="ms-auto min-w-0 max-w-[50%] shrink-0 text-end">{aside}</span> : null}
        </div>
      ) : null}
      <div className="p-2">{children}</div>
      {footer ? <div className="border-t border-border px-4 py-2 text-[12px] leading-5 text-muted-foreground">{footer}</div> : null}
    </section>
  )
}

/** A row's icons in a slot as wide as a pair, so names line up; `hug` (a chip) keeps only the icons' own width. */
export function AskCardIcons({ symbols, hug = false }: { symbols?: string[]; hug?: boolean }) {
  const [first, second] = symbols ?? []
  if (!first) return null
  return (
    <span className={cn("flex shrink-0 items-center", !hug && "w-[46px]")}>
      {second ? (
        <ActionTokenPairIcon collateralSymbol={first} borrowSymbol={second} size="sm" />
      ) : (
        <ActionTokenIcon symbol={first} size="sm" />
      )}
    </span>
  )
}

/** One row as search draws it: icons, a name with its tag, a quiet second line, the figure on the right. */
export function AskCardRow({
  icons,
  venue,
  title,
  wrapTitle = false,
  tag,
  subtitle,
  metric,
  note,
  href,
  onSelect,
  testId,
}: {
  icons?: string[]
  venue?: string
  title: string
  /** A title that is a sentence (a proposal's name) takes two lines on a phone, in place of the second line. */
  wrapTitle?: boolean
  tag?: string
  /** The second line: one string split at " / ", or its facts already apart (a pair such as "WETH / wstETH" stays one). */
  subtitle?: string | readonly string[]
  metric?: ReactNode
  note?: ReactNode
  href?: string
  onSelect?: () => void
  testId?: string
}) {
  const [open, setOpen] = useState(false)
  const facts = typeof subtitle === "string" || subtitle === undefined ? (subtitle ?? "").split(" / ") : subtitle.filter(Boolean)
  const [first, ...more] = facts
  const subtitleText = facts.join(" / ")
  const body = (
    <>
      {venue ? (
        <span className="flex w-[46px] shrink-0 items-center">
          <VenueIcon venue={venue} />
        </span>
      ) : (
        <AskCardIcons symbols={icons} />
      )}
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className={cn("min-w-0 text-[14px] font-medium leading-5 text-foreground max-sm:text-[13px]", wrapTitle ? "max-sm:line-clamp-2 sm:truncate" : "truncate", open && "line-clamp-none whitespace-normal")} title={title}>
            {title}
          </span>
          {tag ? (
            <span className="shrink-0 rounded-full bg-field-bottom px-2 py-0.5 text-[10px] font-medium leading-4 text-muted-foreground">
              {tag}
            </span>
          ) : null}
        </span>
        {subtitleText ? (
          <span className={cn("block text-[12px] leading-5 text-muted-foreground", !open && "truncate", !open && wrapTitle && "max-sm:hidden")} title={subtitleText}>
            {first}
            {/* A phone keeps the first fact whole; the rest shows on wider screens, or when the row is opened. */}
            {more.length ? <span className={cn(!open && "max-sm:hidden")}> / {more.join(" / ")}</span> : null}
          </span>
        ) : null}
      </span>
      {metric ? (
        // Half the row at most: a long figure wraps under itself instead of running out of the card on a phone.
        <span className="flex min-w-0 max-w-[50%] shrink-0 flex-col items-end text-end text-[13px] font-medium leading-5 tabular-nums text-foreground [overflow-wrap:anywhere]">
          {metric}
          {note}
        </span>
      ) : null}
      {href || onSelect ? (
        <ArrowUpRight
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 max-sm:hidden"
        />
      ) : null}
    </>
  )
  const base = "group flex w-full min-w-0 items-center gap-3 rounded-radius-md px-2 py-2 text-left max-sm:gap-2"
  const live = cn(base, "transition-colors hover:bg-field-bottom")
  if (onSelect)
    return (
      <button type="button" className={live} onClick={onSelect} data-testid={testId} data-ask-row="">
        {body}
      </button>
    )
  if (href)
    return (
      <Link href={href} className={live} data-testid={testId} data-ask-row="">
        {body}
      </Link>
    )
  // A row that opens nothing opens its own second line: a touch screen has no tooltip for what was cut.
  if (subtitleText)
    return (
      <button type="button" className={live} aria-expanded={open} onClick={() => setOpen(!open)} data-testid={testId} data-ask-row="">
        {body}
      </button>
    )
  return (
    <div className={base} data-testid={testId} data-ask-row="">
      {body}
    </div>
  )
}

/** Health factor on a thin track from 1 (liquidation) to 3: where it was, faint, and where it goes. */
export function HealthMeter({ before, after }: { before: number | null; after: number | null }) {
  if (after === null) return null
  const share = (value: number) => `${Math.round(Math.min(1, Math.max(0.03, (value - 1) / 2)) * 100)}%`
  return (
    <span aria-hidden className="relative mt-1 block h-1 w-20 overflow-hidden rounded-full bg-field-bottom" data-testid="ask-ai-health-meter">
      {before !== null ? <span className="absolute inset-y-0 start-0 rounded-full bg-muted-foreground/25" style={{ width: share(before) }} /> : null}
      <span
        className={cn(
          "absolute inset-y-0 start-0 rounded-full transition-[width] duration-200",
          after < 1 ? "bg-destructive" : after < 1.5 ? "bg-warning" : "bg-success",
        )}
        style={{ width: share(after) }}
      />
    </span>
  )
}

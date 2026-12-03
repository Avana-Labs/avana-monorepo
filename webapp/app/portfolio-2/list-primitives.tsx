"use client"

import Link from "next/link"
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/** A bordered list of rows (deposits, loops, markets), as the redesigned Portfolio draws them. */
export function ListSurface({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-radius-md border border-border bg-background", className)}>
      <div className="divide-y divide-border dark:divide-white/6">{children}</div>
    </div>
  )
}

/** A section heading over a list, with its quiet note on the right. */
export function ListHeading({ title, note }: { title: string; note?: ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <h3 className="text-[16px] font-medium tracking-[-0.01em] text-foreground">{title}</h3>
      {note ? <span className="text-[13px] text-muted-foreground">{note}</span> : null}
    </div>
  )
}

/** One row: icon, title over subtitle, figure over its caption, then an optional action. */
export function ListRow({
  icon,
  title,
  subtitle,
  figure,
  caption,
  action,
  className,
}: {
  icon: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  figure?: ReactNode
  caption?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn("flex items-center gap-4 px-4 py-3.5 md:px-5", className)}>
      <div className="shrink-0">{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] text-foreground">{title}</div>
        {subtitle ? <div className="mt-0.5 truncate text-[13px] text-muted-foreground">{subtitle}</div> : null}
      </div>
      {figure != null || caption != null ? (
        <div className="shrink-0 text-right">
          {figure != null ? <div className="font-data text-[15px] text-foreground">{figure}</div> : null}
          {caption != null ? <div className="mt-0.5 text-[13px] text-muted-foreground">{caption}</div> : null}
        </div>
      ) : null}
      {action ? <div className="w-[72px] shrink-0 text-right">{action}</div> : null}
    </div>
  )
}

/** The plain blue text action a list row ends with ("Withdraw", "Deposit", "Open"). */
export function RowLinkAction({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="text-[14px] text-brand hover:underline">
      {label}
    </Link>
  )
}

/** A stat in the row of four under a tab ("Total supplied", "Net APY"...). */
export function TabStat({ label, value, tone }: { label: string; value: string; tone?: "positive" | "default" }) {
  return (
    <div className="min-w-0 border-border px-0 py-1 sm:border-l sm:px-5 sm:first:border-l-0 sm:first:pl-0">
      <div className="text-[13px] text-muted-foreground">{label}</div>
      <div className={cn("mt-1 truncate font-data text-[20px] text-foreground", tone === "positive" && "text-success")}>
        {value}
      </div>
    </div>
  )
}

/** The rounded outline button used for real actions (Borrow more, Repay, Loop more...). */
export const PILL_BUTTON_CLASS =
  "inline-flex h-8 items-center justify-center rounded-full border border-border bg-background px-3.5 text-[13px] text-foreground transition-colors hover:bg-muted"

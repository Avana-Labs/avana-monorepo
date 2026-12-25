"use client"

import type { HTMLAttributes, ReactNode } from "react"
import { cn } from "@/lib/utils"

export function MarketMobileCard({
  children,
  className,
  clickable = false,
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  children: ReactNode
  className?: string
  clickable?: boolean
}) {
  return (
    <div
      className={cn(
        // Use the same solid, rounded surface as Dashboard snapshot cards. Keep
        // touch cards free of a sticky hover state.
        "rounded-radius-card border-0 bg-card px-4 py-3 shadow-none",
        clickable ? "cursor-pointer" : "",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  )
}

export function MarketMobileCardHeader({
  identity,
  metric,
  className,
}: {
  identity: ReactNode
  metric?: ReactNode
  className?: string
}) {
  return (
    <div className={cn("flex items-start justify-between gap-3", className)}>
      <div className="min-w-0">{identity}</div>
      {metric ? <div className="shrink-0 text-right">{metric}</div> : null}
    </div>
  )
}

/** Stat rows under the card header. Owns the header gap (12px) so every card spaces it the same. */
export function MarketMobileStatList({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn("mt-3 divide-y divide-border leading-5", className)}>{children}</dl>
}

export function MarketMobileStatRow({
  label,
  value,
  valueClassName,
}: {
  label: ReactNode
  value: ReactNode
  valueClassName?: string
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "font-data text-[15px] font-normal tabular-nums whitespace-nowrap",
          valueClassName ?? "text-foreground",
        )}
      >
        {value}
      </dd>
    </div>
  )
}

"use client"

import { Children, Fragment } from "react"
import {
  ACTION_FIELD_STACK_CLASS,
  ACTION_FIELD_SURFACE_CLASS,
  ACTION_PRIMARY_SURFACE_CLASS,
  ACTION_SECONDARY_SURFACE_CLASS,
} from "@/app/components/action-page/action-surface-tokens"
import { FIELD_LABEL_BESIDE_ASIDE_CLASS } from "@/app/components/action-page/field-quick-chips"
import { cn } from "@/lib/utils"
import type { ComponentPropsWithoutRef, ReactNode } from "react"

export function SwapStyleField({
  label,
  children,
  tone = "raised",
  className,
  aside,
  ...props
}: {
  label: string
  children: React.ReactNode
  /** Shown at the end of the label row (the hover chips: 25/50/75/Max, quick-pick tokens). */
  aside?: ReactNode
  tone?: "raised" | "inset"
  className?: string
} & ComponentPropsWithoutRef<"div">) {
  return (
    <div
      className={cn(
        ACTION_FIELD_SURFACE_CLASS,
        // An open asset menu (a listbox inside the field) lifts the field above the boxes and buttons below it.
        "group/field relative transition-[border-color] duration-200 has-[[role=listbox]]:z-30",
        // Uniswap's swap panel: the field being typed in is a page-colored card with a hairline, the other a
        // neutral fill with no border. Focus only darkens the hairline; no colored glow.
        tone === "raised" &&
          cn(ACTION_PRIMARY_SURFACE_CLASS, "text-card-foreground focus-within:border-foreground/15"),
        tone === "inset" && cn(ACTION_SECONDARY_SURFACE_CLASS, "text-card-foreground"),
        className,
      )}
      data-testid="swap-style-field"
      data-tone={tone}
      {...props}
    >
      {/* Press feedback lives on the INNER content only, so a click bounces the
          label/amount — never the card surface or its border. The back-out timing
          function overshoots on release for a noticeable spring. Suppressed while an
          interactive control (the asset pill, the Max/Balance button) is pressed:
          scaling the wrapper would shift that control out from under the cursor
          mid-press and drop the click. */}
      <div
        className="origin-center transition-transform duration-200 motion-safe:active:scale-[0.96] [&:has(:is(button,a):active)]:!scale-100"
        style={{ transitionTimingFunction: "cubic-bezier(0.34, 1.56, 0.64, 1)" }}
      >
        {aside ? (
          <div className="relative flex items-center justify-between gap-2">
            <div className={cn("text-[14px] font-normal leading-5 text-muted-foreground", FIELD_LABEL_BESIDE_ASIDE_CLASS)}>{label}</div>
            {aside}
          </div>
        ) : (
          <div className="text-[14px] font-normal leading-5 text-muted-foreground">{label}</div>
        )}
        {children}
      </div>
    </div>
  )
}

export function SwapStyleFieldStack({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  const items = Children.toArray(children)
  return (
    <div className={cn(ACTION_FIELD_STACK_CLASS, className)} data-testid="swap-style-field-stack">
      {items.map((child, index) => (
        <Fragment key={index}>
          {child}
        </Fragment>
      ))}
    </div>
  )
}


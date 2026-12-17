"use client"

import { Children, Fragment } from "react"
import { ArrowDown } from "@/app/components/icons"
import {
  ACTION_FIELD_STACK_CLASS,
  ACTION_FIELD_SURFACE_CLASS,
  ACTION_PRIMARY_SURFACE_CLASS,
  ACTION_SECONDARY_SURFACE_CLASS,
} from "@/app/components/action-page/action-surface-tokens"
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
          <div className="flex items-center justify-between gap-2">
            <div className="text-[14px] font-normal leading-5 text-muted-foreground">{label}</div>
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
  showConnector = false,
}: {
  children: ReactNode
  className?: string
  showConnector?: boolean
}) {
  const items = Children.toArray(children)
  return (
    <div className={cn(ACTION_FIELD_STACK_CLASS, className)} data-testid="swap-style-field-stack">
      {items.map((child, index) => (
        <Fragment key={index}>
          {child}
          {showConnector && index === 0 && items.length > 1 ? (
            // Uniswap-style directional affordance between the two fields. Decorative
            // only (not a swap button): borrow's collateral→borrow flow isn't
            // reversible, so this indicates direction without implying a toggle.
            <div aria-hidden className="relative z-10 -my-3 flex justify-center">
              <span className="flex size-7 items-center justify-center rounded-radius-md border-4 border-background bg-field-bottom text-foreground">
                <ArrowDown className="size-3.5" />
              </span>
            </div>
          ) : null}
        </Fragment>
      ))}
    </div>
  )
}

/**
 * Uniswap's flip between Sell and Buy: the connector's arrow as a real button that swaps the two tokens.
 * It overlaps both fields, as the decorative connector does.
 */
export function SwapFlipButton({ onFlip, label, disabled = false }: { onFlip: () => void; label: string; disabled?: boolean }) {
  return (
    <div className="relative z-10 -my-4 flex justify-center">
      <button
        type="button"
        onClick={onFlip}
        disabled={disabled}
        aria-label={label}
        title={label}
        data-testid="swap-flip"
        className="flex size-9 items-center justify-center rounded-radius-md border-4 border-background bg-field-bottom text-foreground transition-transform duration-200 hover:rotate-180 disabled:pointer-events-none disabled:opacity-60"
      >
        <ArrowDown className="size-4" />
      </button>
    </div>
  )
}

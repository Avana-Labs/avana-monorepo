import * as React from "react"
import { Slot, Slottable } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { ChevronDown } from "@/app/components/icons"
import { cn } from "@/lib/utils"

/** The corner of brand and other filled buttons (B1, 6px). */
const PRIMARY_CORNER = "rounded-radius-control"

/**
 * The one secondary look (B2): a light gray fill with a subtle border on 8px corners, and a darker gray on hover (a
 * lighter step in dark mode), never brand cyan. Every non-brand button shares it. Secondary buttons carry no leading
 * icon; one that opens a menu ends on a small chevron (`chevron`).
 */
export const SECONDARY_BUTTON_LOOK_CLASS =
  "rounded-radius-control-secondary border border-border bg-control-secondary text-foreground hover:bg-control-secondary-hover"

/**
 * A table row's button (Loop, Borrow, Pledge, Swap, Unstake): the secondary look, which a hovered or focused row also
 * gives its hover fill, since the whole row opens the same action. Disabled, it keeps its fill and mutes its label.
 */
const ROW_LOOK = `w-auto ${SECONDARY_BUTTON_LOOK_CLASS} group-hover:bg-control-secondary-hover group-focus-within:bg-control-secondary-hover disabled:!opacity-100 disabled:!bg-control-secondary disabled:!text-muted-foreground`

/**
 * The 28px control size: 13px labels and 14px icons. It is the `table` size and every row button's
 * (`ROW_BUTTON_CLASS`), so a row button has one definition.
 */
export const BUTTON_CONTROL_SIZE_CLASS = "h-7 gap-1.5 px-2.5 py-0 text-[13px] [&_svg]:size-3.5"

// Each variant sets its own corner, so no two radius classes ever meet on one button.
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap text-[13px] font-normal leading-5 ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: `${PRIMARY_CORNER} bg-accent-primary text-accent-primary-foreground shadow-elev-1 hover:bg-accent-primary-hover`,
        destructive: `${PRIMARY_CORNER} bg-destructive text-destructive-foreground hover:bg-destructive/90`,
        outline: SECONDARY_BUTTON_LOOK_CLASS,
        secondary: SECONDARY_BUTTON_LOOK_CLASS,
        ghost: `${PRIMARY_CORNER} text-muted-foreground hover:bg-hover hover:text-foreground`,
        link: `${PRIMARY_CORNER} text-foreground underline-offset-2 hover:underline`,
        // Canonical action CTA (Uniswap-style solid brand fill). Disabled or empty ("Enter an amount")
        // is Uniswap's neutral gray fill with muted text, not a dimmed or tinted brand fill.
        brand: `w-full ${PRIMARY_CORNER} bg-brand text-brand-foreground hover:bg-brand/90 active:bg-brand/80 focus-visible:ring-brand/40 disabled:!opacity-100 disabled:bg-field-bottom disabled:text-muted-foreground`,
        // Secondary CTA that pairs with `brand` (matched height), in the secondary look.
        "brand-secondary": `w-full ${SECONDARY_BUTTON_LOOK_CLASS}`,
        // A table row's buttons. Both names keep working; a row's main action and its others share one look on
        // every width, never brand cyan.
        "table-secondary": ROW_LOOK,
        "table-primary": ROW_LOOK,
      },
      size: {
        default: "h-9 px-3",
        sm: "h-7 px-2.5 text-[12px]",
        lg: "h-10 px-4",
        icon: "h-9 w-9",
        // Full-height action-flow CTAs.
        cta: "h-14 px-4 text-[16px]",
        compact: "h-12 px-4 text-[15px]",
        table: BUTTON_CONTROL_SIZE_CLASS,
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
)

/** The small chevron a menu-opening button ends on, after its label ("Create PR ▾"). */
export const BUTTON_CHEVRON_CLASS = "-mr-0.5 text-muted-foreground"

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean
  /** The button opens a menu or more options: a small chevron-down follows the label. */
  chevron?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, chevron = false, children, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props}>
        <Slottable>{children}</Slottable>
        {chevron ? <ChevronDown aria-hidden="true" data-button-chevron="" className={BUTTON_CHEVRON_CLASS} /> : null}
      </Comp>
    )
  },
)
Button.displayName = "Button"

export { Button, buttonVariants }

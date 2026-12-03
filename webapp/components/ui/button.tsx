import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/**
 * The one secondary look (B1): a 1px neutral border on a transparent fill, and on hover a slightly darker gray fill (a
 * slightly lighter surface in dark mode), never brand cyan. Every non-brand button shares it.
 */
const SECONDARY_LOOK = "border border-border bg-transparent text-foreground hover:bg-surface-hover"

/**
 * A table row's button (Loop, Borrow, Pledge, Swap, Unstake): the secondary look, which a hovered or focused row also
 * gives it, since the whole row opens the same action. Disabled, it keeps the bare fill and mutes its label.
 */
const ROW_LOOK = `w-auto ${SECONDARY_LOOK} group-hover:bg-surface-hover group-focus-within:bg-surface-hover disabled:!opacity-100 disabled:!bg-transparent disabled:!text-muted-foreground`

/**
 * The 28px control size (B1): 13px labels and 14px icons. It is the `table` size and every row button's
 * (`ROW_BUTTON_CLASS`), so a row button has one definition.
 */
export const BUTTON_CONTROL_SIZE_CLASS = "h-7 gap-1.5 px-2.5 py-0 text-[13px] [&_svg]:size-3.5"

// Every size takes the one control corner (`rounded-radius-control`, 6px), brand CTAs included, so corners match.
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-radius-control text-[13px] font-normal leading-5 ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-accent-primary text-accent-primary-foreground shadow-elev-1 hover:bg-accent-primary-hover",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline: SECONDARY_LOOK,
        secondary: SECONDARY_LOOK,
        ghost: "text-muted-foreground hover:bg-hover hover:text-foreground",
        link: "text-foreground underline-offset-2 hover:underline",
        // Canonical action CTA (Uniswap-style solid brand fill). Disabled or empty ("Enter an amount")
        // is Uniswap's neutral gray fill with muted text, not a dimmed or tinted brand fill.
        brand:
          "w-full bg-brand text-brand-foreground hover:bg-brand/90 active:bg-brand/80 focus-visible:ring-brand/40 disabled:!opacity-100 disabled:bg-field-bottom disabled:text-muted-foreground",
        // Secondary CTA that pairs with `brand` (matched height and corner), in the secondary look.
        "brand-secondary": `w-full ${SECONDARY_LOOK}`,
        // A table row's buttons. Both names keep working; a row's main action and its others now share one look on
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

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
  },
)
Button.displayName = "Button"

export { Button, buttonVariants }

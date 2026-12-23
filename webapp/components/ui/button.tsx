import * as React from "react"
import { Slot, Slottable } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { ChevronDown } from "@/app/components/icons"
import { cn } from "@/lib/utils"

/** The secondary look's fill, border and hover, without its corner (the button's size sets that). */
const SECONDARY_FILL = "border border-border bg-control-secondary text-foreground hover:bg-control-secondary-hover"

/**
 * The one secondary look (B2): a light gray fill with a subtle border on 8px corners, and a darker gray on hover (a
 * lighter step in dark mode), never brand cyan. Every small non-brand button shares it. Secondary buttons carry no
 * leading icon; one that opens a menu ends on a small chevron (`chevron`).
 */
export const SECONDARY_BUTTON_LOOK_CLASS = `rounded-radius-control-secondary ${SECONDARY_FILL}`

/**
 * A table row's other buttons (Swap, Unstake, Withdraw): the secondary look, which a hovered or focused row also
 * gives its hover fill, since the whole row opens the same action. Disabled, it keeps its fill and mutes its label.
 */
const ROW_LOOK = `w-auto ${SECONDARY_FILL} group-hover:bg-control-secondary-hover group-focus-within:bg-control-secondary-hover disabled:!opacity-100 disabled:!bg-control-secondary disabled:!text-muted-foreground`

/**
 * A row's main action (Pledge, Loop, Deposit, Borrow): the soft brand look of an active filter pill and the tab count
 * badges, a light cyan fill with cyan text. The gray secondary look read as disabled on a gray row in light mode
 * (22 Dec review). Disabled, it falls back to the gray fill with a muted label.
 */
const ROW_PRIMARY_LOOK =
  "w-auto border border-brand/35 bg-brand-soft text-brand-soft-foreground hover:bg-brand/15 group-hover:bg-brand/15 group-focus-within:bg-brand/15 " +
  "dark:border-brand/40 dark:bg-brand/15 dark:hover:bg-brand/25 dark:group-hover:bg-brand/25 dark:group-focus-within:bg-brand/25 " +
  "disabled:!opacity-100 disabled:!border-border disabled:!bg-control-secondary disabled:!text-muted-foreground"

/**
 * The 28px control size: 13px labels and 14px icons. It is the `table` size and every row button's
 * (`ROW_BUTTON_CLASS`), so a row button has one definition.
 */
export const BUTTON_CONTROL_SIZE_CLASS = "h-7 gap-1.5 px-2.5 py-0 text-[13px] [&_svg]:size-3.5"

const SECONDARY_VARIANTS = ["outline", "secondary", "brand-secondary", "table-secondary", "table-primary"] as const
const PRIMARY_VARIANTS = ["default", "destructive", "ghost", "link", "brand"] as const

// The corner comes from the size (compound variants below), so no two radius classes ever meet on one button.
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap text-[13px] font-medium leading-5 ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-accent-primary text-accent-primary-foreground shadow-elev-1 hover:bg-accent-primary-hover",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline: SECONDARY_FILL,
        secondary: SECONDARY_FILL,
        ghost: "text-muted-foreground hover:bg-hover hover:text-foreground",
        link: "text-foreground underline-offset-2 hover:underline",
        // Canonical action CTA (Uniswap-style solid brand fill). Disabled or empty ("Enter an amount")
        // is Uniswap's neutral gray fill with muted text, not a dimmed or tinted brand fill.
        brand:
          "w-full bg-brand text-brand-foreground hover:bg-brand/90 active:bg-brand/80 focus-visible:ring-brand/40 disabled:!opacity-100 disabled:bg-field-bottom disabled:text-muted-foreground",
        // Secondary CTA that pairs with `brand` (matched height and corner).
        "brand-secondary": `w-full ${SECONDARY_FILL}`,
        // A table row's buttons: its main action in the soft brand look, its others in the gray secondary one.
        "table-secondary": ROW_LOOK,
        "table-primary": ROW_PRIMARY_LOOK,
      },
      size: {
        default: "h-9 px-3",
        sm: "h-7 px-2.5 text-[12px]",
        lg: "h-10 px-4",
        icon: "h-9 w-9",
        // Full-height action-flow CTAs.
        cta: "h-14 px-4 text-[16px]",
        compact: "h-12 px-4 text-[16px]",
        table: BUTTON_CONTROL_SIZE_CLASS,
      },
    },
    compoundVariants: [
      // Large CTAs keep their rounded 20px corners, and their secondary its raised surface (B1 restored).
      { size: ["cta", "compact"], class: "rounded-radius-xl" },
      {
        size: ["cta", "compact"],
        variant: "brand-secondary",
        class: "bg-surface-raised hover:bg-surface-hover",
      },
      // Default, large and icon buttons keep their 8px corners.
      { size: ["default", "lg", "icon"], class: "rounded-radius-sm" },
      // The small 28px buttons: brand and filled ones on the 6px control corner, the secondary look on 8px.
      { size: ["sm", "table"], variant: [...PRIMARY_VARIANTS], class: "rounded-radius-control" },
      { size: ["sm", "table"], variant: [...SECONDARY_VARIANTS], class: "rounded-radius-control-secondary" },
    ],
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
)

/** The small chevron a menu-opening button ends on, after its label. */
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

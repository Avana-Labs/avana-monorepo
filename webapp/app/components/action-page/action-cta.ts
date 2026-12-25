import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

type CtaSize = "default" | "compact"

const SIZE_TO_BUTTON = { default: "compact", compact: "compact" } as const

export function primaryCtaClass(
  opts: { disabled?: boolean; pending?: boolean; size?: CtaSize; className?: string } = {},
): string {
  const { disabled, pending, size = "default", className } = opts
  return cn(
    buttonVariants({ variant: "brand", size: SIZE_TO_BUTTON[size] }),
    "cursor-pointer disabled:cursor-not-allowed",
    disabled && "cursor-not-allowed bg-field-bottom text-muted-foreground hover:bg-field-bottom active:bg-field-bottom",
    pending && "opacity-80",
    className,
  )
}

export function secondaryCtaClass(opts: { size?: CtaSize; className?: string } = {}): string {
  const { size = "default", className } = opts
  return cn(buttonVariants({ variant: "brand-secondary", size: SIZE_TO_BUTTON[size] }), className)
}

export const SECONDARY_CTA_CLASS = secondaryCtaClass()

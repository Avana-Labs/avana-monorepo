"use client"

/* eslint-disable @next/next/no-img-element */
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react"
import { ChevronDown } from "@/app/components/icons"
import { cn } from "@/lib/utils"
import { HEADER_ICON_BUTTON_CLASS } from "./chrome-styles"

/**
 * The header's panel triggers, with no menu code: the header renders these on first paint, and the Radix menu that
 * replaces one is downloaded only when the user shows intent (hover or focus) and mounted on click. The menus render
 * the same components as their Radix triggers, so nothing moves when one mounts.
 */
type TriggerProps = ButtonHTMLAttributes<HTMLButtonElement>

export const IconTrigger = forwardRef<HTMLButtonElement, TriggerProps & { label: string; children: ReactNode }>(
  function IconTrigger({ label, children, className, ...props }, ref) {
    return (
      <button
        ref={ref}
        type="button"
        aria-label={label}
        title={label}
        className={cn(HEADER_ICON_BUTTON_CLASS, className)}
        {...props}
      >
        {children}
      </button>
    )
  },
)

/** The icon of a network menu entry: the Avana mark for Sandbox, Base for Base networks, Ethereum otherwise. */
export function networkIconSrc(code: string): string {
  const key = code.toLowerCase()
  if (key === "sandbox") return "/avana-icon-32.png"
  if (key.includes("base")) return "/asset-icons/base.png"
  return "/asset-icons/eth.png"
}

export function NetworkIcon({ code }: { code: string }) {
  return <img src={networkIconSrc(code)} alt="" width={18} height={18} className="size-[18px] shrink-0 rounded-full" />
}

export const NetworkTrigger = forwardRef<HTMLButtonElement, TriggerProps & { code: string; label: string; ariaLabel: string }>(
  function NetworkTrigger({ code, label, ariaLabel, className, ...props }, ref) {
    return (
      <button
        ref={ref}
        type="button"
        aria-label={ariaLabel}
        className={cn(
          "group inline-flex h-full shrink-0 items-center gap-1.5 px-2 text-[14px] font-medium text-foreground outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40 xl:gap-2 xl:px-3",
          className,
        )}
        {...props}
      >
        <NetworkIcon code={code} />
        {/* Below xl the icon names the network; the list shows the full names. */}
        <span className="hidden whitespace-nowrap xl:inline">{label}</span>
        <ChevronDown className="size-3.5 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" aria-hidden />
      </button>
    )
  },
)

export const MoreTrigger = forwardRef<HTMLButtonElement, TriggerProps & { label: string; linkClassName: string }>(
  function MoreTrigger({ label, linkClassName, className, ...props }, ref) {
    return (
      <button
        ref={ref}
        type="button"
        className={cn(linkClassName, "group gap-1 data-[state=open]:text-foreground", className)}
        {...props}
      >
        {label}
        <ChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" aria-hidden />
      </button>
    )
  },
)

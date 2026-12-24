"use client"

/* eslint-disable @next/next/no-img-element */
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import { HEADER_ICON_BUTTON_CLASS } from "./chrome-styles"
import { localIconSrc } from "@/app/lib/local-asset-icons"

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
  if (key.includes("base")) return localIconSrc("/asset-icons/base.png")
  return localIconSrc("/asset-icons/eth.png")
}

export function NetworkIcon({ code }: { code: string }) {
  return <img src={networkIconSrc(code)} alt="" width={18} height={18} className="size-[18px] shrink-0 rounded-full" />
}

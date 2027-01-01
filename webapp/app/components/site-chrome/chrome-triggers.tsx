"use client"

import { brandAsset } from "@/app/lib/brand-assets"
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import { HEADER_ICON_BUTTON_CLASS } from "./chrome-styles"
import { localIconSrc } from "@/app/lib/local-asset-icons"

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
  if (key === "sandbox") return brandAsset("/avana-icon-32.png")
  if (key.includes("base")) return localIconSrc("/asset-icons/base.png")
  return localIconSrc("/asset-icons/eth.png")
}

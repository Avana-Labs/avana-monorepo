"use client"

import { type ComponentProps } from "react"
import { cn } from "@/lib/utils"
import { paper } from "@/lib/surfaces"

export function Composer({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="composer" className={cn("relative w-full max-w-lg", className)} {...props} />
}

export function ComposerBar({
  dragActive = false,
  className,
  ...props
}: ComponentProps<"div"> & { dragActive?: boolean }) {
  return (
    <div
      data-slot="composer-bar"
      data-drag-active={dragActive || undefined}
      className={cn(
        paper,
        "flex w-full flex-col gap-2 rounded-[24px] p-2.5 transition-colors",
        dragActive && "bg-blue-500/[0.04] dark:bg-blue-500/10",
        className,
      )}
      {...props}
    />
  )
}

export function ComposerToolbar({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="composer-toolbar" className={cn("flex items-center justify-between", className)} {...props} />
}

export function ComposerActions({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="composer-actions" className={cn("flex items-center gap-1.5", className)} {...props} />
}

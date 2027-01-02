"use client"

import type * as React from "react"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect

/** A parameter's one short word, for a tile too narrow for its whole name. */
export const SHORT_PARAMETER_LABELS: Record<string, string> = {
  "Liquidation threshold": "LT",
  "Liquidation at": "Liquidation",
  "Liquidation bonus": "Bonus",
  "Target health factor": "Health",
  "Borrow capacity": "Borrow cap",
  "Deposit capacity": "Deposit cap",
  "Pledge capacity": "Pledge",
  "Max leverage": "Leverage",
}

/** A parameter's name on one line: whole where the row has room for it beside its help icon, else its short word. */
export function ParameterLabel({
  text,
  short,
  help,
  className = "text-[14px] font-normal leading-snug text-muted-foreground",
}: {
  text: string
  short: string
  help: React.ReactNode
  className?: string
}) {
  const row = useRef<HTMLDivElement>(null)
  const ruler = useRef<HTMLSpanElement>(null)
  const helpBox = useRef<HTMLSpanElement>(null)
  const [fits, setFits] = useState(true)
  useIsomorphicLayoutEffect(() => {
    const element = row.current
    if (!element || !ruler.current) return
    const measure = () => {
      const room = element.getBoundingClientRect().width - (helpBox.current?.getBoundingClientRect().width ?? 0) - 4
      if (room > 0 && ruler.current) setFits(ruler.current.getBoundingClientRect().width <= room)
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [text])
  return (
    <div ref={row} className={cn("relative flex min-w-0 items-center gap-1", className)}>
      <span className="min-w-0 truncate">{fits ? text : short}</span>
      {help ? (
        <span ref={helpBox} className="inline-flex shrink-0">
          {help}
        </span>
      ) : null}
      <span
        ref={ruler}
        aria-hidden
        data-text={text}
        className="invisible absolute start-0 top-0 whitespace-nowrap before:content-[attr(data-text)]"
      />
    </div>
  )
}

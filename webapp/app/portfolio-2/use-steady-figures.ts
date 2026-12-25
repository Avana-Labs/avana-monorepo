"use client"

import { useEffect, useRef, useState } from "react"
import { safeReadParsed, safeSetItem } from "@/app/lib/safe-local-storage"

const copyKey = (scope: string) => `avana:portfolio-figures:v1:${scope.toLowerCase()}`

export function readFiguresCopy<T extends object>(scope: string): T | null {
  return safeReadParsed<T | null>(
    copyKey(scope),
    (raw) => {
      const figures: unknown = JSON.parse(raw)
      if (typeof figures !== "object" || figures === null || Array.isArray(figures)) throw new Error("bad copy")
      return figures as T
    },
    () => null,
  )
}

/** One number only (the headline read $0, $698, $4,128, then $218,025 as each part arrived). With neither, null: the page shows its loading frame, never a partial sum. */
export function useSteadyFigures<T extends object>(
  scope: string | null,
  figures: T,
  settled: boolean,
  { keepCopy = true }: { keepCopy?: boolean } = {},
): T | null {
  const last = useRef<{ scope: string; figures: T } | null>(null)
  const [copy, setCopy] = useState<{ scope: string; figures: T } | null>(null)

  useEffect(() => {
    if (!scope || !keepCopy) return
    const stored = readFiguresCopy<T>(scope)
    setCopy(stored ? { scope, figures: stored } : null)
  }, [keepCopy, scope])

  useEffect(() => {
    if (!scope || !keepCopy || !settled) return
    safeSetItem(copyKey(scope), JSON.stringify(figures))
  }, [figures, keepCopy, scope, settled])

  if (!scope) return figures
  if (settled) {
    last.current = { scope, figures }
    return figures
  }
  if (last.current?.scope === scope) return last.current.figures
  return copy?.scope === scope ? copy.figures : null
}

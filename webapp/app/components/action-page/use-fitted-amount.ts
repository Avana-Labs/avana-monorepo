"use client"

import { useEffect, useLayoutEffect, useState, type RefObject } from "react"
import { figureForms } from "@/app/lib/ui/stat-value-size"

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect
let ruler: HTMLCanvasElement | null = null

/** A read-only amount field's text (the Swap Buy quote) as its box holds it: whole, else compact ("1.60T"), never cut under the token pill. */
export function useFittedAmount(ref: RefObject<HTMLInputElement | null>, value: string, enabled: boolean): string {
  const [fitted, setFitted] = useState<{ of: string; text: string } | null>(null)
  useIsomorphicLayoutEffect(() => {
    const element = ref.current
    if (!enabled || !element) return
    let live = true
    const measure = () => {
      const width = element.clientWidth
      const context = (ruler ??= document.createElement("canvas")).getContext("2d")
      if (!live || !width || !context) return
      const style = getComputedStyle(element)
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      const spacing = Number.parseFloat(style.letterSpacing) || 0
      const forms = figureForms(value)
      const text =
        forms.find((form) => context.measureText(form).width + spacing * form.length <= width + 0.5) ?? forms[forms.length - 1]!
      setFitted((current) => (current?.of === value && current.text === text ? current : { of: value, text }))
    }
    measure()
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
    observer?.observe(element)
    void document.fonts?.ready.then(measure)
    return () => {
      live = false
      observer?.disconnect()
    }
  }, [enabled, ref, value])
  return enabled && fitted?.of === value ? fitted.text : value
}

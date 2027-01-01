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

/** The smallest an amount a field shrinks to fit is drawn, as the action cards' amounts (`ActionAmountCard`). */
const MIN_FIELD_FONT_PX = 15

/**
 * A typed amount (the Swap Sell field) drawn smaller as it grows, down to 15px, so every digit stays in view: a long
 * amount scrolled its first digit out of the field ("123456789.123456" read "23456789.123456" on a phone). The field's
 * own size is its CSS one; this only sets a smaller one when the text needs it.
 */
export function useShrinkToFit(ref: RefObject<HTMLInputElement | null>, text: string, enabled = true) {
  useIsomorphicLayoutEffect(() => {
    const element = ref.current
    if (!enabled || !element) return
    let live = true
    const measure = () => {
      if (!live) return
      element.style.fontSize = ""
      const width = element.clientWidth - 2
      const context = (ruler ??= document.createElement("canvas")).getContext("2d")
      const shown = text || element.placeholder
      if (width <= 0 || !context || !shown) return
      const style = getComputedStyle(element)
      const base = Number.parseFloat(style.fontSize)
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      const spacing = Number.parseFloat(style.letterSpacing) || 0
      const natural = context.measureText(shown).width + spacing * shown.length
      if (base > 0 && natural > width) element.style.fontSize = `${Math.max(MIN_FIELD_FONT_PX, Math.floor((base * width) / natural))}px`
    }
    measure()
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
    observer?.observe(element)
    void document.fonts?.ready.then(measure)
    return () => {
      live = false
      observer?.disconnect()
    }
  }, [enabled, ref, text])
}

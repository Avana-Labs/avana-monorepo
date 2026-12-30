"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect

/** One line of words that is never cut: `text` where it fits its box, else `short`, which may wrap ("Good afternoon, Bartholome" in a 170px column reads "Hi, Bartholome"). `className="truncate"` holds the short form to one line too. */
export function FitText({ text, short, className }: { text: string; short: string; className?: string }) {
  const box = useRef<HTMLSpanElement>(null)
  const ruler = useRef<HTMLSpanElement>(null)
  const [fits, setFits] = useState(true)
  useIsomorphicLayoutEffect(() => {
    const element = box.current
    if (!element || !ruler.current) return
    // Fractional widths: whole pixels round a text 0.4px too wide for its box down to "fits", and the box then cuts it
    // with an ellipsis ("Blue-chip · GHO de…").
    const measure = () => {
      const boxWidth = element.getBoundingClientRect().width
      if (boxWidth && ruler.current) setFits(ruler.current.getBoundingClientRect().width <= boxWidth)
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    observer.observe(ruler.current)
    return () => observer.disconnect()
  }, [text])
  return (
    <span ref={box} className={cn("relative block overflow-x-clip break-words", className)}>
      {fits ? text : short}
      {/* The full text's own width, drawn by CSS so the words are in the page once. */}
      <span
        ref={ruler}
        aria-hidden
        data-text={text}
        className="invisible absolute left-0 top-0 whitespace-nowrap before:content-[attr(data-text)]"
      />
    </span>
  )
}

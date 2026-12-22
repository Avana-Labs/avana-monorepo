"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect

/**
 * One line of words that is never cut: `text` where it fits its box, else `short`, which may wrap ("Good afternoon,
 * Bartholome" in a 170px column reads "Hi, Bartholome").
 */
export function FitText({ text, short }: { text: string; short: string }) {
  const box = useRef<HTMLSpanElement>(null)
  const ruler = useRef<HTMLSpanElement>(null)
  const [fits, setFits] = useState(true)
  useIsomorphicLayoutEffect(() => {
    const element = box.current
    if (!element || !ruler.current) return
    const measure = () => {
      if (element.clientWidth && ruler.current) setFits(ruler.current.offsetWidth <= element.clientWidth)
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    observer.observe(ruler.current)
    return () => observer.disconnect()
  }, [text])
  return (
    <span ref={box} className="relative block overflow-x-clip break-words">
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

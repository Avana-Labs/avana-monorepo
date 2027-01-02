"use client"

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type CSSProperties,
  type ReactNode,
} from "react"
import { flushSync } from "react-dom"
import { cn } from "@/lib/utils"
import { useMediaQuery } from "@/app/lib/use-media-query"

const DEFAULT_MARQUEE_DURATION_SECONDS = 38
const STEP_MS = 420
const DRAG_THRESHOLD_PX = 6
const carouselPhaseByKey = new Map<string, number>()

function easeOutCubic(t: number) {
  return 1 - (1 - t) ** 3
}

/** Infinite auto-scrolling marquee shared by the highlight rows. */
export type HighlightCarouselHandle = {
  step: (direction: -1 | 1) => void
}

type HighlightCarouselProps = {
  renderSequence: (interactive: boolean) => ReactNode
  className?: string
  gapClassName?: string
  leadPadClassName?: string
  durationSeconds?: number
  onHoverChange?: (hovered: boolean) => void
  syncKey?: string
  wholeCards?: boolean
}

const WHOLE_CARD_MIN_PX = 340
const WHOLE_CARD_REST_MS = { min: 4_000, max: 8_000 }

export const HighlightCarousel = forwardRef<HighlightCarouselHandle, HighlightCarouselProps>(function HighlightCarousel(
  {
    renderSequence,
    className,
    gapClassName = "gap-3",
    leadPadClassName = "pl-4 sm:pl-6",
    durationSeconds = DEFAULT_MARQUEE_DURATION_SECONDS,
    onHoverChange,
    syncKey,
    wholeCards = false,
  },
  ref,
) {
  const [fitWidth, setFitWidth] = useState<number | null>(null)
  const [allFit, setAllFit] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [isVisible, setIsVisible] = useState(true)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const trackRef = useRef<HTMLDivElement | null>(null)
  const sequenceRef = useRef<HTMLDivElement | null>(null)
  const sequenceWidthRef = useRef(0)
  const xRef = useRef(0)
  const steppingRef = useRef(false)
  const stepFromXRef = useRef(0)
  const stepToXRef = useRef(0)
  const stepStartTimeRef = useRef<number | null>(null)
  const dragRef = useRef<{ pointerId: number; startX: number; startTrackX: number; moved: boolean } | null>(null)
  const suppressClickRef = useRef(false)
  const reduceMotion = useMediaQuery("(prefers-reduced-motion: reduce)", false, true)
  const paused = hovered || dragging || reduceMotion || !isVisible || (wholeCards && allFit)

  const moveTrackTo = useCallback(
    (nextX: number) => {
      const track = trackRef.current
      const sequenceWidth = sequenceRef.current?.offsetWidth || sequenceWidthRef.current
      if (!track || sequenceWidth <= 0) return
      sequenceWidthRef.current = sequenceWidth
      let x = nextX
      while (x <= -sequenceWidth) x += sequenceWidth
      while (x > 0) x -= sequenceWidth
      steppingRef.current = false
      stepStartTimeRef.current = null
      xRef.current = x
      if (syncKey) carouselPhaseByKey.set(syncKey, Math.max(0, Math.min(1, -x / sequenceWidth)))
      track.style.transform = `translate3d(${x}px, 0, 0)`
    },
    [syncKey],
  )

  useLayoutEffect(() => {
    const sequence = sequenceRef.current
    const track = trackRef.current
    if (!sequence || !track) return

    let initialized = false
    const updateWidth = () => {
      const nextWidth = sequence.offsetWidth
      sequenceWidthRef.current = nextWidth

      if (!initialized && nextWidth > 0) {
        // Product providers can replace this carousel several times during the first hydration pass.
        const phase = syncKey ? (carouselPhaseByKey.get(syncKey) ?? 0) : 0
        const offset = nextWidth * phase
        const starts = Array.from(sequence.children, (child) => (child as HTMLElement).offsetLeft)
        xRef.current = -(starts.filter((start) => start <= offset + 1).at(-1) ?? 0)
        track.style.transform = `translate3d(${xRef.current}px, 0, 0)`
        initialized = true
      }
    }

    updateWidth()
    const observer = new ResizeObserver(updateWidth)
    observer.observe(sequence)
    return () => observer.disconnect()
  }, [durationSeconds, syncKey])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(([entry]) => setIsVisible(entry.isIntersecting))
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [])

  // Trackpad horizontal swipes (and shift+wheel) scroll the track. Registered natively because React's wheel listener is passive and cannot stop the browser's back/forward swipe.
  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const onWheel = (event: WheelEvent) => {
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientWidth : 1
      const horizontal =
        Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.shiftKey ? event.deltaY : 0
      if (horizontal === 0) return
      event.preventDefault()
      moveTrackTo(xRef.current - horizontal * scale)
    }
    viewport.addEventListener("wheel", onWheel, { passive: false })
    return () => viewport.removeEventListener("wheel", onWheel)
  }, [moveTrackTo])

  useEffect(() => {
    if (paused && !steppingRef.current) return

    let frameId = 0
    let previousTime: number | null = null
    let restedMs = 0
    const animate = (time: number) => {
      const track = trackRef.current
      const sequenceWidth = sequenceWidthRef.current
      if (track && sequenceWidth > 0) {
        if (steppingRef.current) {
          if (stepStartTimeRef.current == null) stepStartTimeRef.current = time
          const t = Math.min(1, (time - stepStartTimeRef.current) / STEP_MS)
          xRef.current = stepFromXRef.current + (stepToXRef.current - stepFromXRef.current) * easeOutCubic(t)
          track.style.transform = `translate3d(${xRef.current}px, 0, 0)`
          if (t >= 1) {
            steppingRef.current = false
            stepStartTimeRef.current = null
            if (xRef.current <= -sequenceWidth) {
              xRef.current += sequenceWidth
              track.style.transform = `translate3d(${xRef.current}px, 0, 0)`
            }
            if (syncKey) carouselPhaseByKey.set(syncKey, Math.max(0, Math.min(1, -xRef.current / sequenceWidth)))
          }
          previousTime = time
        } else if (paused) {
          return
        } else if (previousTime !== null && wholeCards) {
          restedMs += Math.min(time - previousTime, 50)
          const sequence = sequenceRef.current
          const cards = sequence?.children.length ?? 0
          const restMs = Math.max(
            WHOLE_CARD_REST_MS.min,
            Math.min(WHOLE_CARD_REST_MS.max, (durationSeconds * 1000) / Math.max(1, cards)),
          )
          if (sequence && cards > 0 && restedMs >= restMs) {
            restedMs = 0
            const cardStep = sequenceWidth / cards
            stepFromXRef.current = xRef.current
            stepToXRef.current = (Math.round(xRef.current / cardStep) - 1) * cardStep
            steppingRef.current = true
            stepStartTimeRef.current = null
          }
          previousTime = time
        } else if (previousTime !== null) {
          const speed = sequenceWidth / durationSeconds
          // During load/hydration rAF frames get starved, so an unclamped `time - previousTime` can be hundreds of ms → the track lurches a big distance in one frame (the "shake"), and repeated stalls read as "stop, jump, restart".
          const dt = Math.min((time - previousTime) / 1000, 0.05)
          let nextX = xRef.current - speed * dt
          while (nextX <= -sequenceWidth) nextX += sequenceWidth
          xRef.current = nextX
          if (syncKey) carouselPhaseByKey.set(syncKey, Math.max(0, Math.min(1, -nextX / sequenceWidth)))
          track.style.transform = `translate3d(${xRef.current}px, 0, 0)`
          previousTime = time
        } else {
          previousTime = time
        }
      } else {
        previousTime = time
      }
      frameId = requestAnimationFrame(animate)
    }

    frameId = requestAnimationFrame(animate)
    return () => cancelAnimationFrame(frameId)
  }, [durationSeconds, paused, syncKey, wholeCards])

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    const parent = viewport?.parentElement
    const sequence = sequenceRef.current
    if (!wholeCards || !parent || !sequence) return
    const fit = () => {
      const gap = Number.parseFloat(getComputedStyle(sequence).columnGap || "12") || 12
      const style = getComputedStyle(parent)
      const width = parent.clientWidth - (Number.parseFloat(style.paddingLeft) || 0) - (Number.parseFloat(style.paddingRight) || 0)
      // Never more slots than cards: two Sepolia markets fill the row as two wide cards, not two and a gap.
      const count = Math.max(1, Math.min(sequence.children.length, Math.floor((width + gap) / (WHOLE_CARD_MIN_PX + gap))))
      setAllFit(sequence.children.length <= count)
      setFitWidth(Math.floor((width - (count - 1) * gap) / count))
    }
    // The observer's first callback sizes the cards, after the browser's own layout and before the frame paints:
    // sizing them here forced a layout of the whole page while it hydrated.
    if (typeof ResizeObserver === "undefined") {
      fit()
      return
    }
    let sized = false
    const observer = new ResizeObserver(() => {
      if (sized) return fit()
      sized = true
      flushSync(fit)
    })
    observer.observe(parent)
    return () => observer.disconnect()
  }, [wholeCards])

  const snapToCard = useCallback(() => {
    const card = sequenceRef.current?.firstElementChild as HTMLElement | null
    const sequence = sequenceRef.current
    if (!card || !sequence) return
    const gap = Number.parseFloat(getComputedStyle(sequence).columnGap || "12") || 12
    const step = card.offsetWidth + gap
    moveTrackTo(Math.round(xRef.current / step) * step)
  }, [moveTrackTo])

  useLayoutEffect(() => {
    if (wholeCards && fitWidth) snapToCard()
  }, [fitWidth, snapToCard, wholeCards])

  const setHover = (next: boolean) => {
    setHovered(next)
    onHoverChange?.(next)
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startTrackX: xRef.current, moved: false }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const dx = event.clientX - drag.startX
    if (!drag.moved) {
      if (Math.abs(dx) < DRAG_THRESHOLD_PX) return
      drag.moved = true
      event.currentTarget.setPointerCapture?.(event.pointerId)
      setDragging(true)
    }
    moveTrackTo(drag.startTrackX + dx)
  }

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    if (!drag.moved) return
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    suppressClickRef.current = true
    // A cancelled pointer never fires a click; clear the flag so the next real click works.
    window.setTimeout(() => {
      suppressClickRef.current = false
    }, 0)
    setDragging(false)
    if (wholeCards) snapToCard()
  }

  const onClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return
    suppressClickRef.current = false
    event.preventDefault()
    event.stopPropagation()
  }

  const step = useCallback(
    (direction: -1 | 1) => {
        const sequence = sequenceRef.current
        const track = trackRef.current
        const card = sequence?.firstElementChild as HTMLElement | null
        if (!sequence || !track || !card) return

        const gap =
          Number.parseFloat(getComputedStyle(sequence).columnGap || getComputedStyle(sequence).gap || "12") || 12
        const cardStep = card.getBoundingClientRect().width + gap
        const sequenceWidth = sequence.offsetWidth || sequenceWidthRef.current
        // Every step lands on a card edge, so no sliver of a cut card shows at the left. The edge the row is at (or passing, if a step is still running) is kept inside the first copy, where the track never shows a gap.
        let fromX = xRef.current
        let base = Math.round(fromX / cardStep) * cardStep
        if (sequenceWidth > 0) {
          // Never moved right of 0: mid-step near the wrap the row may rest one card past the first copy, which the second copy still covers, and the end of the step moves it back.
          while (base <= -sequenceWidth && fromX + sequenceWidth <= 0) {
            base += sequenceWidth
            fromX += sequenceWidth
          }
          while (base > 0) {
            base -= sequenceWidth
            fromX -= sequenceWidth
          }
        }
        let nextX = base - direction * cardStep
        if (nextX > 0 && sequenceWidth > 0) {
          fromX -= sequenceWidth
          nextX -= sequenceWidth
        }

        if (reduceMotion) {
          moveTrackTo(nextX)
          return
        }

        stepFromXRef.current = fromX
        stepToXRef.current = nextX
        stepStartTimeRef.current = null
        steppingRef.current = true
    },
    [moveTrackTo, reduceMotion],
  )
  useImperativeHandle(ref, () => ({ step }), [step])

  return (
    <div
      ref={viewportRef}
      className={cn(
        "relative w-full touch-pan-y overflow-hidden",
        "[mask-image:linear-gradient(to_right,transparent_0,black_1rem,black_calc(100%-1rem),transparent_100%)]",
        dragging && "cursor-grabbing select-none",
        className,
      )}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onClickCapture={onClickCapture}
      onDragStart={(event) => event.preventDefault()}
      style={wholeCards && fitWidth ? ({ "--whole-card-w": `${fitWidth}px` } as CSSProperties) : undefined}
    >
      {/* Left padding offsets the mask's left fade zone so the leading card is
          fully visible at rest; it sits outside the measured sequence so the
          marquee loop width (sequenceRef) is unaffected. */}
      <div
        ref={trackRef}
        className={cn("flex w-max items-start [direction:ltr]", wholeCards ? "pl-0" : leadPadClassName)}
        style={{ transform: "translate3d(0px, 0px, 0px)", willChange: "transform" }}
      >
        <div ref={sequenceRef} className={cn("flex shrink-0 items-start pr-3", gapClassName)}>
          {renderSequence(true)}
        </div>
        <div aria-hidden="true" className={cn("flex shrink-0 items-start pr-3", gapClassName)}>
          {renderSequence(false)}
        </div>
      </div>
    </div>
  )
})

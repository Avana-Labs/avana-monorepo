"use client"

/**
 * The distortion wave (Josue, 22 Dec, the first thing he asked for): a click sends a ripple through the page in Avana
 * cyan. The surface bends (an SVG turbulence + displacement filter whose strength swells then settles) while a cyan
 * ring runs out from the click. Where it runs (Josue, 22 Dec): onboarding takes the whole page everywhere; an action
 * (action pages, detail sidebars, the home card, Ask AI) takes the whole page on a phone but only its own card on
 * desktop, where a full-page wave is too much (`actionWaveSurface`). People who turn motion off get a plain fade.
 *
 * Purely visual and self-cleaning: one shared hidden <svg> filter, one overlay per run, nothing left behind.
 */

const FILTER_ID = "avana-distortion-wave"
const DURATION_MS = 1100
/** Peak bend in px: strong enough to read as a wave, never enough to lose the page. */
const PEAK_SCALE = 46

type Origin = { x: number; y: number }

function reducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

function ensureFilter(): { turbulence: SVGElement; displacement: SVGElement } | null {
  if (typeof document === "undefined") return null
  let svg: Element | null = document.getElementById(`${FILTER_ID}-svg`)
  if (!svg) {
    const created = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    created.id = `${FILTER_ID}-svg`
    created.setAttribute("aria-hidden", "true")
    created.setAttribute("width", "0")
    created.setAttribute("height", "0")
    created.setAttribute("style", "position:absolute;width:0;height:0;pointer-events:none")
    created.innerHTML =
      `<filter id="${FILTER_ID}" x="-5%" y="-5%" width="110%" height="110%" color-interpolation-filters="sRGB">` +
      `<feTurbulence type="fractalNoise" baseFrequency="0.006 0.018" numOctaves="2" seed="7" result="noise"/>` +
      `<feDisplacementMap in="SourceGraphic" in2="noise" scale="0" xChannelSelector="R" yChannelSelector="G"/>` +
      `</filter>`
    document.body.appendChild(created)
    svg = created
  }
  const turbulence = svg.querySelector("feTurbulence") as SVGElement | null
  const displacement = svg.querySelector("feDisplacementMap") as SVGElement | null
  return turbulence && displacement ? { turbulence, displacement } : null
}

function originOf(source?: Element | Origin | null): Origin {
  if (source && "x" in source && "y" in source && typeof (source as Origin).x === "number") return source as Origin
  if (source && "getBoundingClientRect" in source) {
    const rect = (source as Element).getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  }
  return { x: window.innerWidth / 2, y: window.innerHeight / 2 }
}

/** Desktop: an action's wave stays in its card. */
const DESKTOP_QUERY = "(min-width: 1024px)"

/**
 * Where an action's wave runs: on desktop the card the pressed control sits in (`data-wave-surface`), on a phone the
 * whole page.
 */
export function actionWaveSurface(control: Element | null): HTMLElement | null {
  if (!control || typeof window.matchMedia !== "function" || !window.matchMedia(DESKTOP_QUERY).matches) return null
  return control.closest<HTMLElement>("[data-wave-surface]")
}

type Frame = { left: number; top: number; width: number; height: number; radius: string }

/**
 * The ring's colour. On a light page a faint cyan line vanishes into the white and rippling white shows nothing (Josue,
 * 22 Dec: no wave in light mode), so light mode gets a stronger ring with a soft cyan wash inside it.
 */
function ringGradient(): string {
  const dark = document.documentElement.classList.contains("dark")
  return dark
    ? "radial-gradient(circle, transparent 52%, hsl(var(--brand) / 0.22) 60%, hsl(var(--brand) / 0.5) 64%, hsl(var(--brand) / 0.18) 68%, transparent 74%)"
    : "radial-gradient(circle, hsl(var(--brand) / 0.05) 30%, hsl(var(--brand) / 0.12) 52%, hsl(var(--brand) / 0.45) 60%, hsl(var(--brand) / 0.85) 64%, hsl(var(--brand) / 0.35) 68%, transparent 74%)"
}

function ring(origin: Origin, duration: number, frame: Frame | null): HTMLElement {
  const box = frame ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight, radius: "0" }
  const x = origin.x - box.left
  const y = origin.y - box.top
  const reach = Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y))
  const size = reach * 2
  const holder = document.createElement("div")
  holder.setAttribute("aria-hidden", "true")
  holder.style.cssText =
    `position:fixed;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px;` +
    `border-radius:${box.radius};overflow:hidden;pointer-events:none;z-index:2147483000;`
  const el = document.createElement("div")
  el.style.cssText =
    `position:absolute;left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px;` +
    "border-radius:9999px;pointer-events:none;" +
    `background:${ringGradient()};` +
    "transform:scale(0.02);opacity:1;will-change:transform,opacity;"
  holder.appendChild(el)
  document.body.appendChild(holder)
  el.animate(
    [
      { transform: "scale(0.02)", opacity: 1 },
      { transform: "scale(0.7)", opacity: 0.9, offset: 0.55 },
      { transform: "scale(1)", opacity: 0 },
    ],
    { duration, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
  )
  return holder
}

let running: Promise<void> | null = null

/**
 * Plays the wave from `source` (the clicked element, or a point) over `target`: a card, its ring cut to the card, or
 * by default the page's main area with the ring over the whole window.
 * Resolves when it has settled; a second call while one runs joins it.
 */
export function playDistortionWave(source?: Element | Origin | null, target?: HTMLElement | null): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") return Promise.resolve()
  if (running) return running
  const surface = target ?? (document.querySelector("main") as HTMLElement | null) ?? document.body

  if (reducedMotion() || typeof surface.animate !== "function") {
    if (typeof surface.animate === "function") {
      surface.animate([{ opacity: 1 }, { opacity: 0.6 }, { opacity: 1 }], { duration: 240, easing: "ease-out" })
    }
    return new Promise((resolve) => window.setTimeout(resolve, 240))
  }

  const filter = ensureFilter()
  const origin = originOf(source)
  let frame: Frame | null = null
  if (target) {
    const rect = target.getBoundingClientRect()
    frame = { left: rect.left, top: rect.top, width: rect.width, height: rect.height, radius: getComputedStyle(target).borderRadius || "0" }
  }
  const overlay = ring(origin, DURATION_MS, frame)
  const previousFilter = surface.style.filter
  if (filter) surface.style.filter = `url(#${FILTER_ID})`

  const run: Promise<void> = new Promise<void>((resolve) => {
    let done = false
    const start = performance.now()
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / DURATION_MS)
      // Swells fast, settles slow: sin over the first half, eased out after.
      const strength = t < 0.35 ? Math.sin((t / 0.35) * (Math.PI / 2)) : Math.pow(1 - (t - 0.35) / 0.65, 2)
      if (filter) {
        filter.displacement.setAttribute("scale", (PEAK_SCALE * strength).toFixed(2))
        // The ripple drifts as it travels, so it reads as a wave, not a static warp.
        filter.turbulence.setAttribute("baseFrequency", `${(0.006 + 0.004 * t).toFixed(4)} ${(0.018 - 0.008 * t).toFixed(4)}`)
      }
      if (t < 1) {
        if (!done) requestAnimationFrame(tick)
        return
      }
      finish()
    }
    // Once per run: a later wave's filter and overlay are never touched by this one's cleanup.
    const finish = () => {
      if (done) return
      done = true
      surface.style.filter = previousFilter
      overlay.remove()
      if (running === run) running = null
      resolve()
    }
    requestAnimationFrame(tick)
    // A hidden tab never paints: clean up on time anyway.
    window.setTimeout(finish, DURATION_MS + 400)
  })
  running = run
  return run
}

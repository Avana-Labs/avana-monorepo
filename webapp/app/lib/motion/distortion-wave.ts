"use client"

/**
 * The distortion wave (Josue, 22 Dec, the first thing he asked for): a click sends a ripple through the page in Avana
 * cyan. The surface bends (an SVG turbulence + displacement filter whose strength swells then settles) while a cyan
 * ring runs out from the click and the send button's light pool rises up the surface with it. Where it runs (Josue,
 * 22 Dec): onboarding and Ask AI take the whole page everywhere; an action (action pages, detail sidebars, the home
 * card) takes the whole page on a phone but only its own card on desktop, where a full-page wave is too much
 * (`actionWaveSurface`). A confirmed transaction runs a thin cyan light once round the same surface's edge
 * (`playSuccessGlow`). People who turn motion off get a plain short fade.
 *
 * An effect layer only: it never changes a card, a label or a button. The rest light is a pseudo-element
 * (globals.css `.wave-rest`); the press and success lights are pre-blurred gradients that animate only transform and
 * opacity. Self-cleaning: one shared hidden <svg> filter, one pointer-events:none overlay per run, nothing left behind.
 */

const FILTER_ID = "avana-distortion-wave"
const DURATION_MS = 1200
/** Peak bend in px: strong enough to read as a wave, never enough to lose the page. */
const PEAK_SCALE = 56
const REDUCED_MS = 280
const SUCCESS_MS = 1400
/** A confirmed transaction that lands while the press wave still runs (Sandbox) lets the wave settle this long at most. */
const SUCCESS_WAIT_MS = 700
const OVERLAY_Z = "2147483000"

/** The send button's still light at rest (globals.css): fades out while its wave runs (`data-wave-lift`). */
export const WAVE_REST_CLASS = "wave-rest"
const LIFT_ATTR = "data-wave-lift"

type Origin = { x: number; y: number }
type Frame = { left: number; top: number; width: number; height: number; radius: string }

function reducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

function isDark(): boolean {
  return document.documentElement.classList.contains("dark")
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
    // One octave of low-frequency noise: a smooth, liquid bend rather than a grainy one.
    created.innerHTML =
      `<filter id="${FILTER_ID}" x="-5%" y="-5%" width="110%" height="110%" color-interpolation-filters="sRGB">` +
      `<feTurbulence type="fractalNoise" baseFrequency="0.005 0.014" numOctaves="1" seed="7" result="noise"/>` +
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

function isDesktop(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(DESKTOP_QUERY).matches
}

/**
 * Where an action's wave runs: on desktop the card the pressed control sits in (`data-wave-surface`), on a phone the
 * whole page.
 */
export function actionWaveSurface(control: Element | null): HTMLElement | null {
  if (!control || !isDesktop()) return null
  return control.closest<HTMLElement>("[data-wave-surface]")
}

/** The box an overlay covers: the card, or the whole window. */
function frameOf(target?: HTMLElement | null): Frame {
  if (!target) return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight, radius: "0" }
  const rect = target.getBoundingClientRect()
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, radius: getComputedStyle(target).borderRadius || "0" }
}

/** A fixed, clipped, pointer-events:none box over the frame; every light of one run lives in it. */
function overlayHolder(box: Frame): HTMLElement {
  const holder = document.createElement("div")
  holder.setAttribute("aria-hidden", "true")
  holder.setAttribute("data-wave-overlay", "")
  holder.style.cssText =
    `position:fixed;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px;` +
    `border-radius:${box.radius};overflow:hidden;pointer-events:none;z-index:${OVERLAY_Z};contain:strict;`
  document.body.appendChild(holder)
  return holder
}

/**
 * The ring's colour. On a light page a faint cyan line vanishes into the white and rippling white shows nothing (Josue,
 * 22 Dec: no wave in light mode), so light mode gets a stronger ring with a soft cyan wash inside it.
 */
function ringGradient(): string {
  return isDark()
    ? "radial-gradient(circle, transparent 52%, hsl(var(--brand) / 0.22) 60%, hsl(var(--brand) / 0.5) 64%, hsl(var(--brand) / 0.18) 68%, transparent 74%)"
    : "radial-gradient(circle, hsl(var(--brand) / 0.05) 30%, hsl(var(--brand) / 0.12) 52%, hsl(var(--brand) / 0.45) 60%, hsl(var(--brand) / 0.85) 64%, hsl(var(--brand) / 0.35) 68%, transparent 74%)"
}

/** The light pool, pre-blurred in its gradient (no live blur): lower alpha on white, brighter on dark. */
function poolGradient(): string {
  return isDark()
    ? "radial-gradient(ellipse closest-side, hsl(var(--brand) / 0.34), hsl(var(--brand) / 0.14) 45%, hsl(var(--brand) / 0.04) 75%, transparent)"
    : "radial-gradient(ellipse closest-side, hsl(var(--brand) / 0.22), hsl(var(--brand) / 0.09) 45%, hsl(var(--brand) / 0.025) 75%, transparent)"
}

function poolElement(holder: HTMLElement, x: number, y: number, box: Frame): { el: HTMLElement; width: number; height: number } {
  const width = Math.min(box.width * 0.9, 640)
  const height = Math.max(width * 0.55, 120)
  const el = document.createElement("div")
  el.style.cssText =
    `position:absolute;left:${x - width / 2}px;top:${y - height / 2}px;width:${width}px;height:${height}px;` +
    `pointer-events:none;background:${poolGradient()};opacity:0;will-change:transform,opacity;`
  holder.appendChild(el)
  return { el, width, height }
}

function ring(holder: HTMLElement, x: number, y: number, box: Frame, duration: number): void {
  const reach = Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y))
  const size = reach * 2
  const el = document.createElement("div")
  el.style.cssText =
    `position:absolute;left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px;` +
    "border-radius:9999px;pointer-events:none;" +
    `background:${ringGradient()};` +
    "transform:scale(0.02);opacity:1;will-change:transform,opacity;"
  holder.appendChild(el)
  el.animate(
    [
      { transform: "scale(0.02)", opacity: 1 },
      { transform: "scale(0.7)", opacity: 0.9, offset: 0.55 },
      { transform: "scale(1)", opacity: 0 },
    ],
    { duration, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
  )
}

/** The button's light pool lifts off and rises up the surface with the wave, then fades. */
function risingPool(holder: HTMLElement, x: number, y: number, box: Frame, duration: number): void {
  const { el, height } = poolElement(holder, x, y, box)
  // To the top of the surface, a little past it so the light leaves rather than stops.
  const rise = -(y + height * 0.25)
  el.animate(
    [
      { transform: "translate3d(0, 0, 0) scale(0.7, 0.6)", opacity: 0 },
      { transform: "translate3d(0, 0, 0) scale(1, 1)", opacity: 1, offset: 0.14 },
      { transform: `translate3d(0, ${(rise * 0.55).toFixed(1)}px, 0) scale(1.15, 1.3)`, opacity: 0.75, offset: 0.55 },
      { transform: `translate3d(0, ${rise.toFixed(1)}px, 0) scale(1.3, 1.6)`, opacity: 0 },
    ],
    { duration, easing: "cubic-bezier(0.33, 0, 0.2, 1)", fill: "forwards" },
  )
}

/** Swells fast, settles slow, smooth through the peak: an eased rise to 30%, a cosine fall after. */
export function waveStrength(t: number): number {
  if (t <= 0) return 0
  if (t >= 1) return 0
  if (t < 0.3) return 1 - Math.pow(1 - t / 0.3, 3)
  return 0.5 * (1 + Math.cos((Math.PI * (t - 0.3)) / 0.7))
}

let running: Promise<void> | null = null

/** Runs `finish` once, on the first of its last animation ending or a timer (a hidden tab never paints). */
function settleOnce(ms: number, finish: () => void): () => void {
  let done = false
  const once = () => {
    if (done) return
    done = true
    finish()
  }
  window.setTimeout(once, ms)
  return once
}

/**
 * Plays the wave from `source` (the clicked element, or a point) over `target`: a card, its lights cut to the card, or
 * by default the page's main area with the lights over the whole window.
 * Resolves when it has settled; a second call while one runs joins it.
 */
export function playDistortionWave(source?: Element | Origin | null, target?: HTMLElement | null): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") return Promise.resolve()
  if (running) return running
  const surface = target ?? (document.querySelector("main") as HTMLElement | null) ?? document.body
  const lifted = source instanceof Element ? source : null
  const origin = originOf(source)
  const box = frameOf(target)
  const x = origin.x - box.left
  const y = origin.y - box.top

  // Motion off: the pool brightens and fades where it is. No bend, no rise, no dimming of the page.
  if (reducedMotion() || typeof surface.animate !== "function") {
    const run = new Promise<void>((resolve) => {
      let holder: HTMLElement | null = null
      if (typeof surface.animate === "function") {
        holder = overlayHolder(box)
        poolElement(holder, x, y, box).el.animate([{ opacity: 0 }, { opacity: 0.8, offset: 0.4 }, { opacity: 0 }], {
          duration: REDUCED_MS,
          easing: "ease-out",
          fill: "forwards",
        })
      }
      settleOnce(REDUCED_MS, () => {
        holder?.remove()
        if (running === run) running = null
        resolve()
      })
    })
    running = run
    return run
  }

  const filter = ensureFilter()
  const holder = overlayHolder(box)
  risingPool(holder, x, y, box, DURATION_MS)
  ring(holder, x, y, box, DURATION_MS)
  lifted?.setAttribute(LIFT_ATTR, "")
  const previousFilter = surface.style.filter
  if (filter) surface.style.filter = `url(#${FILTER_ID})`

  const run: Promise<void> = new Promise<void>((resolve) => {
    let done = false
    // Wall-clock time, not the frame clock: a phone pauses the page while the wallet asks to confirm, and the frame
    // clock pauses with it, so the wave came back half-played (a frozen ring over "Processing…", Josue 23 Dec). By
    // the clock the wave is long over then, so the first frame back clears it.
    const start = Date.now()
    const tick = () => {
      if (done) return
      const t = Math.min(1, (Date.now() - start) / DURATION_MS)
      if (filter) {
        filter.displacement.setAttribute("scale", (PEAK_SCALE * waveStrength(t)).toFixed(2))
        // The ripple drifts as it travels, so it reads as a wave, not a static warp.
        filter.turbulence.setAttribute("baseFrequency", `${(0.005 + 0.003 * t).toFixed(4)} ${(0.014 - 0.006 * t).toFixed(4)}`)
      }
      if (t < 1) {
        requestAnimationFrame(tick)
        return
      }
      finish()
    }
    // Once per run: a later wave's filter and overlay are never touched by this one's cleanup.
    // The page leaving the screen (the wallet app opening) ends the wave at once: it is never seen there.
    const onHidden = () => {
      if (document.visibilityState === "hidden") finish()
    }
    const finish = settleOnce(DURATION_MS + 400, () => {
      done = true
      document.removeEventListener("visibilitychange", onHidden)
      window.removeEventListener("pagehide", finish)
      surface.style.filter = previousFilter
      filter?.displacement.setAttribute("scale", "0")
      holder.remove()
      lifted?.removeAttribute(LIFT_ATTR)
      if (running === run) running = null
      resolve()
    })
    document.addEventListener("visibilitychange", onHidden)
    window.addEventListener("pagehide", finish)
    requestAnimationFrame(tick)
  })
  running = run
  return run
}

/** The edge line's light: a bright head with a fading tail, in a conic gradient that turns (transform only). */
function edgeGradient(): string {
  const head = isDark() ? 0.95 : 0.9
  return (
    "conic-gradient(from 0deg, transparent 0deg, transparent 220deg, " +
    `hsl(var(--brand) / ${(head * 0.25).toFixed(2)}) 290deg, hsl(var(--brand) / ${head}) 352deg, transparent 360deg)`
  )
}

function edgeHalo(): string {
  return isDark()
    ? "inset 0 0 24px 2px hsl(var(--brand) / 0.32), inset 0 0 0 1px hsl(var(--brand) / 0.35)"
    : "inset 0 0 20px 1px hsl(var(--brand) / 0.2), inset 0 0 0 1px hsl(var(--brand) / 0.3)"
}

let successRunning: Promise<void> | null = null

/**
 * A confirmed transaction: a thin cyan light runs once round the surface's edge (the card's rounded edge, or the
 * screen's edge with no card) over a faint halo, then leaves. It never waits on anything the receipt needs: the
 * receipt is already on screen; a press wave still running (Sandbox lands at once) gets a moment to settle first.
 * Motion off: the halo fades in and out, no travel. A second call while one runs joins it.
 */
export function playSuccessGlow(surface?: HTMLElement | null): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") return Promise.resolve()
  if (successRunning) return successRunning
  const wave = running
  const run: Promise<void> = new Promise<void>((resolve) => {
    const start = () => {
      if (surface && !surface.isConnected) return end(null)
      if (typeof document.body.animate !== "function") return end(null)
      const box = frameOf(surface)
      const holder = overlayHolder(box)
      const reduced = reducedMotion()
      const duration = reduced ? REDUCED_MS * 1.5 : SUCCESS_MS

      const halo = document.createElement("div")
      halo.style.cssText = `position:absolute;inset:0;border-radius:inherit;pointer-events:none;box-shadow:${edgeHalo()};opacity:0;will-change:opacity;`
      holder.appendChild(halo)
      const last = halo.animate([{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }], {
        duration,
        easing: "ease-in-out",
        fill: "forwards",
      })

      if (!reduced) {
        // A 2px band round the edge (the beam-border mask); the turning light inside it shows only there.
        const band = document.createElement("div")
        const thickness = surface ? 1.5 : 2
        band.style.cssText =
          `position:absolute;inset:0;border-radius:inherit;padding:${thickness}px;pointer-events:none;` +
          "-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);" +
          "-webkit-mask-composite:xor;mask-composite:exclude;"
        const side = Math.hypot(box.width, box.height)
        const spin = document.createElement("div")
        spin.style.cssText =
          `position:absolute;left:${(box.width - side) / 2}px;top:${(box.height - side) / 2}px;width:${side}px;height:${side}px;` +
          `pointer-events:none;background:${edgeGradient()};transform:rotate(180deg);will-change:transform,opacity;`
        band.appendChild(spin)
        holder.appendChild(band)
        // From the bottom (where the button was), once round, gone as it closes the loop.
        spin.animate(
          [
            { transform: "rotate(180deg)", opacity: 0 },
            { transform: "rotate(230deg)", opacity: 1, offset: 0.12 },
            { transform: "rotate(480deg)", opacity: 1, offset: 0.8 },
            { transform: "rotate(540deg)", opacity: 0 },
          ],
          { duration, easing: "cubic-bezier(0.45, 0.05, 0.3, 1)", fill: "forwards" },
        )
      }
      const finish = settleOnce(duration + 300, () => end(holder))
      last.onfinish = finish
    }
    const end = (holder: HTMLElement | null) => {
      holder?.remove()
      if (successRunning === run) successRunning = null
      resolve()
    }
    const settled = wave
      ? Promise.race([wave, new Promise<void>((done) => window.setTimeout(done, SUCCESS_WAIT_MS))])
      : Promise.resolve()
    void settled.then(start)
  })
  successRunning = run
  return run
}

/**
 * A callback ref for the receipt every action ends on: when it shows, the success light runs round the action's
 * surface, the whole screen on a phone, its own card on desktop (an action never takes the whole desktop page).
 */
export function successGlowRef(node: HTMLElement | null): void {
  if (!node) return
  const desktop = isDesktop()
  const surface = desktop ? node.closest<HTMLElement>("[data-wave-surface]") : null
  if (desktop && !surface) return
  void playSuccessGlow(surface)
}

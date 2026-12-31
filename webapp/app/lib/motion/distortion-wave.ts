"use client"

/** The distortion wave: a click sends a ripple through the page in Avana purple. A confirmed transaction runs a thin purple light once round the screen's edge (`playSuccessGlow`). */

const FILTER_ID = "avana-distortion-wave"
const DURATION_MS = 1200
/** Peak bend in px: a gentle wave that never loses the page. */
const PEAK_SCALE = 16
/** The light ring and glow at a quarter strength, matching the gentler bend. */
const LIGHT_SHARE = 0.25
const REDUCED_MS = 280
const SUCCESS_MS = 1400
/** A confirmed transaction that lands while the press wave still runs (Sandbox) lets the wave settle this long at most. */
const SUCCESS_WAIT_MS = 700
const OVERLAY_Z = "2147483000"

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

export function actionWaveSurface(_control: Element | null): HTMLElement | null {
  return null
}

function frameOf(target?: HTMLElement | null): Frame {
  if (!target) return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight, radius: "0" }
  const rect = target.getBoundingClientRect()
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, radius: getComputedStyle(target).borderRadius || "0" }
}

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

function ringGradient(): string {
  return isDark()
    ? "radial-gradient(circle, transparent 52%, hsl(var(--brand) / 0.26) 60%, hsl(var(--brand) / 0.58) 64%, hsl(var(--brand) / 0.22) 68%, transparent 74%)"
    : // A light wash inside the ring, so it never floods the white page.
      "radial-gradient(circle, hsl(var(--brand) / 0.06) 30%, hsl(var(--brand) / 0.14) 52%, hsl(var(--brand) / 0.5) 60%, hsl(var(--brand) / 0.92) 64%, hsl(var(--brand) / 0.4) 68%, transparent 74%)"
}

/** The light pool, pre-blurred in its gradient (no live blur): a touch stronger on white, never a flood. */
function poolGradient(): string {
  return isDark()
    ? "radial-gradient(ellipse closest-side, hsl(var(--brand) / 0.38), hsl(var(--brand) / 0.16) 45%, hsl(var(--brand) / 0.05) 75%, transparent)"
    : "radial-gradient(ellipse closest-side, hsl(var(--brand) / 0.26), hsl(var(--brand) / 0.11) 45%, hsl(var(--brand) / 0.03) 75%, transparent)"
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
    `transform:scale(0.02);opacity:${LIGHT_SHARE};will-change:transform,opacity;`
  holder.appendChild(el)
  el.animate(
    [
      { transform: "scale(0.02)", opacity: LIGHT_SHARE },
      { transform: "scale(0.7)", opacity: 0.9 * LIGHT_SHARE, offset: 0.55 },
      { transform: "scale(1)", opacity: 0 },
    ],
    { duration, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
  )
}

function risingPool(holder: HTMLElement, x: number, y: number, box: Frame, duration: number): void {
  const { el, height } = poolElement(holder, x, y, box)
  const rise = -(y + height * 0.25)
  el.animate(
    [
      { transform: "translate3d(0, 0, 0) scale(0.7, 0.6)", opacity: 0 },
      { transform: "translate3d(0, 0, 0) scale(1, 1)", opacity: LIGHT_SHARE, offset: 0.14 },
      { transform: `translate3d(0, ${(rise * 0.55).toFixed(1)}px, 0) scale(1.15, 1.3)`, opacity: 0.75 * LIGHT_SHARE, offset: 0.55 },
      { transform: `translate3d(0, ${rise.toFixed(1)}px, 0) scale(1.3, 1.6)`, opacity: 0 },
    ],
    { duration, easing: "cubic-bezier(0.33, 0, 0.2, 1)", fill: "forwards" },
  )
}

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

export function playDistortionWave(source?: Element | Origin | null, target?: HTMLElement | null): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") return Promise.resolve()
  if (running) return running
  const surface = target ?? (document.querySelector("main") as HTMLElement | null) ?? document.body
  const origin = originOf(source)
  const box = frameOf(target)
  const x = origin.x - box.left
  const y = origin.y - box.top

  if (reducedMotion() || typeof surface.animate !== "function") {
    const run = new Promise<void>((resolve) => {
      let holder: HTMLElement | null = null
      if (typeof surface.animate === "function") {
        holder = overlayHolder(box)
        poolElement(holder, x, y, box).el.animate([{ opacity: 0 }, { opacity: 0.8 * LIGHT_SHARE, offset: 0.4 }, { opacity: 0 }], {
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
  const previousFilter = surface.style.filter
  if (filter) surface.style.filter = `url(#${FILTER_ID})`

  const run: Promise<void> = new Promise<void>((resolve) => {
    let done = false
    const start = Date.now()
    const tick = () => {
      if (done) return
      const t = Math.min(1, (Date.now() - start) / DURATION_MS)
      if (filter) {
        filter.displacement.setAttribute("scale", (PEAK_SCALE * waveStrength(t)).toFixed(2))
        filter.turbulence.setAttribute("baseFrequency", `${(0.005 + 0.003 * t).toFixed(4)} ${(0.014 - 0.006 * t).toFixed(4)}`)
      }
      if (t < 1) {
        requestAnimationFrame(tick)
        return
      }
      finish()
    }
    // Once per run: a later wave's filter and overlay are never touched by this one's cleanup.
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

function edgeGradient(): string {
  const head = 1
  return (
    "conic-gradient(from 0deg, transparent 0deg, transparent 220deg, " +
    `hsl(var(--brand) / ${(head * 0.25).toFixed(2)}) 290deg, hsl(var(--brand) / ${head}) 352deg, transparent 360deg)`
  )
}

function edgeHalo(): string {
  return isDark()
    ? "inset 0 0 28px 3px hsl(var(--brand) / 0.36), inset 0 0 0 1px hsl(var(--brand) / 0.4)"
    : "inset 0 0 24px 2px hsl(var(--brand) / 0.26), inset 0 0 0 1px hsl(var(--brand) / 0.4)"
}

let successRunning: Promise<void> | null = null

/** A confirmed transaction: a thin purple light runs once round the surface's edge (the card's rounded edge, or the screen's edge with no card) over a faint halo, then leaves. */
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
        // A touch thicker than 2px on white, where a 2px purple line was lost, never a heavy frame.
        const thickness = surface ? 1.5 : 2.5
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

/** A callback ref for the receipt every action ends on: when it shows, the success light runs round the whole screen, on a phone and on desktop alike. */
export function successGlowRef(node: HTMLElement | null): void {
  if (!node) return
  void playSuccessGlow(null)
}

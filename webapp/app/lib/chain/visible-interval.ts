/** Without a pointer, key or scroll for this long, nobody is using the page. */
export const IN_USE_MS = 60_000
const INPUTS = ["pointerdown", "pointermove", "keydown", "scroll"] as const

export function everyWhileInUse(tick: () => void, ms: number): { stop: () => void; ticked: () => void } {
  let last = Date.now()
  let lastInput = Date.now()
  const due = () => {
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return
    const now = Date.now()
    if (now - last < ms || now - lastInput >= IN_USE_MS) return
    last = now
    tick()
  }
  const onInput = () => {
    lastInput = Date.now()
    due()
  }
  const options = { passive: true, capture: true } as const
  const timer = setInterval(due, 5_000)
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onInput)
    for (const name of INPUTS) window.addEventListener(name, onInput, options)
  }
  return {
    ticked: () => void (last = Date.now()),
    stop: () => {
      clearInterval(timer)
      if (typeof document === "undefined") return
      document.removeEventListener("visibilitychange", onInput)
      for (const name of INPUTS) window.removeEventListener(name, onInput, options)
    },
  }
}

export function everyWhileVisible(tick: () => void, ms: number): () => void {
  const visible = () => typeof document === "undefined" || document.visibilityState === "visible"
  const timer = setInterval(() => {
    if (visible()) tick()
  }, ms)
  const onVisibility = () => {
    if (visible()) tick()
  }
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility)
  return () => {
    clearInterval(timer)
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility)
  }
}

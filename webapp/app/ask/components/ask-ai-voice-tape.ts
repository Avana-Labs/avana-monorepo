/** None of it belongs to a component, so the mic goes on while the tab is in the background or the person is on another page of the app. */

const SAMPLE_MS = 70
/** Under this loudness (0..1) nobody is talking. */
export const SILENCE = 0.06
/** A part is cut at the first pause after this long, so a word is not cut in two… */
const PART_MS = 40_000
/** …and here at the latest, under the server's size limit (askAIVoice.ts MAX_VOICE_BASE64: about a minute). */
const PART_MAX_MS = 55_000

export function listenLevel(mic: MediaStream, onLevel: (level: number) => void): (() => void) | null {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctx) return null
  const ctx = new Ctx()
  // Safari (iOS) opens a context created outside the tap's gesture suspended, so the bars stayed flat.
  if (ctx.state === "suspended") void ctx.resume().catch(() => undefined)
  const analyser = ctx.createAnalyser()
  // The longest window there is (0.7 s): a background tab's timer runs once a second, and a word must not fall between.
  analyser.fftSize = 32_768
  ctx.createMediaStreamSource(mic).connect(analyser)
  const data = new Uint8Array(analyser.fftSize)
  const loudness = (from: number, to: number) => {
    let sum = 0
    for (let i = from; i < to; i++) sum += ((data[i]! - 128) / 128) ** 2
    return Math.min(1, Math.sqrt(sum / (to - from)) * 4)
  }
  const SLICE = 512
  let smooth = 0
  let last = Date.now()
  const timer = setInterval(() => {
    analyser.getByteTimeDomainData(data)
    const now = Date.now()
    // In the background the whole window is read, in slices: the loudest one counts.
    const from = now - last > 200 ? 0 : data.length - SLICE
    last = now
    let raw = 0
    for (let at = from; at < data.length; at += SLICE) raw = Math.max(raw, loudness(at, at + SLICE))
    smooth += (raw - smooth) * (raw > smooth ? 0.8 : 0.5)
    onLevel(smooth)
  }, SAMPLE_MS)
  return () => {
    clearInterval(timer)
    if (ctx.state !== "closed") void ctx.close()
  }
}

export type Tape = {
  level: (level: number) => void
  heard: () => void
  /** Ends the part being recorded now (a phrase just ended), so its words are written while the next is recorded. Null when it is shorter than `minMs`. */
  cut: (minMs?: number) => number | null
  stop: () => Promise<{ text: string; failed: boolean }>
  /** Ends the recording and forgets it. */
  drop: () => void
}

/** Without the browser's words, a part also ends at the first short pause after this long, so text comes in as people speak. */
const SOFT_PART_MS = 6000
const SOFT_PAUSE_MS = 700
/** While a short answer is awaited (`eager`), a part ends at the first short pause after this long. */
const EAGER_PART_MS = 1000

export function recordTape(
  mic: MediaStream,
  {
    transcribe,
    measured,
    softCuts = () => false,
    eager,
    onCut,
    onPart,
  }: {
    transcribe: (part: Blob) => Promise<string | null>
    measured: boolean
    /** Parts also end at short pauses (no live words from the browser to wait for); asked each time, as the browser can stop mid-way. */
    softCuts?: () => boolean
    /** With soft cuts: true while a yes or no is awaited, so a short answer is written at once. */
    eager?: () => boolean
    /** A part just ended (before it is written): its number. */
    onCut?: (part: number) => void
    /** A part's words, in order: null when the server could not write it, "" when it heard nothing. */
    onPart: (part: number, text: string | null) => void
  },
): Tape {
  let text = ""
  let failed = false
  let closing = false
  let dropped = false
  let spoke = false
  let sampled = false
  let began = Date.now()
  let quietSince: number | null = null
  let index = -1
  let parts: Promise<void> = Promise.resolve()
  let recorder!: MediaRecorder
  let timer: ReturnType<typeof setTimeout> | undefined
  let ended: () => void = () => {}
  const over = new Promise<void>((resolve) => (ended = resolve))
  const begin = () => {
    const part = new MediaRecorder(mic)
    const number = ++index
    const chunks: Blob[] = []
    spoke = !measured
    sampled = false
    quietSince = null
    began = Date.now()
    part.ondataavailable = (event) => chunks.push(event.data)
    part.onstop = () => {
      const last = closing
      const said = spoke || !sampled
      if (!last && !dropped) {
        try {
          begin()
        } catch {
          failed = true
          closing = true
        }
      }
      if (!dropped && said) {
        const words = transcribe(new Blob(chunks, { type: part.mimeType || "audio/webm" }))
        parts = parts.then(async () => {
          const heard = await words
          if (heard === null) failed = true
          text = [text, heard ?? ""].filter(Boolean).join(" ")
          if (!dropped) onPart(number, heard)
        })
      } else if (!dropped) {
        parts = parts.then(() => onPart(number, ""))
      }
      if (last || dropped) ended()
    }
    part.start()
    recorder = part
    timer = setTimeout(() => cutNow(), PART_MAX_MS)
  }
  const cutNow = (minMs = 0): number | null => {
    if (recorder.state !== "recording" || Date.now() - began < minMs) return null
    clearTimeout(timer)
    const number = index
    onCut?.(number)
    recorder.stop()
    return number
  }
  begin()
  return {
    level: (level) => {
      sampled = true
      if (level >= SILENCE / 2) spoke = true
      if (level >= SILENCE) quietSince = null
      else quietSince ??= Date.now()
      const long = Date.now() - began
      if (level < SILENCE && long >= PART_MS) cutNow()
      else if (softCuts() && spoke && quietSince !== null && Date.now() - quietSince >= SOFT_PAUSE_MS && long >= (eager?.() ? EAGER_PART_MS : SOFT_PART_MS)) cutNow()
    },
    heard: () => {
      spoke = true
    },
    cut: (minMs) => cutNow(minMs),
    stop: async () => {
      closing = true
      if (recorder.state === "recording") {
        cutNow()
        await over
      }
      await parts
      return { text, failed }
    },
    drop: () => {
      dropped = true
      cutNow()
    },
  }
}

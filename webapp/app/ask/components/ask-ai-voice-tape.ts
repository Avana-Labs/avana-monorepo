/**
 * The recording side of Ask AI's dictation: how loud the mic is, and the recording itself in parts the server's speech
 * model takes. None of it belongs to a component, so the mic goes on while the tab is in the background or the person
 * is on another page of the app (Josue, 24 Dec 2026: "can the mic survive while you're switching tab?").
 */

const SAMPLE_MS = 70
/** Under this loudness (0..1) nobody is talking. */
export const SILENCE = 0.06
/** A part is cut at the first pause after this long, so a word is not cut in two… */
const PART_MS = 40_000
/** …and here at the latest, under the server's size limit (askAIVoice.ts MAX_VOICE_BASE64: about a minute). */
const PART_MAX_MS = 55_000

/** Reads the mic's loudness (0..1) until the returned stop is called; null when the browser has no Web Audio. */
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
    // Lightly smoothed: each bar keeps its own height, so a word reads as a word and a pause as dots.
    smooth += (raw - smooth) * (raw > smooth ? 0.8 : 0.5)
    onLevel(smooth)
  }, SAMPLE_MS)
  return () => {
    clearInterval(timer)
    // Called again when the words are in (the mic closed at once, before them): a closed context cannot close twice.
    if (ctx.state !== "closed") void ctx.close()
  }
}

export type Tape = {
  /** Tells the tape how loud the mic is now: it cuts a part in a pause and skips a part nobody spoke in. */
  level: (level: number) => void
  /** Words were heard, however quiet the mic is. */
  heard: () => void
  /** Ends the recording and resolves with everything said; `failed` when a part could not be written. */
  stop: () => Promise<{ text: string; failed: boolean }>
  /** Ends the recording and forgets it. */
  drop: () => void
}

/** Records `mic` in parts, each written by `transcribe` as it ends; `onText` gets the words so far after each part. */
export function recordTape(
  mic: MediaStream,
  {
    transcribe,
    measured,
    onText,
  }: { transcribe: (part: Blob) => Promise<string | null>; measured: boolean; onText: (text: string) => void },
): Tape {
  let text = ""
  let failed = false
  let closing = false
  let dropped = false
  let spoke = false
  let sampled = false
  let began = Date.now()
  let parts: Promise<void> = Promise.resolve()
  let recorder!: MediaRecorder
  let timer: ReturnType<typeof setTimeout> | undefined
  let ended: () => void = () => {}
  const over = new Promise<void>((resolve) => (ended = resolve))
  const begin = () => {
    const part = new MediaRecorder(mic)
    const chunks: Blob[] = []
    spoke = !measured
    sampled = false
    began = Date.now()
    part.ondataavailable = (event) => chunks.push(event.data)
    part.onstop = () => {
      const last = closing
      // Ended before the first reading: nobody knows, so it is sent.
      const said = spoke || !sampled
      if (!last && !dropped) {
        try {
          begin()
        } catch {
          failed = true
          closing = true
        }
      }
      // A part with nothing in it is not sent: a speech model writes words of its own for silence.
      if (!dropped && said) {
        const words = transcribe(new Blob(chunks, { type: part.mimeType || "audio/webm" }))
        parts = parts.then(async () => {
          const heard = await words
          if (heard === null) failed = true
          text = [text, heard ?? ""].filter(Boolean).join(" ")
          if (!last && !dropped && text) onText(text)
        })
      }
      if (last || dropped) ended()
    }
    part.start()
    recorder = part
    timer = setTimeout(cut, PART_MAX_MS)
  }
  const cut = () => {
    clearTimeout(timer)
    if (recorder.state === "recording") recorder.stop()
  }
  begin()
  return {
    level: (level) => {
      sampled = true
      if (level >= SILENCE / 2) spoke = true
      if (level < SILENCE && Date.now() - began >= PART_MS) cut()
    },
    heard: () => {
      spoke = true
    },
    stop: async () => {
      closing = true
      if (recorder.state === "recording") {
        cut()
        await over
      }
      await parts
      return { text, failed }
    },
    drop: () => {
      dropped = true
      cut()
    },
  }
}

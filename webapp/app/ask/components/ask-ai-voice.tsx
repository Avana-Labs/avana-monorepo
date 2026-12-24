"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { LoaderCircle, Mic, MicOff, Square } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { yesNoAnyLanguage as readYesNo } from "@/convex/lib/askAI/yesNo"
import { askAIBackendClient } from "../ask-ai-convex-boundary"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useAppSettings } from "@/app/lib/settings/app-settings"
import { cn } from "@/lib/utils"

/** Fired when the user says "yes", "confirm" or "do it" while an action card is showing. */
export const ASK_AI_VOICE_CONFIRM_EVENT = "avana:ask-ai-voice-confirm"
/** Set on `window` while the latest answer shows an action card, so a spoken yes confirms it instead of asking. */
export const ASK_AI_PENDING_PROPOSAL = "__avanaAskAIPendingProposal"

/** The speech engine's locale for the app language (`html lang`): "fr" → "fr-FR". */
const SPEECH_LOCALES: Record<string, string> = {
  en: "en-US", zh: "zh-CN", es: "es-ES", ar: "ar-SA", de: "de-DE", hi: "hi-IN", tr: "tr-TR",
  nl: "nl-NL", fr: "fr-FR", id: "id-ID", ja: "ja-JP", ko: "ko-KR", pt: "pt-BR", ru: "ru-RU",
}
export function speechLocale(htmlLang: string | undefined | null) {
  const base = (htmlLang || "en").toLowerCase().split("-")[0]
  return SPEECH_LOCALES[base] ?? "en-US"
}

/**
 * "confirm", "cancel" or null for a spoken or typed reply, in the app language, English or the chat's own (lib/askAI/yesNo.ts, shared
 * with the backend). Null is a new message for the model.
 */
export function yesNoAnswer(text: string, htmlLang?: string | null): "confirm" | "cancel" | null {
  return readYesNo(text, htmlLang ?? (typeof document !== "undefined" ? document.documentElement.lang : "en"))
}
/** Fired when the user says or types "no" or "cancel" while an action card is pending: the card is dropped. */
export const ASK_AI_VOICE_CANCEL_EVENT = "avana:ask-ai-voice-cancel"
/** Fired when the newest answer's action card starts waiting for a yes or no (a voice turn then listens for it). */
export const ASK_AI_PROPOSAL_PENDING_EVENT = "avana:ask-ai-proposal-pending"
/** The browser ends its speech session on its own in a pause; it is reopened this many times in a row without a word. */
const MAX_EMPTY_SESSIONS = 3
/** A spoken yes or no acts this long after it settles: "yes… but wait" settled at "yes", and the card ran. */
export const ANSWER_SETTLE_MS = 700
/** The longest a stop or a send waits for the server's transcript before keeping the browser's words. */
export const POLISH_TIMEOUT_MS = 6000
/** The samples the waveform keeps, enough to fill the widest box: it moves right to left, newest on the right. */
export const WAVE_SAMPLES = 128
const SAMPLE_MS = 70
/** One part of a long recording, under the server's size limit (askAIVoice.ts MAX_VOICE_BASE64). */
const PART_MS = 50_000
const SILENCE = 0.06

export function isVoiceConfirm(text: string): boolean {
  return yesNoAnswer(text) === "confirm"
}

/**
 * A spoken or typed reply to the pending action card: "yes" runs it (the card submits and opens the one wallet
 * prompt; Sandbox runs straight through), "no" or "cancel" drops it. Returns what it did, or null when no card is
 * pending or the text is a new question.
 */
export function hasPendingProposal(): boolean {
  return typeof window !== "undefined" && Boolean((window as unknown as Record<string, unknown>)[ASK_AI_PENDING_PROPOSAL])
}

export function answerPendingProposal(text: string): "confirm" | "cancel" | null {
  if (!hasPendingProposal()) return null
  const answer = yesNoAnswer(text)
  if (answer) window.dispatchEvent(new Event(answer === "confirm" ? ASK_AI_VOICE_CONFIRM_EVENT : ASK_AI_VOICE_CANCEL_EVENT))
  return answer
}

type RecognitionResult = { isFinal?: boolean } & ArrayLike<{ transcript: string }>
type Recognition = {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null
  onend: (() => void) | null
  onerror: ((event?: { error?: string }) => void) | null
  start: () => void
  stop: () => void
  abort?: () => void
}

export type VoiceError = "blocked" | "silent" | "failed"

/** Set once the browser's speech service has failed; later taps use the recorder fallback. */
let speechServiceDown = false

function speechRecognition(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ""
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** A ticker as the browser hears it: whole ("usdc") or letter by letter ("u s d c", "U.S.D.C."). */
const spelled = (word: string) => `\\b(?:${word}|${[...word].join("(?:\\. ?| )")}\\.?)(?!\\w)`

/** Avana's words as a general speech service writes them, and how they are written (Josue, 21 Dec: "ave" for Aave). */
const SPOKEN_WORDS: Array<[RegExp, string]> = [
  [/\b(?:aave|a(?:\. ?| )a(?:\. ?| )v(?:\. ?| )e\.?|ave|ah ?vay|ah ?veh)(?!\w)/gi, "Aave"],
  [/\b(?:avana|havana|avanna|a vana)(?!\w)/gi, "Avana"],
  [/\buni ?swap(?!\w)/gi, "Uniswap"],
  [/\bumbrella(?!\w)/gi, "Umbrella"],
  [/\bsepolia(?!\w)/gi, "Sepolia"],
  [/\b(?:lp|l(?:\. ?| )p\.?)(s?)(?!\w)/gi, "LP$1"],
  ...["USDC", "USDT", "USDe", "USDS", "DAI", "GHO", "WETH", "ETH", "WBTC", "APY", "APR", "LTV"].map(
    (ticker): [RegExp, string] => [new RegExp(spelled(ticker.toLowerCase()), "gi"), ticker],
  ),
]

/** The words the browser heard, with Avana's own names and tickers written the way the app writes them. */
export function avanaWords(heard: string): string {
  return SPOKEN_WORDS.reduce((text, [said, written]) => text.replace(said, written), heard)
}

/**
 * What was heard before, then the newest words. After a pause some browsers hand back the earlier words with the new
 * ones, so a repeat of the whole, or of its last two words or more, is written once.
 */
export function mergeSpoken(earlier: string, next: string): string {
  const before = earlier.split(/\s+/).filter(Boolean)
  const after = next.split(/\s+/).filter(Boolean)
  const key = (word: string) => word.toLowerCase().replace(/[.,!?;:]+$/, "")
  for (let size = Math.min(before.length, after.length); size > 0; size--) {
    // One repeated word may be meant ("very very"); one word grown into a phrase ("borrow", "borrow 5") is a repeat.
    if (size === 1 && (before.length > 1 || after.length === 1)) break
    const tail = before.slice(-size)
    if (tail.every((word, index) => key(word) === key(after[index]!))) return [...before.slice(0, -size), ...after].join(" ")
  }
  return [...before, ...after].join(" ")
}

/** All transcript text so far, finals and the live interim tail, in order. */
export function transcriptOf(results: ArrayLike<RecognitionResult>): string {
  return avanaWords(Array.from(results).reduce((text, r) => mergeSpoken(text, r[0]?.transcript ?? ""), ""))
}

/** Speech to text on the server, which is given Avana's words (Aave, GHO, Umbrella). Null on any failure. */
async function serverTranscript(blob: Blob): Promise<string | null> {
  // Ask AI's own backend connection: in Sandbox the page client is the tab's simulated engine, which has no
  // transcription, so the recording fallback always failed there.
  const client = askAIBackendClient()
  if (!client) return null
  try {
    const result = await client.action(api.askAIVoice.transcribe, { audioBase64: await toBase64(blob), mimeType: blob.type })
    // A server refusal (signed out, too long, not set up) is a failure, not silence.
    return result && "text" in result ? result.text.trim() : null
  } catch {
    return null
  }
}

export function joinText(base: string, spoken: string): string {
  if (!spoken) return base
  return base.trim() ? `${base.trimEnd()} ${spoken}` : spoken
}

/** Maps a speech-recognition error code to the label shown on the mic button. */
export function voiceErrorOf(code: string | undefined): VoiceError | null {
  if (code === "not-allowed" || code === "service-not-allowed" || code === "audio-capture") return "blocked"
  if (code === "no-speech") return "silent"
  if (code === "aborted") return null
  return "failed"
}

/** A rolling history of mic loudness (0..1) from a Web Audio AnalyserNode, newest last. */
function useWave(stream: MediaStream | null): number[] {
  const [wave, setWave] = useState<number[]>([])
  useEffect(() => {
    setWave([])
    if (!stream) return
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    // Safari (iOS) opens a context created outside the tap's gesture suspended, so the bars stayed flat.
    if (ctx.state === "suspended") void ctx.resume().catch(() => undefined)
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 512
    ctx.createMediaStreamSource(stream).connect(analyser)
    const data = new Uint8Array(analyser.fftSize)
    let smooth = 0
    const timer = setInterval(() => {
      analyser.getByteTimeDomainData(data)
      let sum = 0
      for (const v of data) sum += ((v - 128) / 128) ** 2
      const raw = Math.min(1, Math.sqrt(sum / data.length) * 4)
      // Lightly smoothed: each bar keeps its own height, so a word reads as a word and a pause as dots.
      smooth += (raw - smooth) * (raw > smooth ? 0.8 : 0.5)
      const level = smooth
      setWave((prev) => [...prev.slice(-(WAVE_SAMPLES - 1)), level])
    }, SAMPLE_MS)
    return () => {
      clearInterval(timer)
      void ctx.close()
    }
  }, [stream])
  return wave
}

export type VoiceInput = {
  supported: boolean
  recording: boolean
  /** Stopped, and the last words are still being written. */
  finishing: boolean
  error: VoiceError | null
  wave: number[]
  /** `quiet`: opened by the app to hear a yes or no, so silence is not an error. */
  start: (options?: { quiet?: boolean }) => Promise<void>
  /** Stops and keeps the words; resolves with the input's text once the last words are in. */
  stop: () => Promise<string>
  /** Stops and puts the input back the way it was before recording. */
  cancel: () => void
  /** Stops listening and leaves the input alone: the user started typing, and typing wins over dictation. */
  takeOver: () => void
}

/**
 * Voice dictation into Ask AI's input. Words are written into the input as they are spoken (browser speech
 * recognition); where the browser has none, the recording is transcribed on the server when it stops. A spoken
 * "yes" while an action card shows confirms that card instead.
 */
export function useVoiceInput({
  value,
  onChange,
}: {
  value: string
  onChange: (text: string) => void
}): VoiceInput {
  const [recording, setRecording] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [error, setError] = useState<VoiceError | null>(null)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [capable, setCapable] = useState(false)
  const { askAiVoice } = useAppSettings()
  const supported = capable && askAiVoice
  const valueRef = useRef(value)
  valueRef.current = value
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const session = useRef<{ stop: () => Promise<string>; cancel: () => void; takeOver: () => void } | null>(null)
  // The browser is asking for the mic: a second tap must not open another one.
  const opening = useRef(false)
  const mounted = useRef(true)
  const wave = useWave(stream)

  useEffect(() => {
    mounted.current = true
    setCapable(Boolean(navigator.mediaDevices?.getUserMedia) && (Boolean(speechRecognition()) || typeof MediaRecorder !== "undefined"))
    return () => {
      mounted.current = false
      session.current?.cancel()
    }
  }, [])

  // Esc while recording stops the mic and keeps the words; it does not leave Ask AI (ask-page-client.tsx).
  useEffect(() => {
    if (!recording) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      event.preventDefault()
      void session.current?.stop()
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [recording])

  const start = useCallback(async (options?: { quiet?: boolean }) => {
    if (session.current || opening.current) return
    opening.current = true
    const quiet = Boolean(options?.quiet)
    setError(null)
    let mic: MediaStream
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (error) {
      // No microphone at all is not one the browser blocked.
      const missing = (error as { name?: string } | null)?.name === "NotFoundError"
      if (mounted.current) setError(missing ? "failed" : "blocked")
      return
    } finally {
      opening.current = false
    }
    // Allowed after the page was left: the mic closes at once.
    if (!mounted.current) {
      mic.getTracks().forEach((track) => track.stop())
      return
    }
    const base = valueRef.current
    const write = (text: string) => {
      valueRef.current = text
      onChangeRef.current(text)
    }
    /** Final text in, or a spoken yes confirms the pending action card. Returns the input's text. */
    const finish = (spoken: string): string => {
      if (answerPendingProposal(spoken)) {
        write(base)
        return ""
      }
      const text = joinText(base, spoken)
      write(text)
      return text
    }
    let done: (text: string) => void = () => {}
    const ended = new Promise<string>((resolve) => (done = resolve))
    let cancelled = false
    const release = () => {
      mic.getTracks().forEach((track) => track.stop())
      setStream(null)
      setRecording(false)
      setFinishing(false)
      session.current = null
    }
    setStream(mic)
    setRecording(true)
    // Unplugged while recording: it stops as if Stop was pressed, and the words so far stay.
    mic.getTracks().forEach((track) => track.addEventListener?.("ended", () => void session.current?.stop()))

    const Speech = speechServiceDown ? null : speechRecognition()
    if (Speech) {
      const recognition = new Speech()
      recognition.lang = speechLocale(document.documentElement.lang)
      recognition.interimResults = true
      recognition.continuous = true
      // The browser's words are a live preview only: it mishears names and drops words. The recording is what gets
      // written, by the server's speech model, when the user stops (Josue, 21 Dec).
      const chunks: Blob[] = []
      let recorder: MediaRecorder | null = null
      if (!quiet && typeof MediaRecorder !== "undefined" && askAIBackendClient()) {
        try {
          recorder = new MediaRecorder(mic)
          recorder.ondataavailable = (event) => chunks.push(event.data)
          recorder.start()
        } catch {
          recorder = null
        }
      }
      /** The server's version of what was said, or null to keep the browser's. */
      const polish = async (): Promise<string | null> => {
        const tape = recorder
        if (!tape || tape.state !== "recording") return null
        const recorded = new Promise<void>((resolve) => (tape.onstop = () => resolve()))
        tape.stop()
        await recorded
        // The mic closes the moment the user stops, not when the server answers.
        mic.getTracks().forEach((track) => track.stop())
        setStream(null)
        return Promise.race([
          serverTranscript(new Blob(chunks, { type: tape.mimeType || "audio/webm" })),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), POLISH_TIMEOUT_MS)),
        ])
      }
      let earlier = ""
      let spoken = ""
      let failed: VoiceError | null = null
      let stopping = false
      let emptySessions = 0
      let answerTimer: ReturnType<typeof setTimeout> | undefined
      // The browser's speech service failed while recording: the recording alone goes on until the user stops.
      let recordingOnly = false
      recognition.onresult = (event) => {
        if (cancelled || stopping) return
        spoken = mergeSpoken(earlier, transcriptOf(event.results))
        emptySessions = 0
        const settled = Boolean(event.results[event.results.length - 1]?.isFinal)
        // A spoken yes or no to the pending card acts on its own (no Stop, no Send) once nothing more is said.
        clearTimeout(answerTimer)
        if (settled && hasPendingProposal() && yesNoAnswer(spoken)) {
          answerTimer = setTimeout(() => {
            if (cancelled || stopping) return
            stopping = true
            recognition.stop()
          }, ANSWER_SETTLE_MS)
          return
        }
        // Never sent by itself: a pause cut people off mid-sentence (Josue, 21 Dec). Send is always the user's.
        write(joinText(base, spoken))
      }
      recognition.onerror = (event) => {
        failed = voiceErrorOf(event?.error)
        // The browser has the API but no working speech service (Brave, some Chromium builds, offline): the next
        // tap records and transcribes on the server instead of failing the same way every time.
        if (event?.error === "network" || event?.error === "service-not-allowed") speechServiceDown = true
      }
      recognition.onend = () => {
        // The browser closed its session in a pause, not the user: keep the words and keep listening.
        if (!cancelled && !stopping && !quiet && spoken && (!failed || failed === "silent") && emptySessions < MAX_EMPTY_SESSIONS) {
          emptySessions += 1
          earlier = spoken
          failed = null
          try {
            recognition.start()
            return
          } catch {
            // Falls through: the words so far stay in the input.
          }
        }
        if (!cancelled && !stopping && failed === "failed" && recorder?.state === "recording") {
          recordingOnly = true
          return
        }
        clearTimeout(answerTimer)
        if (cancelled) {
          release()
          return done(base)
        }
        const settle = (text: string) => {
          release()
          if (cancelled) return done(valueRef.current)
          if (text) return done(finish(text))
          if (!quiet || (failed && failed !== "silent")) setError(failed ?? "silent")
          done(valueRef.current)
        }
        const answersCard = hasPendingProposal() && yesNoAnswer(spoken)
        if (answersCard || recorder?.state !== "recording") return settle(spoken)
        const shown = valueRef.current
        void polish().then((text) => {
          // Edited while the server was listening: the user's own text stays.
          if (!cancelled && valueRef.current !== shown) {
            release()
            return done(valueRef.current)
          }
          settle(text || spoken)
        })
      }
      const halt = () => (recordingOnly ? recognition.onend?.() : (recognition.abort ?? recognition.stop).call(recognition))
      session.current = {
        stop: () => {
          if (!stopping) {
            stopping = true
            setFinishing(true)
            if (recordingOnly) recognition.onend?.()
            else recognition.stop()
          }
          return ended
        },
        cancel: () => {
          cancelled = true
          write(base)
          halt()
        },
        takeOver: () => {
          cancelled = true
          halt()
        },
      }
      try {
        recognition.start()
      } catch {
        release()
        setError("failed")
      }
      return
    }

    // The server takes about a minute of sound at a time: a longer recording goes in parts, each written as it comes.
    let stopping = false
    let partFailed = false
    let spoken = ""
    let parts: Promise<void> = Promise.resolve()
    let recorder: MediaRecorder
    let timer: ReturnType<typeof setTimeout> | undefined
    const recordPart = () => {
      const part = new MediaRecorder(mic)
      const chunks: Blob[] = []
      part.ondataavailable = (event) => chunks.push(event.data)
      part.onstop = () => {
        const last = cancelled || stopping
        if (cancelled) {
          release()
          return done(base)
        }
        // The mic closes at once; the row stays, with a spinner, until the last words are written.
        if (last) {
          mic.getTracks().forEach((track) => track.stop())
          setStream(null)
        } else recordPart()
        const text = serverTranscript(new Blob(chunks, { type: part.mimeType || "audio/webm" }))
        parts = parts.then(async () => {
          const heard = await text
          if (cancelled) return
          if (heard === null) partFailed = true
          spoken = joinText(spoken, heard ?? "")
          if (!last) {
            if (spoken) write(joinText(base, spoken))
            return
          }
          release()
          if (partFailed || !spoken) setError(partFailed ? "failed" : "silent")
          done(spoken ? finish(spoken) : valueRef.current)
        })
      }
      recorder = part
      part.start()
      timer = setTimeout(() => part.state === "recording" && part.stop(), PART_MS)
    }
    const halt = () => {
      const wasStopping = stopping
      stopping = true
      clearTimeout(timer)
      if (recorder.state === "recording") recorder.stop()
      // Cancelled while the last words were still on their way.
      else if (cancelled && wasStopping) {
        release()
        done(valueRef.current)
      }
    }
    session.current = {
      stop: () => {
        setFinishing(true)
        halt()
        return ended
      },
      cancel: () => {
        cancelled = true
        write(base)
        halt()
      },
      takeOver: () => {
        cancelled = true
        halt()
      },
    }
    try {
      recordPart()
    } catch {
      release()
      setError("failed")
    }
  }, [])

  const stop = useCallback(() => session.current?.stop() ?? Promise.resolve(valueRef.current), [])
  const cancel = useCallback(() => session.current?.cancel(), [])
  const takeOver = useCallback(() => session.current?.takeOver(), [])
  return { supported, recording, finishing, error, wave, start, stop, cancel, takeOver }
}

/**
 * A bar's height in px for a loudness of 0..1: a 2 px dot in silence, rising to the row's full 20 px. A square-root
 * curve, so normal speech fills most of the row. Thin bars on a steady row of dots, like a dictation
 * (Josue, 21 Dec: the thick bars flickered and came and went).
 */
export function waveBarHeight(level: number) {
  if (level < SILENCE) return 2
  return Math.max(4, Math.min(20, Math.round(4 + Math.sqrt(Math.max(0, level)) * 16)))
}

const ROUND = "inline-flex size-9 shrink-0 items-center justify-center rounded-full transition"
const ICON = "size-[18px]"

/** The idle mic button, on the right where Send goes while the input is empty; an error shows as its 2-word label. */
export function AskAIVoiceButton({ voice, disabled }: { voice: VoiceInput; disabled?: boolean }) {
  const { t } = useTranslation()
  if (!voice.supported) return null
  const { error } = voice
  const errorLabel = error === "blocked" ? t("Mic blocked") : error === "silent" ? t("No speech") : error === "failed" ? t("Voice failed") : null
  return (
    <>
    <span role="status" className="sr-only">{errorLabel}</span>
    <button
      type="button"
      aria-label={errorLabel ?? t("Voice input")}
      data-testid="ask-ai-mic"
      data-voice-error={error ?? undefined}
      disabled={disabled}
      onClick={() => void voice.start()}
      className={cn(
        ROUND,
        "gap-1.5 disabled:opacity-40",
        errorLabel ? "w-auto px-3 text-xs font-medium text-destructive hover:bg-muted" : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {error ? <MicOff className={ICON} /> : <Mic className={ICON} />}
      {errorLabel ? <span>{errorLabel}</span> : null}
    </button>
    </>
  )
}

/**
 * While recording: a light wave from the + to the stop square, as wide as the row (Josue, 24 Dec, as Claude's), under
 * the words, which stay in the input, so there is no cancel.
 */
export function AskAIVoiceBar({ voice }: { voice: VoiceInput }) {
  const { t } = useTranslation()
  // The row is always full: dots where there is no sound yet. It never starts empty or shrinks when the mic restarts.
  const stopRef = useRef<HTMLButtonElement>(null)
  // The mic button that had the focus is gone: the keyboard goes on from Stop.
  useEffect(() => {
    if (document.activeElement === document.body) stopRef.current?.focus({ preventScroll: true })
  }, [])
  const bars = [...Array<number>(Math.max(0, WAVE_SAMPLES - voice.wave.length)).fill(0), ...voice.wave.slice(-WAVE_SAMPLES)]
  return (
    <>
      <div
        aria-hidden
        data-testid="ask-ai-voice-wave"
        className="flex h-8 min-w-0 flex-1 items-center justify-end gap-1 overflow-hidden px-1 text-muted-foreground"
      >
        {bars.map((level, i) => (
          <span
            key={i}
            className="w-[2px] shrink-0 rounded-full bg-current"
            style={{ height: `${waveBarHeight(level)}px`, opacity: level < SILENCE ? 0.5 : 1 }}
          />
        ))}
      </div>
      <button
        ref={stopRef}
        type="button"
        aria-busy={voice.finishing || undefined}
        aria-label={t("Stop listening")}
        title={t("Stop listening")}
        aria-pressed
        data-testid="ask-ai-voice-stop"
        onClick={() => void voice.stop()}
        className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground transition hover:bg-muted-foreground/20"
      >
        {voice.finishing ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <Square className="size-3 fill-current" />}
      </button>
    </>
  )
}

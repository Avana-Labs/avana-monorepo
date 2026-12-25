"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { LoaderCircle, Mic, MicOff, Square } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { yesNoAnyLanguage as readYesNo } from "@/convex/lib/askAI/yesNo"
import { askAIBackendClient, askAIDetachedAction } from "../ask-ai-convex-boundary"
import { liveVoice, setLiveVoice, type LiveVoice } from "../voice-live"
import { listenLevel, recordTape, SILENCE, type Tape } from "./ask-ai-voice-tape"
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
/** Nobody has talked for this long: the mic stops by itself and keeps the words. */
export const IDLE_STOP_MS = 180_000
/** The browser ends its speech session on its own in every pause, and it is reopened; one that ends this soon did not work. */
const SHORT_SESSION_MS = 2500
/** This many short sessions in a row: the browser's speech service is not coming back, and the recording goes on alone. */
const MAX_SHORT_SESSIONS = 5
/** A spoken yes or no acts this long after it settles: "yes… but wait" settled at "yes", and the card ran. */
export const ANSWER_SETTLE_MS = 700
/** The longest a stop or a send waits for the server's transcript before keeping the browser's words. */
export const POLISH_TIMEOUT_MS = 6000
/** The samples the waveform keeps, enough to fill the widest box: it moves right to left, newest on the right. */
export const WAVE_SAMPLES = 128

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

/** Avana's words as a general speech service writes them, and how they are written ("ave" for Aave). */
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
  // Ask AI's own backend: in Sandbox the page client is the tab's simulated engine, which has no transcription. And a
  // call of its own: a part said on another page must still be written, with Ask AI's connection signed out there.
  try {
    const result = await askAIDetachedAction(api.askAIVoice.transcribe, { audioBase64: await toBase64(blob), mimeType: blob.type })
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

export type VoiceInput = {
  supported: boolean
  recording: boolean
  /** Stopped, and the last words are still being written. */
  finishing: boolean
  error: VoiceError | null
  wave: number[]
  /** `quiet`: opened by the app to hear a yes or no, so silence is not an error. */
  start: (options?: { quiet?: boolean }) => Promise<void>
  /**
   * Stops and keeps the words; resolves with the input's text once the last words are in. `now`: the person pressed
   * Stop or Send, so the words already on screen are kept at once, without waiting for the server's transcript.
   */
  stop: (options?: { now?: boolean }) => Promise<string>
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
  const [wave, setWave] = useState<number[]>([])
  const [capable, setCapable] = useState(false)
  const { askAiVoice } = useAppSettings()
  const supported = capable && askAiVoice
  const valueRef = useRef(value)
  valueRef.current = value
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const session = useRef<{ stop: (now?: boolean) => Promise<string>; takeOver: () => void } | null>(null)
  // The browser is asking for the mic: a second tap must not open another one.
  const opening = useRef(false)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    setCapable(Boolean(navigator.mediaDevices?.getUserMedia) && (Boolean(speechRecognition()) || typeof MediaRecorder !== "undefined"))
    // Dictation left going by a page that is gone for good: its words come here, and its mic closes.
    const left = liveVoice()
    if (left && !session.current) {
      const words = left.end()
      if (words) onChangeRef.current(joinText(valueRef.current, words))
    }
    // Leaving the page does not stop the mic: the person looks something up and comes back to the words.
    return () => {
      mounted.current = false
    }
  }, [])

  // Esc while recording stops the mic and keeps the words; it does not leave Ask AI (ask-page-client.tsx).
  useEffect(() => {
    if (!recording) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      event.preventDefault()
      void session.current?.stop(true)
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
    /** A yes or no acts only in front of the person: said in another tab or on another page, it is just words. */
    const inView = () => mounted.current && document.visibilityState !== "hidden"
    const answersCard = (text: string) => inView() && hasPendingProposal() && Boolean(yesNoAnswer(text))
    let done: (text: string) => void = () => {}
    const ended = new Promise<string>((resolve) => (done = resolve))
    /** `kept`: the words stay (Stop, Send, silence). `dropped`: the box is left as it is (typing took over). */
    let over: "kept" | "dropped" | null = null
    let settled = false
    let spoken = ""
    let failed: VoiceError | null = null
    let lastHeard = Date.now()
    let answerTimer: ReturnType<typeof setTimeout> | undefined
    let reopenTimer: ReturnType<typeof setTimeout> | undefined
    let tape: Tape | null = null
    let recognition: Recognition | null = null

    const Speech = speechServiceDown ? null : speechRecognition()
    const stopLevel = listenLevel(mic, (level) => {
      setWave((prev) => [...prev.slice(-(WAVE_SAMPLES - 1)), level])
      tape?.level(level)
      // With the browser's speech service only words count: a fan or a street is not someone talking.
      if (!recognition && level >= SILENCE) lastHeard = Date.now()
    })
    const idleTimer = setInterval(() => {
      if (!over && Date.now() - lastHeard >= IDLE_STOP_MS) void session.current?.stop()
    }, 1000)
    /** The mic closes the moment the person stops, not when the server answers. */
    const closeMic = () => {
      clearInterval(idleTimer)
      clearTimeout(answerTimer)
      clearTimeout(reopenTimer)
      stopLevel?.()
      mic.getTracks().forEach((track) => track.stop())
      if (liveVoice() === live) setLiveVoice(null)
    }
    const release = (text: string) => {
      if (settled) return
      settled = true
      closeMic()
      setRecording(false)
      setFinishing(false)
      session.current = null
      done(text)
    }
    /** The final words in the box, or the pending card's answer. */
    const finish = (text: string) => {
      if (over === "dropped") return release(valueRef.current)
      if (!text) {
        if (!quiet || (failed && failed !== "silent")) setError(failed ?? "silent")
        return release(valueRef.current)
      }
      if (inView() && answerPendingProposal(text)) {
        write(base)
        return release("")
      }
      const full = joinText(base, text)
      write(full)
      release(full)
    }
    /** Everything has stopped listening: the recording's words, from the server, or the browser's own. */
    const settle = async () => {
      if (!tape || answersCard(spoken)) {
        tape?.drop()
        return finish(spoken)
      }
      const shown = valueRef.current
      const last = tape.stop()
      closeMic()
      const written = await (Speech
        ? Promise.race([last, new Promise<null>((resolve) => setTimeout(() => resolve(null), POLISH_TIMEOUT_MS))])
        : last)
      if (over === "dropped") return release(valueRef.current)
      // Edited while the server was listening: the person's own text stays.
      if (valueRef.current !== shown) return release(valueRef.current)
      if (written?.failed && !Speech) setError("failed")
      // A part the server could not write leaves a hole: the browser's words have all of it.
      const whole = written && !written.failed ? written.text : ""
      const text = whole || spoken || written?.text || ""
      if (!text && written?.failed) failed = "failed"
      finish(text)
    }
    const stopListening = () => {
      const engine = recognition
      recognition = null
      if (!engine) return void settle()
      engine.onend = () => void settle()
      engine.stop()
    }
    const live: LiveVoice = {
      end: () => {
        const words = spoken
        session.current?.takeOver()
        return words
      },
    }
    session.current = {
      stop: (now = false) => {
        if (!over) {
          over = "kept"
          clearTimeout(answerTimer)
          clearTimeout(reopenTimer)
          // Pressed by the person while the browser shows their words: those words go at once. Waiting up to
          // POLISH_TIMEOUT_MS for the server's version held Send and Stop on a spinner. With no browser words
          // (the server writes everything), the last part is only on the tape, so that path still waits.
          if (now && recognition && spoken) {
            const engine = recognition
            recognition = null
            engine.onend = null
            ;(engine.abort ?? engine.stop).call(engine)
            tape?.drop()
            finish(spoken)
          } else {
            setFinishing(true)
            stopListening()
          }
        }
        return ended
      },
      takeOver: () => {
        over = "dropped"
        const engine = recognition
        recognition = null
        if (engine) {
          engine.onend = null
          ;(engine.abort ?? engine.stop).call(engine)
        }
        tape?.drop()
        release(valueRef.current)
      },
    }
    setWave([])
    setRecording(true)
    setLiveVoice(live)
    // Unplugged while recording: it stops as if Stop was pressed, and the words so far stay.
    mic.getTracks().forEach((track) => track.addEventListener?.("ended", () => void session.current?.stop()))

    // The browser's words are a live preview only: it mishears names and drops words. The recording is what gets
    // written, by the server's speech model.
    if (typeof MediaRecorder !== "undefined" && (!Speech || (!quiet && askAIBackendClient()))) {
      try {
        tape = recordTape(mic, {
          transcribe: serverTranscript,
          measured: stopLevel !== null,
          onText: (text) => {
            // With no live words from the browser, each part shows as it is written.
            if (recognition || over) return
            spoken = text
            lastHeard = Date.now()
            write(joinText(base, text))
          },
        })
      } catch {
        tape = null
      }
    }
    if (!Speech) {
      if (!tape) {
        failed = "failed"
        finish("")
      }
      return
    }

    const engine = new Speech()
    recognition = engine
    engine.lang = speechLocale(document.documentElement.lang)
    engine.interimResults = true
    engine.continuous = true
    let earlier = ""
    let opened = Date.now()
    let shortSessions = 0
    engine.onresult = (event) => {
      if (over) return
      spoken = mergeSpoken(earlier, transcriptOf(event.results))
      lastHeard = Date.now()
      shortSessions = 0
      tape?.heard()
      const final = Boolean(event.results[event.results.length - 1]?.isFinal)
      // A spoken yes or no to the pending card acts on its own (no Stop, no Send) once nothing more is said.
      clearTimeout(answerTimer)
      if (final && answersCard(spoken)) {
        answerTimer = setTimeout(() => void session.current?.stop(), ANSWER_SETTLE_MS)
        return
      }
      // Never sent by itself: a pause cut people off mid-sentence. Send is always the user's.
      write(joinText(base, spoken))
    }
    engine.onerror = (event) => {
      failed = voiceErrorOf(event?.error)
      // The browser has the API but no working speech service (Brave, some Chromium builds, offline): the next
      // tap records and transcribes on the server instead of failing the same way every time.
      if (event?.error === "network" || event?.error === "service-not-allowed") speechServiceDown = true
    }
    /** The browser cannot listen any more: the recording goes on alone, or what was heard stays. */
    const withoutEngine = () => {
      recognition = null
      lastHeard = Date.now()
      if (tape) return
      over = "kept"
      finish(spoken)
    }
    const open = () => {
      if (over) return
      opened = Date.now()
      try {
        engine.start()
      } catch {
        failed ??= "failed"
        withoutEngine()
      }
    }
    engine.onend = () => {
      if (over) return
      // Opened to hear a yes or no: one session, and silence is no answer.
      if (quiet) {
        over = "kept"
        return finish(spoken)
      }
      // The browser closed its session in a pause, not the person: keep the words and keep listening.
      if (failed && failed !== "silent") return withoutEngine()
      earlier = spoken
      failed = null
      shortSessions = Date.now() - opened < SHORT_SESSION_MS ? shortSessions + 1 : 0
      if (shortSessions >= MAX_SHORT_SESSIONS) return withoutEngine()
      if (shortSessions === 0) open()
      else reopenTimer = setTimeout(open, 300 * shortSessions)
    }
    open()
  }, [])

  const stop = useCallback(
    (options?: { now?: boolean }) => session.current?.stop(options?.now) ?? Promise.resolve(valueRef.current),
    [],
  )
  const takeOver = useCallback(() => session.current?.takeOver(), [])
  return { supported, recording, finishing, error, wave, start, stop, takeOver }
}

/**
 * A bar's height in px for a loudness of 0..1: a 2 px dot in silence, rising to the row's full 20 px. A square-root
 * curve, so normal speech fills most of the row. Thin bars on a steady row of dots, like a dictation
 * (the thick bars flickered and came and went).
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
 * While recording: a light wave from the + to the stop square, as wide as the row, under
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
        onClick={() => void voice.stop({ now: true })}
        className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground transition hover:bg-muted-foreground/20"
      >
        {voice.finishing ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <Square className="size-3 fill-current" />}
      </button>
    </>
  )
}

"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Mic, MicOff, Square } from "lucide-react"
import { api } from "@/convex/_generated/api"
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
 * Whole-utterance yes and no, per app language. English always counts too (people answer "ok" in any language).
 * Matched after lower-casing and dropping punctuation, so scripts without word breaks (zh, ja) work.
 */
const YES_NO: Record<string, { yes: string[]; no: string[] }> = {
  en: { yes: ["yes", "yeah", "yep", "sure", "ok", "okay", "confirm", "do it", "go ahead", "run it"], no: ["no", "nope", "cancel", "stop", "never mind", "don't", "dont"] },
  zh: { yes: ["是", "是的", "好", "好的", "确认", "可以", "行", "对"], no: ["不", "不要", "不是", "取消", "算了", "停"] },
  es: { yes: ["sí", "si", "vale", "claro", "confirmar", "confirmo", "hazlo", "adelante", "de acuerdo"], no: ["no", "cancelar", "cancela", "para", "olvídalo"] },
  ar: { yes: ["نعم", "أجل", "اجل", "حسنا", "حسناً", "تأكيد", "أكد", "موافق", "تمام"], no: ["لا", "إلغاء", "الغاء", "توقف", "كلا"] },
  de: { yes: ["ja", "jawohl", "okay", "bestätigen", "bestätige", "mach es", "los"], no: ["nein", "abbrechen", "stopp", "stop", "lass es"] },
  hi: { yes: ["हाँ", "हां", "हा", "ठीक है", "पुष्टि करें", "करो", "जी हाँ"], no: ["नहीं", "नही", "रद्द करें", "रद्द", "रुको", "मत करो"] },
  tr: { yes: ["evet", "tamam", "olur", "onayla", "onaylıyorum", "yap"], no: ["hayır", "hayir", "iptal", "vazgeç", "dur"] },
  nl: { yes: ["ja", "oké", "oke", "prima", "bevestig", "bevestigen", "doe maar", "doe het"], no: ["nee", "annuleer", "annuleren", "stop", "laat maar"] },
  fr: { yes: ["oui", "ouais", "d'accord", "daccord", "confirmer", "confirme", "vas-y", "vas y", "allez-y"], no: ["non", "annuler", "annule", "arrête", "laisse tomber"] },
  id: { yes: ["ya", "iya", "oke", "baik", "konfirmasi", "lakukan", "setuju"], no: ["tidak", "nggak", "gak", "batal", "batalkan", "berhenti"] },
  ja: { yes: ["はい", "うん", "ええ", "お願いします", "確認", "実行", "オーケー"], no: ["いいえ", "いや", "キャンセル", "やめて", "やめる", "中止"] },
  ko: { yes: ["네", "예", "응", "좋아", "확인", "진행", "해줘"], no: ["아니", "아니요", "아니오", "취소", "그만", "됐어"] },
  pt: { yes: ["sim", "claro", "ok", "confirmar", "confirmo", "pode", "faça", "vai"], no: ["não", "nao", "cancelar", "cancela", "para", "deixa"] },
  ru: { yes: ["да", "ага", "хорошо", "ладно", "подтверждаю", "подтвердить", "давай", "делай"], no: ["нет", "отмена", "отменить", "стоп", "не надо"] },
}

function normalizeAnswer(text: string) {
  return text.toLowerCase().replace(/[\s.!?,;:¡¿。！？、，“”"']+$/gu, "").replace(/^[\s¡¿"“]+/u, "").replace(/\s+/g, " ").trim()
}

/** A go-ahead said inside a longer sentence ("go ahead and confirm this", "can you send it"). English, any app language. */
const STRONG_YES = [
  "confirm it", "confirm this", "confirm that", "confirm now", "confirm please", "go ahead", "do it", "send it", "run it", "approve it",
  "execute it", "submit it", "go for it", "make it happen", "let's do it", "lets do it", "sign it",
]
const STRONG_NO = ["cancel it", "cancel that", "cancel this", "stop it", "never mind", "nevermind", "don't", "dont", "do not", "forget it", "drop it"]
/** A bare verb answers the card only as the last word ("can you confirm"); "confirm my balance" is a request. */
const CLOSING_YES = ["confirm", "proceed", "approve", "execute", "submit"]
const CLOSING_NO = ["cancel", "stop", "abort"]
/** Said first, these answer the card ("yes please", "no thanks"); later in a sentence they are just words. */
const LEADING_YES = ["yes", "yeah", "yep", "yup", "sure", "ok", "okay", "alright", "please do", "sounds good", "looks good"]
const LEADING_NO = ["no", "nope", "nah"]
/** A changed request or a question goes to the model, never to the card ("yes but make it 5", "should I confirm?"). */
const NOT_AN_ANSWER = /\d|\?|\b(but|instead|change|what|how|why|should|which|when|where|who|is it|are you|explain|tell me|show me)\b/
const MAX_ANSWER_WORDS = 16

const words = (text: string) => ` ${text.replace(/[.!?,;:¡¿。！？、，“”"]+/gu, " ").replace(/\s+/g, " ").trim()} `
const has = (spaced: string, phrase: string) => spaced.includes(` ${phrase} `)
const leads = (spaced: string, phrase: string) => spaced.startsWith(` ${phrase} `)
const closes = (spaced: string, phrase: string) => spaced.endsWith(` ${phrase} `)

/**
 * "confirm", "cancel" or null for a spoken or typed reply, in the app language or English. A whole short reply
 * ("yes", "oui", "取消") always counts; so does a clear go-ahead inside a sentence ("go ahead and confirm this, we
 * want to make sure it works"). A question or a changed request is null: it is a new message for the model.
 */
export function yesNoAnswer(text: string, htmlLang?: string | null): "confirm" | "cancel" | null {
  const said = normalizeAnswer(text)
  if (!said) return null
  const base = (htmlLang ?? (typeof document !== "undefined" ? document.documentElement.lang : "en") ?? "en").toLowerCase().split("-")[0]
  const lists = [YES_NO[base], YES_NO.en].filter(Boolean)
  if (lists.some((list) => list.yes.includes(said))) return "confirm"
  if (lists.some((list) => list.no.includes(said))) return "cancel"
  if (NOT_AN_ANSWER.test(text.toLowerCase())) return null
  const spaced = words(said)
  if (spaced.trim().split(" ").length > MAX_ANSWER_WORDS) return null
  const local = base === "en" ? undefined : YES_NO[base]
  // A "no" anywhere wins over a "yes" ("no, don't confirm"; "do not send it").
  if (STRONG_NO.some((phrase) => has(spaced, phrase)) || LEADING_NO.some((phrase) => leads(spaced, phrase)) || CLOSING_NO.some((phrase) => closes(spaced, phrase))) return "cancel"
  if (local?.no.some((phrase) => leads(spaced, phrase) || (!said.includes(" ") && said.startsWith(phrase) && phrase.length > 1))) return "cancel"
  if (STRONG_YES.some((phrase) => has(spaced, phrase)) || LEADING_YES.some((phrase) => leads(spaced, phrase)) || CLOSING_YES.some((phrase) => closes(spaced, phrase))) return "confirm"
  if (local?.yes.some((phrase) => leads(spaced, phrase) || (!said.includes(" ") && said.startsWith(phrase) && phrase.length > 1))) return "confirm"
  return null
}
/** Fired when the user says or types "no" or "cancel" while an action card is pending: the card is dropped. */
export const ASK_AI_VOICE_CANCEL_EVENT = "avana:ask-ai-voice-cancel"
/** Fired when the newest answer's action card starts waiting for a yes or no (a voice turn then listens for it). */
export const ASK_AI_PROPOSAL_PENDING_EVENT = "avana:ask-ai-proposal-pending"
/** The browser ends its speech session on its own in a pause; it is reopened this many times in a row without a word. */
const MAX_EMPTY_SESSIONS = 3
/** The longest a stop or a send waits for the server's transcript before keeping the browser's words. */
export const POLISH_TIMEOUT_MS = 6000
/** The samples the small waveform shows, about a second: it moves right to left, newest on the right. */
export const WAVE_SAMPLES = 16
const SAMPLE_MS = 70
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

/** All transcript text so far, finals and the live interim tail, in order. */
export function transcriptOf(results: ArrayLike<RecognitionResult>): string {
  return avanaWords(
    Array.from(results)
      .map((r) => r[0]?.transcript ?? "")
      .join(" ")
      .replace(/\s+/g, " ")
      .trim(),
  )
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
      // Rises fast and falls slowly, so the bars grow with the voice instead of flickering between samples.
      smooth = raw > smooth ? smooth + (raw - smooth) * 0.6 : smooth + (raw - smooth) * 0.25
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
  const wave = useWave(stream)

  useEffect(() => {
    setCapable(Boolean(navigator.mediaDevices?.getUserMedia) && (Boolean(speechRecognition()) || typeof MediaRecorder !== "undefined"))
    return () => session.current?.cancel()
  }, [])

  const start = useCallback(async (options?: { quiet?: boolean }) => {
    if (session.current) return
    const quiet = Boolean(options?.quiet)
    setError(null)
    let mic: MediaStream
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      setError("blocked")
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
      session.current = null
    }
    setStream(mic)
    setRecording(true)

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
      // The browser's speech service failed while recording: the recording alone goes on until the user stops.
      let recordingOnly = false
      recognition.onresult = (event) => {
        if (cancelled || stopping) return
        spoken = joinText(earlier, transcriptOf(event.results))
        emptySessions = 0
        const settled = Boolean(event.results[event.results.length - 1]?.isFinal)
        // A spoken yes or no to the pending card acts at once: no Stop, no Send.
        if (settled && hasPendingProposal() && yesNoAnswer(spoken)) {
          stopping = true
          return recognition.stop()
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

    const recorder = new MediaRecorder(mic)
    const chunks: Blob[] = []
    recorder.ondataavailable = (event) => chunks.push(event.data)
    recorder.onstop = async () => {
      release()
      if (cancelled) return done(base)
      const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" })
      const text = await serverTranscript(blob)
      if (text) return done(finish(text))
      setError(text === null ? "failed" : "silent")
      done(valueRef.current)
    }
    const timer = setTimeout(() => recorder.state === "recording" && recorder.stop(), 60_000)
    const halt = () => {
      clearTimeout(timer)
      if (recorder.state === "recording") recorder.stop()
    }
    session.current = {
      stop: () => {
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
    recorder.start()
  }, [])

  const stop = useCallback(() => session.current?.stop() ?? Promise.resolve(valueRef.current), [])
  const cancel = useCallback(() => session.current?.cancel(), [])
  const takeOver = useCallback(() => session.current?.takeOver(), [])
  return { supported, recording, error, wave, start, stop, cancel, takeOver }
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
  )
}

/**
 * While recording, beside Send: a short row of dots whose newest ones rise with the voice, then the stop square
 * (Josue, 21 Dec: the wave across the whole box was too much). The words stay in the input, so there is no cancel.
 */
export function AskAIVoiceBar({ voice }: { voice: VoiceInput }) {
  const { t } = useTranslation()
  // The row is always full: dots where there is no sound yet. It never starts empty or shrinks when the mic restarts.
  const bars = [...Array<number>(Math.max(0, WAVE_SAMPLES - voice.wave.length)).fill(0), ...voice.wave.slice(-WAVE_SAMPLES)]
  return (
    <>
      <div
        aria-hidden
        data-testid="ask-ai-voice-wave"
        className="flex h-8 shrink-0 items-center gap-1 px-1.5 text-foreground"
      >
        {bars.map((level, i) => (
          <span
            key={i}
            className="w-[2px] shrink-0 rounded-full bg-current transition-[height,opacity] duration-100 ease-out"
            style={{ height: `${waveBarHeight(level)}px`, opacity: level < SILENCE ? 0.35 : 0.9 }}
          />
        ))}
      </div>
      <button
        type="button"
        aria-label={t("Stop listening")}
        title={t("Stop listening")}
        aria-pressed
        data-testid="ask-ai-voice-stop"
        onClick={() => void voice.stop()}
        className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground transition hover:bg-muted-foreground/20"
      >
        <Square className="size-3 fill-current" />
      </button>
    </>
  )
}

"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Mic, MicOff } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { getSiweConvexClient } from "@/app/lib/convex/siwe-convex-provider"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useAppSettings } from "@/app/lib/settings/app-settings"
import { cn } from "@/lib/utils"

/** Fired when the user says "yes", "confirm" or "do it" while an action card is showing. */
export const ASK_AI_VOICE_CONFIRM_EVENT = "avana:ask-ai-voice-confirm"
/** Set on `window` while the latest answer shows an action card, so a spoken yes confirms it instead of asking. */
export const ASK_AI_PENDING_PROPOSAL = "__avanaAskAIPendingProposal"

const CONFIRM_PHRASE = /^\s*(yes|yeah|yep|confirm|do it|go ahead)\b[\s.!]*$/i
const BAR_COUNT = 5

export function isVoiceConfirm(text: string): boolean {
  return CONFIRM_PHRASE.test(text)
}

type RecognitionResult = { isFinal?: boolean; 0?: { transcript: string } } & ArrayLike<{ transcript: string }>
type Recognition = {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((event: { resultIndex?: number; results: ArrayLike<RecognitionResult> }) => void) | null
  onend: (() => void) | null
  onerror: ((event?: { error?: string }) => void) | null
  start: () => void
  stop: () => void
}

export type VoiceError = "blocked" | "silent" | "failed"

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

/** All transcript text so far, finals and the live interim tail, in order. */
export function transcriptOf(results: ArrayLike<RecognitionResult>): string {
  return Array.from(results)
    .map((r) => r[0]?.transcript ?? "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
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

/** Live mic level bars, read from a Web Audio AnalyserNode on the mic stream. */
function useLevels(stream: MediaStream | null): number[] {
  const [levels, setLevels] = useState<number[]>(() => Array(BAR_COUNT).fill(0))
  useEffect(() => {
    if (!stream) {
      setLevels(Array(BAR_COUNT).fill(0))
      return
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 64
    ctx.createMediaStreamSource(stream).connect(analyser)
    const data = new Uint8Array(analyser.frequencyBinCount)
    let frame = 0
    const tick = () => {
      analyser.getByteFrequencyData(data)
      const step = Math.max(1, Math.floor(data.length / BAR_COUNT))
      setLevels(Array.from({ length: BAR_COUNT }, (_, i) => (data[i * step] ?? 0) / 255))
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => {
      cancelAnimationFrame(frame)
      void ctx.close()
    }
  }, [stream])
  return levels
}

/**
 * The mic in Ask AI's input. While recording, level bars move with the voice and the words appear in the input as
 * they are spoken (browser speech recognition), or, where the browser has none, a recording is transcribed on the
 * server when it stops. A spoken "yes" while an action card shows opens that card's wallet prompt instead.
 */
export function AskAIVoiceButton({
  value,
  onChange,
  disabled,
}: {
  value: string
  onChange: (text: string) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const { askAiVoice } = useAppSettings()
  const [listening, setListening] = useState(false)
  const [error, setError] = useState<VoiceError | null>(null)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const stopRef = useRef<(() => void) | null>(null)
  const valueRef = useRef(value)
  valueRef.current = value
  const levels = useLevels(stream)

  const [supported, setSupported] = useState(false)
  useEffect(() => {
    setSupported(Boolean(navigator.mediaDevices?.getUserMedia) && (Boolean(speechRecognition()) || typeof MediaRecorder !== "undefined"))
    return () => stopRef.current?.()
  }, [])

  /** Puts the final words in the input, or confirms a pending action card on a spoken yes. */
  const finish = useCallback(
    (base: string, spoken: string) => {
      const pending = (window as unknown as Record<string, unknown>)[ASK_AI_PENDING_PROPOSAL]
      if (pending && isVoiceConfirm(spoken)) {
        onChange(base)
        window.dispatchEvent(new Event(ASK_AI_VOICE_CONFIRM_EVENT))
        return
      }
      onChange(joinText(base, spoken))
    },
    [onChange],
  )

  const start = async () => {
    if (listening) {
      stopRef.current?.()
      return
    }
    setError(null)
    let mic: MediaStream
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      setError("blocked")
      return
    }
    const base = valueRef.current
    const release = () => {
      mic.getTracks().forEach((track) => track.stop())
      setStream(null)
      setListening(false)
    }
    setStream(mic)
    setListening(true)

    const Speech = speechRecognition()
    if (Speech) {
      const recognition = new Speech()
      recognition.lang = document.documentElement.lang || "en-US"
      recognition.interimResults = true
      recognition.continuous = true
      let spoken = ""
      let failed: VoiceError | null = null
      recognition.onresult = (event) => {
        spoken = transcriptOf(event.results)
        onChange(joinText(base, spoken))
      }
      recognition.onerror = (event) => {
        failed = voiceErrorOf(event?.error)
      }
      recognition.onend = () => {
        release()
        if (spoken) finish(base, spoken)
        else setError(failed ?? "silent")
      }
      stopRef.current = () => recognition.stop()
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
      const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" })
      const client = getSiweConvexClient()
      if (!client) return setError("failed")
      try {
        const result = await client.action(api.askAIVoice.transcribe, { audioBase64: await toBase64(blob), mimeType: blob.type })
        const text = "text" in result ? result.text.trim() : ""
        if (text) finish(base, text)
        else setError("silent")
      } catch {
        setError("failed")
      }
    }
    const timer = setTimeout(() => recorder.state === "recording" && recorder.stop(), 60_000)
    stopRef.current = () => {
      clearTimeout(timer)
      if (recorder.state === "recording") recorder.stop()
    }
    recorder.start()
  }

  if (!askAiVoice || !supported) return null
  const errorLabel = error === "blocked" ? t("Mic blocked") : error === "silent" ? t("No speech") : error === "failed" ? t("Voice failed") : null
  return (
    <button
      type="button"
      aria-label={listening ? t("Stop listening") : (errorLabel ?? t("Voice input"))}
      aria-pressed={listening}
      data-testid="ask-ai-mic"
      data-voice-error={error ?? undefined}
      disabled={disabled}
      onClick={() => void start()}
      className={cn(
        "inline-flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-full px-2 text-xs font-medium transition disabled:opacity-40",
        listening ? "bg-brand text-white" : error ? "text-destructive hover:bg-muted" : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {error && !listening ? <MicOff className="size-[18px]" /> : <Mic className="size-[18px]" />}
      {listening ? (
        <span aria-hidden data-testid="ask-ai-mic-bars" className="flex h-4 items-center gap-[2px]">
          {levels.map((level, i) => (
            <span key={i} className="w-[3px] rounded-full bg-white transition-[height] duration-75" style={{ height: `${Math.max(3, Math.round(level * 16))}px` }} />
          ))}
        </span>
      ) : errorLabel ? (
        <span>{errorLabel}</span>
      ) : null}
    </button>
  )
}

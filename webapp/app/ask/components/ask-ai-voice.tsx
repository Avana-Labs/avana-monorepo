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

export function isVoiceConfirm(text: string): boolean {
  return CONFIRM_PHRASE.test(text)
}

type Recognition = {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onend: (() => void) | null
  onerror: ((event?: { error?: string }) => void) | null
  start: () => void
  stop: () => void
}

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

/**
 * The mic in Ask AI's input. Speech goes to text with the browser's speech recognition, or, where the browser has
 * none, a short recording transcribed on the server. A spoken "yes" or "confirm" while an action card shows opens
 * that card's wallet prompt instead; the wallet still asks for its own tap to sign.
 */
export function AskAIVoiceButton({ onText, disabled }: { onText: (text: string) => void; disabled?: boolean }) {
  const { t } = useTranslation()
  const { askAiVoice } = useAppSettings()
  const [listening, setListening] = useState(false)
  // A blocked mic shows on the button itself, so a click never looks like nothing happened.
  const [blocked, setBlocked] = useState(false)
  const stopRef = useRef<(() => void) | null>(null)

  const handle = useCallback(
    (text: string) => {
      const trimmed = text.trim()
      if (!trimmed) return
      const pending = (window as unknown as Record<string, unknown>)[ASK_AI_PENDING_PROPOSAL]
      if (pending && isVoiceConfirm(trimmed)) window.dispatchEvent(new Event(ASK_AI_VOICE_CONFIRM_EVENT))
      else onText(trimmed)
    },
    [onText],
  )

  const [supported, setSupported] = useState(false)
  useEffect(() => {
    setSupported(Boolean(speechRecognition()) || (Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== "undefined"))
    return () => stopRef.current?.()
  }, [])

  const start = async () => {
    if (listening) {
      stopRef.current?.()
      return
    }
    const Speech = speechRecognition()
    if (Speech) {
      const recognition = new Speech()
      recognition.lang = document.documentElement.lang || "en-US"
      recognition.interimResults = false
      recognition.continuous = false
      recognition.onresult = (event) => handle(Array.from(event.results).map((r) => r[0]?.transcript ?? "").join(" "))
      recognition.onend = () => setListening(false)
      recognition.onerror = (event) => {
        setListening(false)
        if (event?.error === "not-allowed" || event?.error === "service-not-allowed" || event?.error === "audio-capture") setBlocked(true)
      }
      stopRef.current = () => recognition.stop()
      setBlocked(false)
      setListening(true)
      recognition.start()
      return
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      setBlocked(true)
      return
    }
    setBlocked(false)
    const recorder = new MediaRecorder(stream)
    const chunks: Blob[] = []
    recorder.ondataavailable = (event) => chunks.push(event.data)
    recorder.onstop = async () => {
      stream.getTracks().forEach((track) => track.stop())
      setListening(false)
      const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" })
      const client = getSiweConvexClient()
      if (!client) return
      const result = await client.action(api.askAIVoice.transcribe, { audioBase64: await toBase64(blob), mimeType: blob.type })
      if ("text" in result) handle(result.text)
    }
    const timer = setTimeout(() => recorder.state === "recording" && recorder.stop(), 15_000)
    stopRef.current = () => {
      clearTimeout(timer)
      if (recorder.state === "recording") recorder.stop()
    }
    setListening(true)
    recorder.start()
  }

  if (!askAiVoice || !supported) return null
  return (
    <button
      type="button"
      aria-label={listening ? t("Stop listening") : blocked ? t("Mic blocked") : t("Voice input")}
      title={blocked ? t("Mic blocked") : undefined}
      aria-pressed={listening}
      data-testid="ask-ai-mic"
      disabled={disabled}
      onClick={() => void start()}
      className={cn(
        "inline-flex size-9 items-center justify-center rounded-full transition disabled:opacity-40",
        listening ? "animate-pulse bg-brand text-white" : blocked ? "text-destructive hover:bg-muted" : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {blocked ? <MicOff className="size-[18px]" /> : <Mic className="size-[18px]" />}
    </button>
  )
}

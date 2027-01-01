"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import { LoaderCircle, Square, Volume2 } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { spokenAnswer } from "@/convex/lib/askAI/speech"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { askAIDetachedAction } from "../ask-ai-convex-boundary"

type Reading = { key: string; state: "loading" | "playing"; stop: () => void } | null

/** One answer reads at a time, whichever button started it: a second one stops the first. */
let reading: Reading = null
const listeners = new Set<() => void>()
const setReading = (next: Reading) => {
  reading = next
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Stops whatever answer is being read aloud. */
export function stopAskAIReading() {
  const current = reading
  setReading(null)
  current?.stop()
}

/** The browser's own voice, for when the server's speech is not there (signed out, not set up, offline). */
function speakInBrowser(text: string, key: string): boolean {
  if (typeof window === "undefined" || !("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") return false
  const utterance = new SpeechSynthesisUtterance(spokenAnswer(text))
  utterance.lang = document.documentElement.lang || "en"
  utterance.onend = () => reading?.key === key && setReading(null)
  utterance.onerror = () => reading?.key === key && setReading(null)
  const synth = window.speechSynthesis
  synth.cancel()
  synth.speak(utterance)
  setReading({ key, state: "playing", stop: () => synth.cancel() })
  return true
}

/** Reads one answer aloud: OpenAI speech through Avana's server, part after part, else the browser's voice. */
export async function readAskAIAnswer({ threadId, messageId, text }: { threadId: string | null; messageId: string; text: string }) {
  stopAskAIReading()
  const key = messageId
  let audio: HTMLAudioElement | null = null
  let stopped = false
  setReading({ key, state: "loading", stop: () => void ((stopped = true), audio?.pause()) })
  const playPart = async (part: number): Promise<boolean> => {
    const spoken = threadId ? await askAIDetachedAction(api.askAIVoice.speak, { threadId, messageId, part }).catch(() => null) : null
    if (stopped || reading?.key !== key) return true
    if (!spoken || "error" in spoken) return false
    // A blob, not a data: address: the page's media policy plays only its own and blob: sources.
    const bytes = Uint8Array.from(atob(spoken.audioBase64), (char) => char.charCodeAt(0))
    const src = URL.createObjectURL(new Blob([bytes], { type: "audio/mpeg" }))
    audio = new Audio(src)
    setReading({ key, state: "playing", stop: () => void ((stopped = true), audio?.pause()) })
    audio.onended = () => {
      URL.revokeObjectURL(src)
      if (stopped || reading?.key !== key) return
      if (part + 1 < spoken.parts) void playPart(part + 1)
      else setReading(null)
    }
    await audio.play()
    return true
  }
  const played = await playPart(0).catch(() => false)
  if (played || stopped || reading?.key !== key) return
  if (!speakInBrowser(text, key)) setReading(null)
}

/** Each button in the row under an answer: a 32 px circle with a 20 px icon, a faint fill on hover. */
export const ASK_AI_ACTION_BUTTON_CLASS =
  "inline-flex size-8 items-center justify-center rounded-full hover:bg-black/5 hover:text-foreground dark:hover:bg-white/[0.06]"

/** The speaker beside an answer's copy and thumbs: reads it aloud; pressed again, it stops. */
export function AskAIReadAloudButton({ threadId, messageId, text }: { threadId: string | null; messageId: string; text: string }) {
  const { t } = useTranslation()
  const current = useSyncExternalStore(subscribe, () => reading, () => null)
  const mine = current?.key === messageId ? current.state : null
  // Leaving the chat or the page stops the voice with it.
  const [mountedKey] = useState(messageId)
  useEffect(() => () => void (reading?.key === mountedKey && stopAskAIReading()), [mountedKey])
  return (
    <button
      type="button"
      aria-label={mine ? t("Stop reading") : t("Read aloud")}
      aria-pressed={Boolean(mine)}
      onClick={() => (mine ? stopAskAIReading() : void readAskAIAnswer({ threadId, messageId, text }))}
      className={cn(ASK_AI_ACTION_BUTTON_CLASS, mine && "text-foreground")}
      data-testid="ask-ai-read-aloud"
    >
      {mine === "loading" ? <LoaderCircle className="size-5 animate-spin" /> : mine ? <Square className="size-4 fill-current" /> : <Volume2 className="size-5" />}
    </button>
  )
}

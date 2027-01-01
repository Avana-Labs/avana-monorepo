"use client"

import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"
import { LoaderCircle, Mic, MicOff, Square, X } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { MAX_VOICE_BEFORE, precedingText, VOICE_TICKERS, writtenNames } from "@/convex/lib/askAI/voiceWords"
import { yesNoAnyLanguage as readYesNo, type CardAction } from "@/convex/lib/askAI/yesNo"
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
  nl: "nl-NL", fr: "fr-FR", id: "id-ID", ja: "ja-JP", ko: "ko-KR", pt: "pt-BR", ru: "ru-RU", bn: "bn-BD",
  ur: "ur-PK", fa: "fa-IR", sw: "sw-KE", vi: "vi-VN", ha: "ha-NG", it: "it-IT", th: "th-TH", pl: "pl-PL", uk: "uk-UA",
  he: "he-IL", uz: "uz-UZ", my: "my-MM", az: "az-AZ", si: "si-LK", kk: "kk-KZ", lo: "lo-LA", ky: "ky-KG",
}
export function speechLocale(htmlLang: string | undefined | null) {
  const tag = (htmlLang || "en").toLowerCase()
  if (tag.startsWith("zh-hant")) return "zh-TW"
  const base = tag.split("-")[0]
  return SPEECH_LOCALES[base] ?? "en-US"
}

/**
 * "confirm", "cancel" or null for a spoken or typed reply, in the app language, English or the chat's own (lib/askAI/yesNo.ts, shared
 * with the backend). Null is a new message for the model.
 */
export function yesNoAnswer(text: string, htmlLang?: string | null, card?: CardAction | null): "confirm" | "cancel" | null {
  return readYesNo(text, htmlLang ?? (typeof document !== "undefined" ? document.documentElement.lang : "en"), card)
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
/**
 * The longest a stop or a send waits for the server's transcript before keeping the browser's words. Long enough for a
 * long last phrase: the server's words are written properly (capitals, punctuation), the browser's are not.
 */
export const POLISH_TIMEOUT_MS = 5000
/** Without the browser's words the server's are the only ones: a stop waits this long at most, and later words still go in the box. */
export const SERVER_ONLY_TIMEOUT_MS = 6000
/** A phrase shorter than this waits for the next one before the server writes it: a lone word is easy to mishear. */
const MIN_PART_MS = 1500
/** The samples the waveform keeps, enough to fill the widest box: it moves right to left, newest on the right. */
export const WAVE_SAMPLES = 128

export function isVoiceConfirm(text: string): boolean {
  return yesNoAnswer(text) === "confirm"
}

/** A yes waits this long for its card to show (the reply's words come first, then the card); after that it is a message. */
export const QUEUED_ANSWER_MS = 8000

type QueuedAnswer = { key: string; answer: "confirm" | "cancel"; at: number; taken: (yes: boolean) => void }
// The newest waiting card, read from the chat's own messages (`messageId:index`), so a yes finds it before its card shows.
let knownPendingCard: string | null = null
let knownPendingAction: CardAction | null = null
let queuedAnswer: QueuedAnswer | null = null
const pendingListeners = new Set<() => void>()

/** `action`: the card's own action (cardActionOf), so "go ahead and repay" never runs a Borrow card. */
export function setKnownPendingCard(key: string | null, action: CardAction | null = null) {
  knownPendingAction = key ? action : null
  if (key === knownPendingCard) return
  knownPendingCard = key
  if (queuedAnswer && queuedAnswer.key !== key) dropQueuedAnswer()
  for (const confirmed of confirmedHere) if (confirmed !== key) confirmedHere.delete(confirmed)
  for (const listener of pendingListeners) listener()
}
const subscribePending = (listener: () => void) => {
  pendingListeners.add(listener)
  return () => void pendingListeners.delete(listener)
}
export function useKnownPendingCard(): string | null {
  return useSyncExternalStore(subscribePending, () => knownPendingCard, () => null)
}

function dropQueuedAnswer() {
  const queued = queuedAnswer
  queuedAnswer = null
  queued?.taken(false)
}

/** Fired with a card's key when the server confirmed it: a card already on screen runs then, one that shows later as it shows. */
export const ASK_AI_RUN_WHEN_SHOWN_EVENT = "avana:ask-ai-run-when-shown"

/** Cards a yes sent from this page confirmed on the server: each runs once, whenever it shows (after its reply's reveal). */
const confirmedHere = new Set<string>()
export function runWhenShown(key: string) {
  confirmedHere.add(key)
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(ASK_AI_RUN_WHEN_SHOWN_EVENT, { detail: key }))
}

/** A yes or no that waits for the card it answers; the card takes it as it shows. */
export function queueProposalAnswer(key: string, answer: "confirm" | "cancel"): Promise<boolean> {
  dropQueuedAnswer()
  return new Promise<boolean>((resolve) => {
    const queued: QueuedAnswer = { key, answer, at: Date.now(), taken: resolve }
    queuedAnswer = queued
    setTimeout(() => {
      if (queuedAnswer === queued) dropQueuedAnswer()
    }, QUEUED_ANSWER_MS)
  })
}

/** The answer waiting for this card, once: taking it settles the wait. */
export function takeQueuedAnswer(key: string | null): "confirm" | "cancel" | null {
  if (key && confirmedHere.delete(key)) {
    // A second yes for it meanwhile is the same yes: the card runs once.
    const queued = queuedAnswer
    if (queued?.key === key) {
      queuedAnswer = null
      queued.taken(true)
    }
    return "confirm"
  }
  const queued = queuedAnswer
  if (!queued || !key || queued.key !== key || Date.now() - queued.at > QUEUED_ANSWER_MS) return null
  queuedAnswer = null
  queued.taken(true)
  return queued.answer
}

export function hasPendingProposal(): boolean {
  if (typeof window === "undefined") return false
  return Boolean((window as unknown as Record<string, unknown>)[ASK_AI_PENDING_PROPOSAL]) || knownPendingCard !== null
}

/** The waiting card's action: from the chat's messages, else from the card on screen (its flag holds the action). */
export function pendingCardAction(): CardAction | null {
  if (knownPendingCard) return knownPendingAction
  const flag = typeof window === "undefined" ? null : (window as unknown as Record<string, unknown>)[ASK_AI_PENDING_PROPOSAL]
  return typeof flag === "string" ? flag : null
}

/** Whether the last answer reached a card: at once for a card on screen, or once the waiting card shows (false when none takes it). */
let lastAnswerTaken: Promise<boolean> = Promise.resolve(false)
export const proposalAnswerTaken = () => lastAnswerTaken
/** The last answer waits for a card that is not on screen yet. */
let lastAnswerWaits = false
export const proposalAnswerWaits = () => lastAnswerWaits

/**
 * A spoken or typed reply to the pending action card: "yes" runs it (the card submits and opens the one wallet
 * prompt; Sandbox runs straight through), "no" or "cancel" drops it. Returns what it did, or null when no card is
 * pending or the text is a new question.
 */
export function answerPendingProposal(text: string): "confirm" | "cancel" | null {
  if (!hasPendingProposal()) return null
  const answer = yesNoAnswer(text, undefined, pendingCardAction())
  if (!answer) return null
  const shown = Boolean((window as unknown as Record<string, unknown>)[ASK_AI_PENDING_PROPOSAL])
  // The card is not on screen yet (its reply is still being written): the answer waits for it.
  lastAnswerTaken = knownPendingCard ? queueProposalAnswer(knownPendingCard, answer) : Promise.resolve(shown)
  lastAnswerWaits = Boolean(knownPendingCard) && !shown
  if (shown) window.dispatchEvent(new Event(answer === "confirm" ? ASK_AI_VOICE_CONFIRM_EVENT : ASK_AI_VOICE_CANCEL_EVENT))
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
  // The longest first: "w s t e t h" is wstETH before ETH could take its end.
  ...[...VOICE_TICKERS, "DAI", "ETH", "APY", "APR", "LTV"]
    .sort((a, b) => b.length - a.length)
    .map((ticker): [RegExp, string] => [new RegExp(spelled(ticker.toLowerCase()), "gi"), ticker]),
]
/** In Italian "dai" is a word ("from the"), not the ticker. */
const ITALIAN_WORDS = SPOKEN_WORDS.filter(([, written]) => written !== "DAI")

/** The words the browser heard, with Avana's own names and tickers written the way the app writes them (the server's words get the same names). */
export function avanaWords(heard: string, lang = "en"): string {
  const rules = /^it\b/i.test(lang) ? ITALIAN_WORDS : SPOKEN_WORDS
  return writtenNames(rules.reduce((text, [said, written]) => text.replace(said, written), heard))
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
export function transcriptOf(results: ArrayLike<RecognitionResult>, lang?: string): string {
  return avanaWords(Array.from(results).reduce((text, r) => mergeSpoken(text, r[0]?.transcript ?? ""), ""), lang)
}

/** One dictation's id: its phrases count as one recording for the server's bot guard. */
function dictationId(): string {
  const random = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  return random.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64)
}

/**
 * Speech to text on the server, which is given Avana's words (Aave, GHO, Umbrella) and the end of what this dictation
 * already wrote (`before`), so a phrase after a pause goes on the same sentence. Null on any failure.
 */
async function serverTranscript(blob: Blob, session: string, before: string, whole = false): Promise<string | null> {
  // Ask AI's own backend: in Sandbox the page client is the tab's simulated engine, which has no transcription. And a
  // call of its own: a part said on another page must still be written, with Ask AI's connection signed out there.
  try {
    const earlier = precedingText(before)
    const result = await askAIDetachedAction(api.askAIVoice.transcribe, {
      audioBase64: await toBase64(blob),
      mimeType: blob.type,
      session,
      ...(earlier ? { before: earlier } : {}),
      ...(whole ? { whole } : {}),
    })
    // A server refusal (signed out, too long, not set up) is a failure, not silence.
    return result && "text" in result ? result.text.trim() : null
  } catch {
    return null
  }
}

/**
 * Spoken words written as a sentence: a capital where a sentence starts (the box empty, or its text ending in . ! or ?)
 * and, in English, "I" for "i". The server's words already are; the browser's come in lower case.
 */
export function asSentence(words: string, before: string, lang = "en"): string {
  const starts = !before.trim() || /[.!?]["')\]]?\s*$/.test(before)
  let text = starts ? words.replace(/^(\s*)(\p{Ll})/u, (_, space: string, letter: string) => space + letter.toUpperCase()) : words
  if (/^en\b/i.test(lang)) text = text.replace(/(^|[\s"'(])i(?=$|[\s.,!?;:'’])/g, "$1I")
  // A new sentence inside the words themselves: "... done. next ..." gets its capital too.
  return text.replace(/([.!?]\s+)(\p{Ll})/gu, (_, end: string, letter: string) => end + letter.toUpperCase())
}

export function joinText(base: string, spoken: string): string {
  if (!spoken) return base
  return base.trim() ? `${base.trimEnd()} ${spoken}` : spoken
}

/**
 * A phrase the server wrote starting in lower case goes on the sentence before it: the pause was not its end. Where
 * `before` ends in a . ? or ! for that pause, its place and length (to take out); null to keep it: the phrase starts a new
 * sentence, or the mark is not one ("...", "U.S.").
 */
export function pauseMark(before: string, words: string): { at: number; length: number } | null {
  if (!/^\s*\p{Ll}/u.test(words)) return null
  const end = /(\S*?)(\.|[?!]+)\s*$/u.exec(before)
  if (!end) return null
  const word = end[1] ?? ""
  if (!word || /[.…?!]/.test(word)) return null
  return { at: end.index + word.length, length: end[2]!.length }
}

/** Maps a speech-recognition error code to the label shown on the mic button. */
export function voiceErrorOf(code: string | undefined): VoiceError | null {
  if (code === "not-allowed" || code === "service-not-allowed" || code === "audio-capture") return "blocked"
  if (code === "no-speech") return "silent"
  if (code === "aborted") return null
  return "failed"
}

/**
 * Words put in at the caret, never over the person's own: a space on each side where the text needs one. Returns the
 * new text and where the caret goes (just after the words).
 */
export function insertAtCaret(value: string, caret: number, words: string): { text: string; caret: number } {
  const spoken = words.trim()
  const at = Math.max(0, Math.min(caret, value.length))
  if (!spoken) return { text: value, caret: at }
  const before = value.slice(0, at)
  const after = value.slice(at)
  const lead = before && !/\s$/.test(before) ? " " : ""
  const trail = after && !/^[\s.,!?;:]/.test(after) ? " " : ""
  const head = `${before}${lead}${spoken}`
  return { text: `${head}${trail}${after}`, caret: head.length }
}

/** The words of `spoken` after its first `count`. */
export function wordsAfter(spoken: string, count: number): string {
  return spoken.split(/\s+/).filter(Boolean).slice(count).join(" ")
}

const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length

export type VoiceInput = {
  supported: boolean
  recording: boolean
  /** Stopped, and the last words are still being written. */
  finishing: boolean
  error: VoiceError | null
  wave: number[]
  /** Opens the mic, from a press on the mic button only: one the app asks for by itself (`quiet`) is refused. */
  start: (options?: { quiet?: boolean }) => Promise<void>
  /**
   * Stops and keeps the words; resolves with the input's text once the last words are in: at most POLISH_TIMEOUT_MS,
   * after which the browser's words for what is left stand in, or SERVER_ONLY_TIMEOUT_MS without the browser's words,
   * whose late words then still go in the box.
   */
  stop: (options?: { now?: boolean }) => Promise<string>
  /** Stops listening and leaves the input alone. */
  takeOver: () => void
  /** Stops listening and puts the input back as it was before the mic opened: nothing said goes in. */
  cancel: () => void
  /** The box's words were sent: words the server returns late for the last dictation are dropped, not put in the next message. */
  sent: () => void
}

/**
 * Voice dictation into Ask AI's input. The browser's live words go in the box as they are heard; each phrase is then
 * rewritten by the server's speech model in the same place, so the person can click, type, move the caret or add an image
 * while it listens. Where the server cannot be reached the browser's words are written instead, and where the browser
 * has no speech service the recording alone is written. A spoken "yes" while an action card shows confirms that card.
 */
export function useVoiceInput({
  value,
  onChange,
  inputRef,
}: {
  value: string
  onChange: (text: string) => void
  /** The input the words go in: they go where its caret is. */
  inputRef?: RefObject<HTMLTextAreaElement | null>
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
  const inputRefRef = useRef(inputRef)
  inputRefRef.current = inputRef
  const caretAfterWrite = useRef<number | null>(null)
  const session = useRef<{ stop: (now?: boolean) => Promise<string>; takeOver: () => void; cancel: () => void; back: () => void } | null>(null)
  /** The last dictation: once its words were sent, nothing it hears later goes in the box. */
  const lastDictation = useRef<{ sent: boolean } | null>(null)
  // The browser is asking for the mic: a second tap must not open another one.
  const opening = useRef(false)
  const mounted = useRef(true)

  // The caret goes after the words just written, where the next ones will go.
  useLayoutEffect(() => {
    const at = caretAfterWrite.current
    const el = inputRefRef.current?.current
    caretAfterWrite.current = null
    if (at === null || !el || el.value !== value) return
    el.setSelectionRange(at, at)
  }, [value])

  useEffect(() => {
    mounted.current = true
    setCapable(Boolean(navigator.mediaDevices?.getUserMedia) && (Boolean(speechRecognition()) || typeof MediaRecorder !== "undefined"))
    // Dictation left going by a page that is gone for good: its words come here, and its mic closes.
    const left = liveVoice()
    if (left && !session.current) {
      const words = left.end()
      if (words) onChangeRef.current(joinText(valueRef.current, words))
    }
    // The app keeps a page it left and shows it again: the words said meanwhile come back into the box.
    else session.current?.back()
    // Leaving the page does not stop the mic: the person looks something up and comes back to the words.
    return () => {
      mounted.current = false
    }
  }, [])

  // Esc while recording stops the mic and keeps the words.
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
    // Nothing is heard unasked: the mic never opens by itself, as for the answer to a card.
    if (options?.quiet || session.current || opening.current) return
    opening.current = true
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
    const draft = { sent: false }
    lastDictation.current = draft
    /** The box as it was when the mic opened: a cancel puts it back. */
    const before = valueRef.current
    /** Words written while the page was away: the next page picks them up (live.end). */
    let away = ""
    /** What this dictation wrote so far (its end only): each phrase goes to the server with it, to go on its sentence. */
    let dictated = ""
    /** The browser's words not written yet, where they show in the box: each phrase's written words replace them. */
    let shown: { at: number; chunk: string } | null = null
    /**
     * The words this dictation wrote, in one piece: on the stop the whole recording's words replace them. Broken once the
     * person typed inside or between them, or dictated somewhere else: the parts' words then stay.
     */
    let ours: { at: number; chunk: string } | null = null
    let oursBroken = false
    /** The whole recording's words went in: a part the server writes later is already in them. */
    let wholeWritten = false
    /** Parts whose words the person changed in the box: theirs now, so nothing written later replaces them. */
    const owned = new Set<number>()
    /** Where the person's caret is in `text`; null when the box on screen holds other text. */
    const caretIn = (text: string) => {
      const el = inputRefRef.current?.current
      // Words written a moment ago and not on screen yet: the next go right after them.
      return caretAfterWrite.current ?? (el && el.value === text ? (el.selectionEnd ?? text.length) : null)
    }
    const put = (text: string, caret: number) => {
      if (text === valueRef.current) return
      valueRef.current = text
      caretAfterWrite.current = caret
      onChangeRef.current(text)
    }
    /** Where `region`'s words are in `text` now (the person may have typed before them); -1 when they were changed. */
    const locate = (text: string, region: { at: number; chunk: string } | null) => {
      if (!region) return -1
      const { at, chunk } = region
      if (text.slice(at, at + chunk.length) === chunk) return at
      let found = -1
      for (let i = text.indexOf(chunk); i >= 0; i = text.indexOf(chunk, i + 1))
        if (found < 0 || Math.abs(i - at) < Math.abs(found - at)) found = i
      return found
    }
    const shownAt = (text: string) => locate(text, shown)
    /** The person changed the shown words: they keep them as typed. */
    const edited = () => {
      if (!shown || shownAt(valueRef.current) >= 0) return false
      shown = null
      inFlight.forEach((_, part) => owned.add(part))
      inFlight.clear()
      assigned = wordCount(spoken)
      wroteAny = true
      return true
    }
    /**
     * Puts `words` where the shown words were (or at the caret), the shown words taken out; written ones as a sentence.
     * `server`: the server wrote them, so one starting in lower case goes on the sentence before it (pauseMark).
     */
    const place = (words: string, written = false, server = false) => {
      const current = valueRef.current
      const caret = caretIn(current)
      const at = shownAt(current)
      const gone = at < 0 ? 0 : shown!.chunk.length
      const prior = written && ours ? locate(current, ours) : -1
      shown = null
      const text = at < 0 ? current : current.slice(0, at) + current.slice(at + gone)
      const where = at < 0 ? (caret ?? text.length) : at
      const joined = server ? pauseMark(text.slice(0, where), words) : null
      const cut = joined?.length ?? 0
      const base = joined ? text.slice(0, joined.at) + text.slice(joined.at + cut) : text
      const spot = where - cut
      const next = insertAtCaret(base, spot, written ? asSentence(words, base.slice(0, spot), document.documentElement.lang) : words)
      const added = next.text.length - text.length
      // The caret follows the words when it was on them; elsewhere it stays where the person put it.
      const mark = at < 0 ? where : at
      const after =
        caret === null || (caret >= mark && caret <= mark + gone)
          ? next.caret
          : caret > mark + gone
            ? caret - gone + added
            : joined && caret > joined.at
              ? caret - cut
              : caret
      put(next.text, after)
      const from = Math.min(spot, base.length)
      const length = next.text.length - base.length
      if (written && length > 0 && !oursBroken) {
        if (!ours) ours = { at: from, chunk: next.text.slice(from, from + length) }
        // The dictation's earlier words, unmoved (they are before the new ones), less the pause mark taken out of them.
        else if (prior >= 0 && prior + ours.chunk.length <= mark) {
          const end = prior + ours.chunk.length - (joined && joined.at >= prior && joined.at < prior + ours.chunk.length ? cut : 0)
          if (from >= end && !next.text.slice(end, from).trim()) ours = { at: prior, chunk: next.text.slice(prior, from + length) }
          else oursBroken = true
        } else oursBroken = true
      }
      return length > 0 ? { at: from, chunk: next.text.slice(from, from + length) } : null
    }
    /** Written words, where the browser's words for them showed. `server`: the server wrote them (not the browser's stand-in). */
    const insert = (words: string, server = false) => {
      if (!words.trim()) return
      // Kept as the box reads it: a phrase that goes on the sentence before it drops that sentence's mark here too.
      const mark = server ? pauseMark(dictated, words.trim()) : null
      const earlier = mark ? dictated.slice(0, mark.at) + dictated.slice(mark.at + mark.length) : dictated
      dictated = joinText(earlier, words.trim()).slice(-2 * MAX_VOICE_BEFORE)
      if (!mounted.current) {
        away = joinText(away, words.trim())
        return
      }
      if (edited()) return
      place(words, true, server)
    }
    /** The whole recording's words in place of the parts' words, where those are still the dictation's own, in one piece. */
    const putWhole = (full: string) => {
      if (!ours || oursBroken || !mounted.current || !full.trim()) return
      const current = valueRef.current
      const at = locate(current, ours)
      // Much shorter than the parts' words: it was cut short, and the parts' words stand.
      if (at < 0 || wordCount(full) * 2 < wordCount(ours.chunk)) return
      const end = at + ours.chunk.length
      // The spaces around the dictation's words stay.
      const lead = /^\s*/.exec(ours.chunk)![0]
      const trail = ours.chunk.trim() ? /\s*$/.exec(ours.chunk)![0] : ""
      const words = lead + asSentence(full.trim(), current.slice(0, at) + lead, document.documentElement.lang) + trail
      const caret = caretIn(current)
      const after = caret === null || (caret > at && caret <= end) ? at + words.length : caret > end ? caret + words.length - ours.chunk.length : caret
      put(current.slice(0, at) + words + current.slice(end), after)
      ours = { at, chunk: words }
      wholeWritten = true
    }
    /** A yes or no acts only in front of the person: said in another tab or on another page, it is just words. */
    const inView = () => mounted.current && document.visibilityState !== "hidden"
    const answersCard = (text: string) => inView() && hasPendingProposal() && Boolean(yesNoAnswer(text, undefined, pendingCardAction()))
    let done: (text: string) => void = () => {}
    const ended = new Promise<string>((resolve) => (done = resolve))
    /** `kept`: the words stay (Stop, Send, silence). `dropped`: the box is left as it is. */
    let over: "kept" | "dropped" | null = null
    let settled = false
    /** Everything the browser heard this time (merged across its sessions). */
    let spoken = ""
    /** How many of those words are written, or waiting for the server in a part. */
    let assigned = 0
    /** The browser's words of each part the server is writing, in order. */
    const inFlight = new Map<number, string>()
    /** Parts whose browser words went in when a stop stopped waiting: the server's words for them come too late. */
    const stoodIn = new Set<number>()
    let wroteAny = false
    let failed: VoiceError | null = null
    let lastHeard = Date.now()
    let answerTimer: ReturnType<typeof setTimeout> | undefined
    let reopenTimer: ReturnType<typeof setTimeout> | undefined
    let tape: Tape | null = null
    let recognition: Recognition | null = null
    /** No words came from the browser or the server: silence, or the failure that stopped them. */
    const noWords = () => {
      if (!wroteAny && lastDictation.current === draft && !draft.sent) setError(failed ?? "silent")
    }

    const unwritten = () => wordsAfter(spoken, assigned)
    /** The browser's words not written yet go in the box as they are heard. */
    const showHeard = () => {
      if (!mounted.current || edited()) return
      const words = [...inFlight.values(), unwritten()].filter(Boolean).join(" ")
      if (words) shown = place(words)
      else if (shown) place("")
    }

    const Speech = speechServiceDown ? null : speechRecognition()
    /** The browser's live words are coming in. It can stop mid-way (no speech service): the server's are then the only ones. */
    let browserLive = Boolean(Speech)
    const stopLevel = listenLevel(mic, (level) => {
      // Stopped: the wave holds still while the last words are written.
      if (!over) setWave((prev) => [...prev.slice(-(WAVE_SAMPLES - 1)), level])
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
      // What still shows in the box stays there as the person's own words.
      shown = null
      session.current = null
      // Stopped while the person is on another page: the words said there wait for the box.
      if (!mounted.current && away) {
        const words = away
        away = ""
        setLiveVoice({
          end: () => {
            setLiveVoice(null)
            return words
          },
        })
      }
      done(text)
    }
    /** The whole reply was a yes or no to the pending card: it answers the card, and the box is left as it was. */
    const answerCard = (text: string) => {
      tape?.drop()
      if (!answerPendingProposal(text)) return false
      if (shown && mounted.current) place("")
      // No card took it (it never showed): the words come back to the box instead of being lost.
      void proposalAnswerTaken().then((taken) => {
        if (!taken) insert(text)
      })
      release("")
      return true
    }
    /** Everything has stopped listening: what is still unwritten goes in, from the server or the browser. */
    const settle = async () => {
      if (over === "dropped") return release(valueRef.current)
      const said = spoken
      /** The server is still writing after the wait: its words go in as they come, and only none coming is silence. */
      let writing: Promise<void> | null = null
      // Nothing written yet and the whole of it a yes or no: it answers the card.
      if (!wroteAny && said && answersCard(said) && answerCard(said)) return
      /** The whole recording's words: what goes in the box in the end, so no pause splits a sentence. */
      let whole: Promise<string | null> | null = null
      let timeUp: Promise<null> = Promise.resolve(null)
      if (tape) {
        const last = tape.stop()
        whole = tape.whole()
        closeMic()
        // With words from the browser a late part has a stand-in; without any, the server's are the only ones.
        const standIn = browserLive && Boolean(said.trim())
        timeUp = new Promise<null>((resolve) => setTimeout(() => resolve(null), standIn ? POLISH_TIMEOUT_MS : SERVER_ONLY_TIMEOUT_MS))
        const result = await Promise.race([last, timeUp])
        // The server's words of the last part answered the card meanwhile.
        if (settled) return
        const failedAlone = (written: { failed: boolean }) => {
          if (written.failed && !browserLive && !wroteAny) failed = "failed"
        }
        if (result) failedAlone(result)
        else writing = last.then(failedAlone)
      }
      // Parts the server did not write in time: the browser's words for them stand in, in order.
      for (const part of inFlight.keys()) stoodIn.add(part)
      const rest = [...inFlight.values(), unwritten()].filter(Boolean).join(" ")
      inFlight.clear()
      assigned = wordCount(spoken)
      if (rest) insert(rest)
      if (!rest) {
        if (writing) void writing.then(noWords)
        else noWords()
      }
      // Within the same wait; none in time, or none at all (too long, one part, failed): the parts' words stand.
      if (whole) {
        const full = await Promise.race([whole, timeUp])
        if (settled) return
        if (full) putWhole(full)
      }
      release(valueRef.current)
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
        const words = joinText(away, [...inFlight.values(), unwritten()].filter(Boolean).join(" "))
        session.current?.takeOver()
        return words
      },
    }
    session.current = {
      stop: () => {
        if (!over) {
          over = "kept"
          clearTimeout(answerTimer)
          clearTimeout(reopenTimer)
          setFinishing(true)
          stopListening()
        }
        return ended
      },
      back: () => {
        if (!mounted.current) return
        const words = away
        away = ""
        // Already in `dictated` (insert kept them while the page was away).
        if (words && !edited()) place(words, true)
        showHeard()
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
      cancel: () => {
        if (settled) return
        // Late words from the server are dropped too (onPart checks `over`).
        over = "dropped"
        away = ""
        const engine = recognition
        recognition = null
        if (engine) {
          engine.onend = null
          ;(engine.abort ?? engine.stop).call(engine)
        }
        tape?.drop()
        inFlight.clear()
        if (mounted.current) put(before, before.length)
        release(before)
      },
    }
    setWave([])
    setRecording(true)
    setLiveVoice(live)
    // Unplugged while recording: it stops as if Stop was pressed, and the words so far stay.
    mic.getTracks().forEach((track) => track.addEventListener?.("ended", () => void session.current?.stop()))

    // The browser's words go in at once, but it mishears names and drops words: each phrase of the recording is
    // rewritten by the server's speech model.
    if (typeof MediaRecorder !== "undefined" && (!Speech || askAIBackendClient())) {
      const dictation = dictationId()
      /** When each part ended: a yes in it acts only if nothing was said after it. */
      const cutAt = new Map<number, number>()
      try {
        tape = recordTape(mic, {
          // The earlier parts still being written count with their browser words.
          transcribe: (part, number) =>
            serverTranscript(part, dictation, joinText(dictated, [...inFlight].filter(([earlier]) => earlier < number).map(([, words]) => words).join(" "))),
          // The whole dictation at once, for its final words; the parts' words show while it records.
          transcribeWhole: (recording) => serverTranscript(recording, dictation, "", true),
          measured: stopLevel !== null,
          softCuts: () => !browserLive,
          eager: () => !wroteAny && inFlight.size === 0 && inView() && hasPendingProposal(),
          // The browser's words so far belong to the part that just ended.
          onCut: (part) => {
            cutAt.set(part, Date.now())
            const words = unwritten()
            assigned = wordCount(spoken)
            if (words) inFlight.set(part, words)
            showHeard()
          },
          onPart: (part, text) => {
            const heard = inFlight.get(part) ?? ""
            const ended = cutAt.get(part) ?? 0
            inFlight.delete(part)
            cutAt.delete(part)
            if (owned.delete(part) || over === "dropped") return
            // Written after the stop gave up waiting, with no browser words standing in: they still go in the box,
            // unless the box was sent meanwhile.
            if (settled) {
              if (stoodIn.has(part) || !text || draft.sent || wholeWritten) return
              // Words came after all: no "No speech".
              wroteAny = true
              if (lastDictation.current === draft) setError(null)
              return insert(text, true)
            }
            // The server's words alone are a yes or no to the card (the browser may have none): it answers the card.
            if (text && !wroteAny && inFlight.size === 0 && (over || lastHeard <= ended) && answersCard(text) && answerCard(text)) return
            // The server could not write it, or heard nothing where the browser heard words: the browser's words go in.
            const words = text || heard
            if (words) {
              wroteAny = true
              lastHeard = Date.now()
              insert(words, Boolean(text))
            }
            showHeard()
          },
        })
      } catch {
        tape = null
      }
    }
    if (!Speech) {
      if (!tape) {
        failed = "failed"
        over = "kept"
        void settle()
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
      // Words the person changed in the box stay theirs; only what is heard next goes in.
      edited()
      spoken = mergeSpoken(earlier, transcriptOf(event.results, engine.lang))
      lastHeard = Date.now()
      shortSessions = 0
      tape?.heard()
      const final = Boolean(event.results[event.results.length - 1]?.isFinal)
      clearTimeout(answerTimer)
      // A spoken yes or no to the pending card acts on its own (no Stop, no Send) once nothing more is said.
      if (final && !wroteAny && inFlight.size === 0 && answersCard(spoken)) {
        showHeard()
        answerTimer = setTimeout(() => void session.current?.stop(), ANSWER_SETTLE_MS)
        return
      }
      // A phrase ended: the server writes it while the next one is recorded. With no server the browser's own words go in.
      if (final) {
        if (tape) tape.cut(MIN_PART_MS)
        else {
          const words = unwritten()
          assigned = wordCount(spoken)
          if (words) {
            wroteAny = true
            insert(words)
          }
        }
      }
      // Never sent by itself: a pause cut people off mid-sentence. Send is always the user's.
      showHeard()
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
      browserLive = false
      lastHeard = Date.now()
      // The recording goes on, so the mic works: the browser's own failure is not the person's.
      if (tape) {
        failed = null
        return
      }
      over = "kept"
      void settle()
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
  const cancel = useCallback(() => session.current?.cancel(), [])
  const sent = useCallback(() => {
    if (lastDictation.current) lastDictation.current.sent = true
    // The last dictation's error was about that question, not the next.
    setError(null)
  }, [])
  return { supported, recording, finishing, error, wave, start, stop, takeOver, cancel, sent }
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

type Translate = (text: string) => string

/** A mic error's 2-word label. */
export function voiceErrorLabel(t: Translate, error: VoiceError | null): string | null {
  return error === "blocked" ? t("Mic blocked") : error === "silent" ? t("No speech") : error === "failed" ? t("Voice failed") : null
}

/**
 * The idle mic button, on the right where Send goes while the input is empty; an error shows as its 2-word label. On the
 * one-line input (`iconOnly`) the error is the crossed mic alone and its label goes in the empty input, so the box never grows for it.
 */
export function AskAIVoiceButton({ voice, disabled, iconOnly = false }: { voice: VoiceInput; disabled?: boolean; iconOnly?: boolean }) {
  const { t } = useTranslation()
  if (!voice.supported) return null
  const { error } = voice
  const errorLabel = voiceErrorLabel(t, error)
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
        errorLabel ? "text-xs font-medium text-danger hover:bg-muted" : "text-muted-foreground hover:bg-muted hover:text-foreground",
        errorLabel && !iconOnly && "w-auto px-3",
      )}
    >
      {error ? <MicOff className={ICON} /> : <Mic className={ICON} />}
      {errorLabel && !iconOnly ? <span>{errorLabel}</span> : null}
    </button>
    </>
  )
}

/**
 * While recording, the input's one row: ✕ where the + was, the wave, and the stop circle. The words are written in the
 * box, which stays out of sight until the stop: they come in then (AskAIRevealedWords).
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
      <button
        type="button"
        aria-label={t("Cancel")}
        title={t("Cancel")}
        data-testid="ask-ai-voice-cancel"
        disabled={voice.finishing}
        onClick={() => voice.cancel()}
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-foreground transition hover:bg-muted disabled:opacity-40"
      >
        <X aria-hidden className="size-[18px]" strokeWidth={1.75} />
      </button>
      <div
        aria-hidden
        data-testid="ask-ai-voice-wave"
        className="flex h-9 min-w-0 flex-1 items-center justify-end gap-[2px] overflow-hidden px-2 text-foreground/25"
      >
        {bars.map((level, i) => (
          <span
            key={i}
            className="w-[2px] shrink-0 rounded-full bg-current"
            style={{ height: `${waveBarHeight(level)}px`, opacity: level < SILENCE ? 0.6 : 1 }}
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
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-background text-foreground transition hover:bg-muted"
      >
        {voice.finishing ? <LoaderCircle aria-hidden className="size-4 animate-spin text-muted-foreground" /> : <Square className="size-3 fill-current" />}
      </button>
    </>
  )
}

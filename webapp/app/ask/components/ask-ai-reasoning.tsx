"use client"

import { useEffect, useState } from "react"
import { ChevronRight, LoaderCircle } from "lucide-react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { LazyAskAIMarkdown } from "./ask-ai-lazy"

/** The model's own summary of how it worked the answer out, and how long it thought: saved with the answer, so it reads the same after a reload. */
export type AskAIReasoning = { text: string; ms?: number; thinking: boolean }

/** The reasoning a message's parts hold (the agent saves them beside its words), or null when the model wrote none. */
export function reasoningFromParts(parts: unknown, ms?: number): AskAIReasoning | null {
  if (!Array.isArray(parts)) return null
  const reasoning = parts.filter(
    (part): part is { type: "reasoning"; text: string; state?: string } =>
      Boolean(part) && typeof part === "object" && (part as { type?: unknown }).type === "reasoning" && typeof (part as { text?: unknown }).text === "string",
  )
  const text = reasoning.map((part) => part.text.trim()).filter(Boolean).join("\n\n")
  if (!text) return null
  const answering = parts.some((part) => {
    const type = (part as { type?: unknown } | null)?.type
    return type === "text" ? Boolean((part as { text?: unknown }).text) : typeof type === "string" && type.startsWith("tool-")
  })
  const thinking = !answering && reasoning.some((part) => part.state === "streaming")
  return { text, thinking, ...(typeof ms === "number" && Number.isFinite(ms) && ms > 0 ? { ms } : {}) }
}

export function thoughtLabel(t: (key: string) => string, ms: number | undefined): string {
  if (ms === undefined) return t("Thought for a few seconds")
  return t("Thought for {seconds} s").replace("{seconds}", String(Math.max(1, Math.round(ms / 1000))))
}

/** A folded row above the answer ("Thought for 6 s") that opens to the short summary of how it was worked out. */
export function AskAIReasoningRow({ reasoning, streaming }: { reasoning: AskAIReasoning; streaming: boolean }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  // While it still thinks, the seconds count up on this page; once saved, the server's own time is shown.
  const [startedAt] = useState(() => Date.now())
  const [now, setNow] = useState(startedAt)
  const [liveMs, setLiveMs] = useState<number | undefined>(undefined)
  const thinking = streaming && reasoning.thinking
  useEffect(() => {
    if (!thinking) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [thinking])
  useEffect(() => {
    if (!thinking && streaming && liveMs === undefined) setLiveMs(Date.now() - startedAt)
  }, [thinking, streaming, liveMs, startedAt])
  const title = thinking
    ? `${t("Thinking…")} ${Math.max(0, Math.round((now - startedAt) / 1000))}s`
    : thoughtLabel(t, reasoning.ms ?? liveMs)
  return (
    <div data-testid="ask-ai-reasoning" className="text-[14px] leading-5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="inline-flex max-w-full items-center gap-1.5 py-0.5 text-left text-muted-foreground transition-colors hover:text-foreground"
      >
        {thinking ? <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin text-brand" /> : null}
        <span className="min-w-0 truncate tabular-nums">{title}</span>
        <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 transition-transform duration-200 rtl:-scale-x-100", open && "rotate-90 rtl:-rotate-90")} />
      </button>
      <div className={cn("grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
        <div className="ml-1.5 min-h-0 overflow-hidden border-l border-border/70 pl-3 text-muted-foreground" data-testid="ask-ai-reasoning-text">
          {open ? (
            <div className="py-1.5 text-[14px] leading-[22px] [&_strong]:font-medium [&_strong]:text-foreground">
              <LazyAskAIMarkdown text={reasoning.text} />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

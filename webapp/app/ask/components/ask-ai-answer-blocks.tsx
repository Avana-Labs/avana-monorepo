"use client"

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { ArrowUpRight, TriangleAlert } from "lucide-react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { AskCardIcons, marketIcons } from "./ask-ai-card"

/** A source an answer can cite: the Sources list's row and the number its passages carried. */
export type AskAICitedSource = { domain: string; title: string; locator?: string; url?: string; n?: number }

/** What a reply's blocks need from the message they sit in: its numbered sources and, on the latest answer, a way to send a picked option. */
export const AskAIAnswerContext = createContext<{ sources: readonly AskAICitedSource[]; onPick?: (text: string) => void }>({ sources: [] })

/** The answer blocks a reply writes as fenced blocks (agentInstructions.ts "Answer blocks"). */
export const ASK_AI_BLOCKS = ["options", "steps", "warning"] as const
export type AskAIBlockKind = (typeof ASK_AI_BLOCKS)[number]
export const isAskAIBlock = (name: string | undefined): name is AskAIBlockKind => (ASK_AI_BLOCKS as readonly string[]).includes(name ?? "")

/** A block's lines, each one item: no empty lines, no list marks or numbers the model added anyway. */
export function blockLines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*+•]|\d{1,2}[.)])\s+/, "").trim())
    .filter(Boolean)
}

/** One citation ("[1]", "[1, 2]") or several side by side ("[1][2]"), never a link's text ("[1](…)"). */
const CITATION = /(?:\[\d{1,2}(?:\s*,\s*\d{1,2})*\](?!\())+/g
const FENCED = /(^```[\s\S]*?^```)/m

/** "[1]", "[1, 2]" and "[1][2]" in a reply become one link the markdown draws as a citation pill ("#cite-1-2"); code is left alone. */
export function withCitationLinks(text: string): string {
  if (!text.includes("[")) return text
  return text
    .split(FENCED)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part.replace(CITATION, (whole) => {
            const numbers = [...new Set(whole.match(/\d{1,2}/g) ?? [])]
            return `[${numbers.join(", ")}](#cite-${numbers.join("-")})`
          }),
    )
    .join("")
}

/** The numbers a citation link stands for, or null for any other link. */
export function citationNumbers(href: string | undefined): number[] | null {
  const match = /^#cite-(\d{1,2}(?:-\d{1,2})*)$/.exec(href ?? "")
  return match ? match[1]!.split("-").map(Number) : null
}

/** A source's site as a citation pill names it: its address without "www.", and Avana's own reads by the app's name. */
export const citationSiteName = (domain: string): string => {
  const site = domain.trim().replace(/^www\./i, "")
  return /^(?:app\.)?avana(?:\.cc)?$/i.test(site) ? "Avana" : site
}

/**
 * A small pill inside a sentence naming the site behind the claim, "+1" when it rests on more than one: it opens the
 * exact sources. Before the answer is saved it holds the numbers alone.
 */
export function AskAICitationChip({ numbers }: { numbers: number[] }) {
  const { t } = useTranslation()
  const { sources: all } = useContext(AskAIAnswerContext)
  const sources = numbers.flatMap((n) => all.filter((entry) => entry.n === n))
  const source = sources[0]
  const [open, setOpen] = useState(false)
  // Near the column's far edge the card opens toward the text instead, so it is never cut off.
  const [alignEnd, setAlignEnd] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  const toggle = () => {
    const chip = ref.current?.getBoundingClientRect()
    const column = ref.current?.closest("p, li, td, div")?.getBoundingClientRect()
    if (chip && column) setAlignEnd(document.dir === "rtl" ? chip.right - 256 < column.left : chip.left + 256 > column.right)
    setOpen(!open)
  }
  useEffect(() => {
    if (!open) return
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return
        // Esc closes the card only, not the Ask AI page behind it.
        event.preventDefault()
        setOpen(false)
      } else if (!ref.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener("pointerdown", close)
    document.addEventListener("keydown", close)
    return () => {
      document.removeEventListener("pointerdown", close)
      document.removeEventListener("keydown", close)
    }
  }, [open])
  const pill =
    "mx-0.5 inline-flex h-5 max-w-[12rem] items-center gap-1 rounded-full bg-[#f3f3f3] px-1.5 align-[1px] text-[12px] font-normal leading-4 text-muted-foreground dark:bg-muted"
  const label = t("Source {n}").replace("{n}", numbers.join(", "))
  if (!source)
    return (
      <span className={cn(pill, "tabular-nums")} data-testid="ask-ai-citation">
        {numbers.join(", ")}
      </span>
    )
  const more = sources.length - 1
  return (
    <span ref={ref} className="relative inline-block">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={toggle}
        className={cn(pill, "transition-colors hover:bg-hover hover:text-foreground", open && "bg-hover text-foreground")}
        data-testid="ask-ai-citation"
      >
        <span className="truncate">{citationSiteName(source.domain)}</span>
        {more > 0 ? <span className="shrink-0 tabular-nums">+{more}</span> : null}
      </button>
      {open ? (
        <span
          role="dialog"
          aria-label={source.title}
          className={cn(
            "absolute top-full z-30 mt-1.5 flex w-64 max-w-[80vw] flex-col gap-3 rounded-radius-xl border border-border bg-popover p-3 text-start text-[13px] leading-5 text-popover-foreground shadow-md",
            alignEnd ? "end-0" : "start-0",
          )}
          data-testid="ask-ai-citation-source"
        >
          {sources.map((entry, index) => (
            <span key={`${entry.n}-${index}`} className="flex flex-col gap-1">
              <span className="truncate text-[12px] text-muted-foreground">{entry.domain}</span>
              <span className="line-clamp-2 font-medium">{entry.title}</span>
              {entry.locator ? <span className="truncate text-[12px] text-muted-foreground">{entry.locator}</span> : null}
              {entry.url ? (
                <a href={entry.url} target="_blank" rel="noopener noreferrer" className="mt-0.5 inline-flex items-center gap-1 self-start text-[12px] text-foreground underline-offset-2 hover:underline">
                  {t("Open source")}
                  <ArrowUpRight className="size-3" aria-hidden />
                </a>
              ) : null}
            </span>
          ))}
        </span>
      ) : null}
    </span>
  )
}

/** "Which did you mean?": the options the answer offers, as taps that send the chosen one. Only the latest answer's can be tapped. */
function OptionsBlock({ lines, inline }: { lines: string[]; inline: (text: string) => ReactNode }) {
  const { t } = useTranslation()
  const { onPick } = useContext(AskAIAnswerContext)
  return (
    <div role="group" dir="auto" aria-label={t("Which did you mean?")} className="flex flex-wrap gap-2" data-testid="ask-ai-options">
      {lines.map((line) => {
        const plain = line.replace(/\*\*|__|`/g, "")
        return (
          <button
            key={line}
            type="button"
            disabled={!onPick}
            onClick={() => onPick?.(plain)}
            className="inline-flex h-9 max-w-full items-center gap-2 rounded-full border border-border pe-3.5 ps-2.5 text-[13px] font-medium text-foreground transition-colors hover:bg-hover disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent"
          >
            <span className="flex shrink-0 scale-75 empty:hidden">
              <AskCardIcons symbols={marketIcons(plain)} hug />
            </span>
            <span className="truncate">{inline(line)}</span>
          </button>
        )
      })}
    </div>
  )
}

/** A how-to: a numbered list, drawn as the answer's other lists are, one line a step with a little room between. */
function StepsBlock({ lines, inline }: { lines: string[]; inline: (text: string) => ReactNode }) {
  return (
    // dir="auto": an Arabic or Hebrew how-to reads right to left, its numbers on the right.
    <ol dir="auto" className="[&>li+li]:!mt-2" data-testid="ask-ai-steps">
      {lines.map((line, index) => (
        <li key={`${index}-${line}`} dir="auto" data-testid="ask-ai-step">
          {inline(line)}
        </li>
      ))}
    </ol>
  )
}

/** One caution that matters before acting, highlighted. */
function WarningBlock({ lines, inline }: { lines: string[]; inline: (text: string) => ReactNode }) {
  const { t } = useTranslation()
  return (
    <div role="note" dir="auto" aria-label={t("Warning")} className="flex items-start gap-2.5 rounded-radius-xl border border-warning/40 bg-warning/10 px-3.5 py-3 text-[14px] leading-[22px]" data-testid="ask-ai-warning">
      <TriangleAlert className="mt-[3px] size-4 shrink-0 text-warning" aria-hidden />
      <div className="min-w-0">{lines.map((line, index) => <p key={index} dir="auto" className="!my-0">{inline(line)}</p>)}</div>
    </div>
  )
}

export function AskAIAnswerBlock({ kind, text, inline }: { kind: AskAIBlockKind; text: string; inline: (text: string) => ReactNode }) {
  const lines = blockLines(text)
  if (!lines.length) return null
  if (kind === "options") return <OptionsBlock lines={lines} inline={inline} />
  if (kind === "steps") return <StepsBlock lines={lines} inline={inline} />
  return <WarningBlock lines={lines} inline={inline} />
}

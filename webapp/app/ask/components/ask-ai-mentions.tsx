"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import { X } from "lucide-react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { AskAIMention } from "@/convex/lib/askAI/mentions"
import { cn } from "@/lib/utils"
import { AskCardIcons, marketIcons } from "./ask-ai-card"

export type { AskAIMention }

/** What "@" can offer: the chat page fills it from the positions it already reads and the network's market rows. */
export type AskAIMentionSource = {
  positions: () => unknown
  markets: () => Promise<readonly unknown[]>
}

let source: AskAIMentionSource | null = null
export function setAskAIMentionSource(next: AskAIMentionSource | null) {
  source = next
}

// The references picked for the message being written: shown under the input, sent with it, then cleared.
let picked: AskAIMention[] = []
const listeners = new Set<() => void>()
const changed = (next: AskAIMention[]) => {
  picked = next
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
const same = (a: AskAIMention, b: AskAIMention) => a.kind === b.kind && (a.id ?? a.label) === (b.id ?? b.label)

export function addAskAIMention(mention: AskAIMention) {
  if (!picked.some((entry) => same(entry, mention))) changed([...picked, mention])
}
export function removeAskAIMention(mention: AskAIMention) {
  changed(picked.filter((entry) => !same(entry, mention)))
}
// The references this tab has sent: their "@name" in a sent question reads as the input's chip did.
const sentLabels = new Set<string>()

/** The picked references for a message being sent: they go with it and leave the input. */
export function takeAskAIMentions(): AskAIMention[] {
  const taken = picked
  for (const mention of taken) sentLabels.add(mention.label)
  if (taken.length) changed([])
  return taken
}

/** A sent question cut into its words and the "@name" references it sent, longest name first. */
export function mentionPieces(value: string): { text: string; mention: boolean }[] {
  if (!value.includes("@") || sentLabels.size === 0) return [{ text: value, mention: false }]
  const names = [...sentLabels].sort((a, b) => b.length - a.length).map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  return value
    .split(new RegExp(`(@(?:${names.join("|")}))(?![\\p{L}\\p{N}])`, "u"))
    .filter(Boolean)
    .map((text) => ({ text, mention: text.startsWith("@") && sentLabels.has(text.slice(1)) }))
}

export function useAskAIMentions(): readonly AskAIMention[] {
  return useSyncExternalStore(subscribe, () => picked, () => picked)
}

const asObject = (value: unknown): Record<string, unknown> => (value && typeof value === "object" ? (value as Record<string, unknown>) : {})
const rows = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map(asObject) : [])
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "")

/** Everything "@" can name: everything the person holds (wallet tokens and LPs, Earn, Borrow, Leverage, Umbrella), the network's markets and the tokens in all of them. */
export function mentionCandidates(positions: unknown, markets: readonly unknown[]): AskAIMention[] {
  const snapshot = asObject(positions)
  const found: AskAIMention[] = []
  const add = (mention: AskAIMention) => {
    if (mention.label && !/^\S+ $/.test(mention.label) && !found.some((entry) => same(entry, mention))) found.push(mention)
  }
  // The wallet's own tokens and LPs, by their names as the Wallet tab shows them.
  for (const row of rows(snapshot.wallet)) add({ kind: "position", label: text(row.symbol), id: `wallet:${text(row.symbol)}` })
  for (const row of rows(snapshot.walletLps)) add({ kind: "position", label: text(row.pair), id: `lp:${text(row.marketId) || text(row.pair)}` })
  for (const row of rows(snapshot.lend)) add({ kind: "position", label: `Earn ${text(row.symbol)}`, id: `earn:${text(row.symbol)}` })
  for (const row of rows(snapshot.borrow)) add({ kind: "position", label: `Borrow ${text(row.pair)}`, id: `borrow:${text(row.marketId) || text(row.pair)}` })
  for (const row of rows(snapshot.loops)) add({ kind: "position", label: `Leverage ${text(row.pair)}`, id: `leverage:${text(row.marketId) || text(row.pair)}` })
  for (const row of rows(snapshot.umbrella)) add({ kind: "position", label: `Umbrella ${text(row.symbol)}`, id: `umbrella:${text(row.symbol)}` })
  const product: Record<string, string> = { borrow: "Borrow", earn: "Earn", loop: "Leverage", umbrella: "Umbrella" }
  for (const row of markets.map(asObject)) {
    const name = text(row.name)
    if (!name) continue
    const where = text(row.spoke)
    const named = product[text(row.kind)] ? `${product[text(row.kind)]} ${name}` : name
    add({ kind: "market", label: where ? `${named} · ${where}` : named, id: text(row.path) || `${text(row.kind)}:${text(row.slug) || name}` })
  }
  const symbols = [
    ...rows(snapshot.wallet).map((row) => text(row.symbol)),
    ...found.flatMap((mention) => mention.label.replace(MENTION_PRODUCT, "").split("·")[0]!.split("/")),
  ]
    .map((symbol) => symbol.trim().split(/\s+/)[0] ?? "")
    .filter((symbol) => /^[A-Za-z][A-Za-z0-9.]{1,11}$/.test(symbol))
  // A token the wallet holds is listed once, as the holding.
  for (const symbol of symbols) if (!found.some((mention) => mention.kind === "position" && mention.label === symbol)) add({ kind: "token", label: symbol, id: symbol })
  return found
}

/** The candidates a typed "@query" matches, the person's positions first. */
export function matchMentions(candidates: readonly AskAIMention[], query: string): AskAIMention[] {
  const wanted = query.trim().toLowerCase().replace(/\s+/g, " ")
  const order = { position: 0, market: 1, token: 2 } as const
  return candidates
    .filter((mention) => !wanted || mention.label.toLowerCase().replace(/\s*\/\s*/g, "/").includes(wanted.replace(/\s*\/\s*/g, "/")))
    .sort((a, b) => order[a.kind] - order[b.kind])
}

/** What the "@" list shows: every holding that matches, then the first markets and tokens. */
export function shownMentions(matched: readonly AskAIMention[], others = 8): AskAIMention[] {
  const held = matched.filter((mention) => mention.kind === "position")
  return [...held, ...matched.filter((mention) => mention.kind !== "position").slice(0, Math.max(0, others - held.length))]
}

const MENTION_PRODUCT = /^(?:Earn|Borrow|Leverage|Umbrella) /

/** A reference's token icons: its name's tokens, or those after its "·" ("Stable Loop · USDC / USDT"). */
export function mentionIcons(mention: AskAIMention): string[] {
  const name = mention.label.replace(MENTION_PRODUCT, "")
  for (const part of name.split("·")) {
    const icons = marketIcons(part)
    if (icons.length) return icons
  }
  return []
}

/** The "@query" the caret stands at the end of, or null. */
export function mentionQueryAt(value: string, caret: number): { start: number; query: string } | null {
  const match = /(^|\s)@([^\s@]{0,30})$/.exec(value.slice(0, caret))
  return match ? { start: caret - match[2]!.length - 1, query: match[2]! } : null
}

/** The network's market rows, read at most once a minute however often "@" opens. */
let marketsRead: { at: number; rows: Promise<readonly unknown[]> } | null = null
const MARKETS_FRESH_MS = 60_000

/** The candidates "@" offers, read each time the picker opens: the positions as they stand, the markets as last read. */
export function useMentionCandidates(open: boolean): AskAIMention[] {
  const [candidates, setCandidates] = useState<AskAIMention[]>([])
  useEffect(() => {
    if (!open || !source) return
    const from = source
    let here = true
    setCandidates(mentionCandidates(from.positions(), []))
    if (!marketsRead || Date.now() - marketsRead.at > MARKETS_FRESH_MS) marketsRead = { at: Date.now(), rows: from.markets().catch(() => []) }
    void marketsRead.rows.then((markets) => here && setCandidates(mentionCandidates(from.positions(), markets)))
    return () => {
      here = false
    }
  }, [open])
  return candidates
}

const KIND_LABEL = { position: "Your positions", market: "Markets", token: "Tokens" } as const

/** The list "@" opens above the input: positions, markets and tokens, picked by tap or with the arrow keys and Enter. */
export function AskAIMentionPicker({
  options,
  active,
  onPick,
  onHover,
}: {
  options: readonly AskAIMention[]
  active: number
  onPick: (mention: AskAIMention) => void
  onHover: (index: number) => void
}) {
  const { t } = useTranslation()
  return (
    <div
      role="listbox"
      aria-label={t("Pick a market, token or position")}
      className="absolute inset-x-0 bottom-full z-30 mb-2 max-h-64 overflow-y-auto rounded-radius-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-md"
      data-testid="ask-ai-mention-picker"
    >
      {options.length === 0 ? (
        <p className="px-2.5 py-2 text-[13px] text-muted-foreground">{t("No matches")}</p>
      ) : (
        options.map((mention, index) => (
          <div key={`${mention.kind}:${mention.id ?? mention.label}`}>
            {index === 0 || options[index - 1]!.kind !== mention.kind ? (
              <p className="px-2.5 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground first:pt-1">{t(KIND_LABEL[mention.kind])}</p>
            ) : null}
            <button
              type="button"
              role="option"
              aria-selected={index === active}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => onHover(index)}
              onClick={() => onPick(mention)}
              className={cn("flex w-full min-w-0 items-center gap-2 rounded-radius-md px-2.5 py-1.5 text-left text-[14px] leading-5", index === active && "bg-hover")}
            >
              <span className="flex shrink-0 scale-75 empty:hidden">
                <AskCardIcons symbols={mentionIcons(mention)} />
              </span>
              <span className="min-w-0 truncate">{mention.label}</span>
            </button>
          </div>
        ))
      )}
    </div>
  )
}

/** The picked references under the input, beside the network, wallet and model: each one is removed with its ×. */
export function AskAIMentionChips({ className }: { className?: string }) {
  const { t } = useTranslation()
  const mentions = useAskAIMentions()
  if (!mentions.length) return null
  return (
    <span className={cn("flex min-w-0 flex-nowrap items-center gap-1 overflow-hidden", className)} data-testid="ask-ai-mention-chips">
      {mentions.map((mention) => (
        <span key={`${mention.kind}:${mention.id ?? mention.label}`} className="inline-flex h-5 max-w-[11rem] items-center gap-1 rounded-full bg-muted pe-1 ps-2 text-[11px] leading-4 text-foreground">
          <span className="min-w-0 truncate">@{mention.label}</span>
          <button
            type="button"
            aria-label={t("Remove {label}").replace("{label}", mention.label)}
            onClick={() => removeAskAIMention(mention)}
            className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
          >
            <X className="size-2.5" aria-hidden />
          </button>
        </span>
      ))}
    </span>
  )
}

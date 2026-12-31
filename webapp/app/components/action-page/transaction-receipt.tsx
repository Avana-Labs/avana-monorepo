"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { AlertCircle, CheckCircle2, ExternalLink, LoaderCircle } from "@/app/components/icons"
import type { ActionMetricRow } from "@/app/lib/action-system/contracts"
import { ActionCard, ActionInfoRow, ActionMetricsBlock } from "@/app/components/action-page/action-metrics"
import { ActionTokenIcon, ActionTokenPairIcon } from "@/app/components/action-page/action-token-icon"
import { DrawnCheck } from "@/app/components/motion/drawn-check"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"
import { formatDate } from "@/app/lib/format"
import { feeText } from "@/app/lib/action-system/wallet-flow"
import { orderPreviewRows } from "@/app/lib/action-system/preview-rows"
import { LongRows } from "@/app/components/action-page/long-rows"

/** The single receipt design, shared by the inline success stage and the standalone transaction permalink so there is exactly one "receipt" in the app. Token amounts stay in their own units. */
export type TransactionReceiptData = {
  statusLabel?: string
  /**
   * The status pill's color and icon, and the card's accent: a chain receipt can be pending or reverted, which a
   * green check would misstate. Defaults to confirmed.
   */
  tone?: "confirmed" | "pending" | "failed"
  title: string
  description?: string | null
  symbol: string
  pairSymbol?: string
  amountRowLabel?: string
  /** Token amount, already unit-formatted (e.g. "1000.00 USDC") — not currency-converted. Row hidden when absent. */
  amountLabel?: string
  amountUsd?: number | null
  rateLabel?: string | null
  rateValue?: string | null
  ratePremium?: string | null
  marketValue?: string | null
  quoteId?: string | null
  platformFeeUsd?: number | null
  platformFeeTokens?: string | null
  walletSends?: string | null
  walletReceives?: string | null
  networkCostLabel?: string | null
  block?: number | string | null
  dateMs?: number | null
  hash?: string | null
  /** Where the hash + explorer link point; omit to render the hash as plain text. */
  hashHref?: string | null
  /** External (new tab) vs in-app navigation for the hash link. */
  hashExternal?: boolean
  /** The block explorer's page for the hash, behind the Explorer button, when the hash itself links in-app. */
  explorerHref?: string | null
  explorerLabel?: string | null
  /** Extra plain result rows (minimum received, price impact, …) rendered below the receipt card. */
  metrics?: ActionMetricRow[]
  compact?: boolean
  /** Result rows the small receipt keeps, after the costs (Withdraw's Deposited, Market and interest earned; a health factor). */
  receiptRows?: Array<{ id: string; label: string; value: string }>
  animate?: boolean
}

/** Deterministic bar pattern derived from the hash so a receipt looks identical on revisit. */
function barcodeBars(hash: string) {
  const source = hash || "sim"
  const count = Math.min(60, source.length * 2)
  const bars: { width: number; height: number; on: boolean }[] = []
  for (let i = 0; i < count; i += 1) {
    const code = source.charCodeAt(i % source.length)
    bars.push({ width: (code % 3) + 1, height: 16 + ((code * (i + 1)) % 22), on: i % 4 !== 3 })
  }
  return bars
}

/** A transaction hash as every receipt shows it: 0x1234…abcd. */
export function shortReceiptHash(hash: string): string {
  if (/^0x[0-9a-fA-F]{9,}$/.test(hash)) return `${hash.slice(0, 6)}…${hash.slice(-4)}`
  if (/^0x[0-9a-fA-F]*$/.test(hash)) return hash
  let state = 0x811c9dc5
  let hex = ""
  for (let round = 0; hex.length < 16; round += 1) {
    for (const char of `${hash}:${round}`) state = Math.imul(state ^ char.charCodeAt(0), 0x01000193) >>> 0
    hex += state.toString(16).padStart(8, "0")
  }
  return `0x${hex.slice(0, 4)}…${hex.slice(-4)}`
}

function formatReceiptDate(ms: number) {
  return formatDate(ms, { dateStyle: "medium", timeStyle: "short" })
}

const TONES = {
  confirmed: {
    icon: CheckCircle2,
    accent: "border-t-brand",
    pill: "border-brand bg-brand text-white",
    glyph: "bg-brand text-white",
  },
  pending: {
    icon: LoaderCircle,
    accent: "border-t-amber-500/70",
    pill: "border-amber-500/30 bg-amber-500/10 text-amber-500",
    glyph: "bg-amber-500/10 text-amber-500",
  },
  failed: {
    icon: AlertCircle,
    accent: "border-t-rose-500/70",
    pill: "border-rose-500/30 bg-rose-500/10 text-rose-500",
    glyph: "bg-rose-500/10 text-rose-500",
  },
} as const

type ReceiptRow = { id: string; label: string; value: ReactNode; tooltip?: string }

const KEPT_ROWS: readonly string[] = ["amount", "hf", "health-factor", "fee", "network"]

export function TransactionReceipt({ data, className }: { data: TransactionReceiptData; className?: string }) {
  const { t } = useTranslation()
  const { exact } = useCurrency()
  const animate = data.animate ?? true
  const tone = TONES[data.tone ?? "confirmed"]
  const StatusIcon = tone.icon
  const spin = data.tone === "pending" && "animate-spin motion-reduce:animate-none"
  const details = !data.compact
  // A fee under a cent reads "<$0.01", never "$0.00" (a fee was paid).
  const fee = (usd: number) => (usd > 0 && usd < 0.01 ? `<${exact(0.01)}` : exact(usd))

  // One way to the block explorer: the receipt page (`hashExternal`) has its own button under the receipt, so there the hash is plain text and the corner link stays off.
  const hashLink = data.hash && data.hashHref && !data.hashExternal
  const explorerHref = data.hashExternal ? null : data.explorerHref
  const linkClass =
    "text-foreground underline decoration-dotted underline-offset-2 transition-colors hover:text-brand-readable"

  // Every receipt shows the hash shortened (0x1234…abcd); the full hash stays in the tooltip.
  const shortHash = data.hash ? shortReceiptHash(data.hash) : data.hash
  // A simulated id ("sim-umbrella-stake-gho-…") is the app's own bookkeeping, not a hash to read: no tooltip for it.
  const hashTitle = data.hash && /^0x[0-9a-fA-F]*$/.test(data.hash) ? data.hash : undefined
  const hashNode = data.hash ? (
    hashLink ? (
      <Link href={data.hashHref ?? "#"} className={linkClass} title={hashTitle}>
        {shortHash}
      </Link>
    ) : (
      <span className="text-foreground" title={hashTitle}>
        {shortHash}
      </span>
    )
  ) : null

  const rate =
    data.rateLabel && data.rateValue && data.rateValue.trim() !== data.amountLabel?.trim()
      ? [{ id: "rate", label: data.rateLabel, value: data.rateValue, tooltip: "rate" }]
      : []
  const bought = data.rateLabel === "Received" || data.rateLabel === "Minimum received"
  const positionRate = data.rateLabel === "Position APY"
  const amount = data.amountLabel?.trim()
  const states = (flow: string | null | undefined) => Boolean(flow && amount) && ` ${flow}`.replace("(", " ").includes(` ${amount}`)
  const moved = amount ? [data.walletSends, data.walletReceives].find((flow) => states(flow)) : undefined
  // What a close gives back is received; "Close" names the action, never the assets.
  const returned = data.amountRowLabel === "Close" && moved !== undefined && moved === data.walletReceives
  const rows: ReceiptRow[] = [
    ...(data.amountLabel
      ? [{ id: "amount", label: returned ? "You received" : (data.amountRowLabel ?? "Amount"), value: moved ?? data.amountLabel, tooltip: "amount" }]
      : []),
    ...(bought ? rate : []),
    ...(data.walletSends && data.walletSends !== moved ? [{ id: "sent", label: "You sent", value: data.walletSends }] : []),
    ...(data.walletReceives && data.walletReceives !== moved ? [{ id: "received", label: "You received", value: data.walletReceives }] : []),
    ...(details && typeof data.amountUsd === "number" && !data.amountLabel?.trim().startsWith("$")
      ? [{ id: "value", label: "Value", value: exact(data.amountUsd) }]
      : []),
    ...(bought || positionRate ? [] : rate),
    ...(data.ratePremium
      ? [{ id: "risk-premium", label: "Risk premium", value: <span className="text-emerald-500">{data.ratePremium}</span> }]
      : []),
    ...orderPreviewRows<ReceiptRow>([...(positionRate ? rate : []), ...(data.compact ? (data.receiptRows ?? []) : [])]),
    ...(details && data.marketValue ? [{ id: "market", label: "Market", value: data.marketValue, tooltip: "market" }] : []),
    ...(details && data.block != null ? [{ id: "block", label: "Block", value: String(data.block) }] : []),
    ...(details && data.dateMs != null ? [{ id: "date", label: "Transaction date", value: formatReceiptDate(data.dateMs) }] : []),
    ...(typeof data.platformFeeUsd === "number" && (data.platformFeeUsd > 0 || details)
      ? [{ id: "fee", label: "Avana fee", value: feeText(data.platformFeeTokens, fee(data.platformFeeUsd)), tooltip: "fee" }]
      : []),
    ...(data.networkCostLabel
      ? [{ id: "network", label: "Network Fee", value: data.networkCostLabel, tooltip: "networkCost" }]
      : []),
  ]

  return (
    <div data-testid="transaction-receipt" data-status={data.tone ?? "confirmed"} className={cn("space-y-4", className)}>
      <ActionCard
        className={cn(
          "overflow-hidden border-t-2",
          tone.accent,
          animate && "animate-in fade-in slide-in-from-top-2 duration-500 motion-reduce:animate-none",
        )}
      >
        <div className="relative px-4 pb-2 pt-4">
          <div className="flex items-center justify-between">
            <div
              className={cn(
                "inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-medium",
                tone.pill,
              )}
            >
              {data.tone === undefined || data.tone === "confirmed" ? (
                <span className={cn("inline-flex", animate && "check-pop")} data-checked="true">
                  <DrawnCheck drawn drawIn={animate} className="size-3.5" strokeWidth={3} />
                </span>
              ) : (
                <StatusIcon className={cn("size-3.5", spin)} />
              )}
              <span key={data.statusLabel ?? "Confirmed"} className={cn(animate && "text-swap-in")}>
                {t(data.statusLabel ?? "Confirmed")}
              </span>
            </div>
            {explorerHref ? (
              <a
                href={explorerHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[13px] font-medium text-foreground transition-colors hover:text-brand-readable"
              >
                {t(data.explorerLabel ?? "Explorer")}
                <ExternalLink className="size-3.5" />
              </a>
            ) : null}
          </div>

          <div className="flex items-center gap-3 py-3">
            {data.symbol && data.pairSymbol ? (
              <ActionTokenPairIcon collateralSymbol={data.symbol} borrowSymbol={data.pairSymbol} size="md" />
            ) : data.symbol ? (
              <ActionTokenIcon symbol={data.symbol} className="size-10 shrink-0" />
            ) : (
              <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-full", tone.glyph)}>
                <StatusIcon className={cn("size-5", spin)} aria-hidden="true" />
              </span>
            )}
            <div className="min-w-0">
              <h2 className="text-[1.125rem] font-medium tracking-[-0.03em]">{t(data.title)}</h2>
              {/* The rows say what happened; the line under the title is the transaction alone, never cut. */}
              {data.description && data.tone !== undefined && data.tone !== "confirmed" ? (
                <p className="text-[13px] text-muted-foreground">{t(data.description)}</p>
              ) : null}
              {hashNode ? <p className="font-data text-[12px] text-muted-foreground">{hashNode}</p> : null}
            </div>
          </div>

          {/* A long receipt folds under "Show more": the health factor and the costs always show. */}
          <div className="border-t border-border">
            <LongRows keep={KEPT_ROWS}>
              {rows.map((row) => (
                <ActionInfoRow key={row.id} label={row.label} value={row.value} tooltip={row.tooltip} />
              ))}
            </LongRows>
          </div>

          {data.hash && !data.compact ? (
            <div className="border-t border-dashed border-border pt-2">
              <div className="flex h-6 items-end justify-center gap-[2px]" aria-hidden="true">
                {barcodeBars(data.hash).map((bar, index) => (
                  <span
                    key={index}
                    className={cn("block", bar.on ? "bg-foreground" : "bg-transparent")}
                    style={{ width: `${bar.width}px`, height: `${Math.round(bar.height * 0.6)}px` }}
                  />
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </ActionCard>

      {data.metrics && data.metrics.length > 0 ? <ActionMetricsBlock rows={data.metrics} /> : null}
    </div>
  )
}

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

/**
 * The single receipt design, shared by the inline success stage and the standalone
 * transaction permalink so there is exactly one "receipt" in the app.
 *
 * Everything localizes: labels flow through `ActionInfoRow` -> `t()`, and the fiat
 * figures (Value, Avana fee) format through `useCurrency`, so both react live to the
 * header language/currency switchers. Token amounts stay in their own units.
 */
export type TransactionReceiptData = {
  /** Status pill text; defaults to "Confirmed". */
  statusLabel?: string
  /**
   * The status pill's color and icon, and the card's accent: a chain receipt can be pending or reverted, which a
   * green check would misstate. Defaults to confirmed.
   */
  tone?: "confirmed" | "pending" | "failed"
  /** Headline, e.g. "Borrow successful" (composed English keys translate automatically). */
  title: string
  /** Only what the rows do not say: why a transaction failed. A receipt that went through needs none (S7-50). */
  description?: string | null
  /** Token symbol driving the icon; empty shows a check mark (an amount in dollars has no token). */
  symbol: string
  /** The pair's second token when the amount is an LP pair: the icon shows both tokens, overlapping. */
  pairSymbol?: string
  /** Label for the amount row (the action verb, e.g. "Borrow"). */
  amountRowLabel?: string
  /** Token amount, already unit-formatted (e.g. "1000.00 USDC") — not currency-converted. Row hidden when absent. */
  amountLabel?: string
  /** Raw USD value of the action; rendered as a currency-reactive "Value" row when present. */
  amountUsd?: number | null
  rateLabel?: string | null
  rateValue?: string | null
  /** The green "+X%" risk premium the review showed under the rate; a row right under the rate, as on Review. */
  ratePremium?: string | null
  marketValue?: string | null
  quoteId?: string | null
  /** Raw USD network fee; rendered as a currency-reactive "Avana fee" row when present. */
  platformFeeUsd?: number | null
  /** The same fee in its token ("1 DAI"). */
  platformFeeTokens?: string | null
  /** What left and what reached the wallet, fees counted ("1,001 DAI", "USDC / USDT LP + 9.67 USDC"). */
  walletSends?: string | null
  walletReceives?: string | null
  /** The Network cost row's value ("~ $0.42"), the same label Configure and Review showed; row hidden when absent. */
  networkCostLabel?: string | null
  block?: number | string | null
  /** Epoch ms; rendered as a localized date row when present. */
  dateMs?: number | null
  hash?: string | null
  /** Where the hash + explorer link point; omit to render the hash as plain text. */
  hashHref?: string | null
  /** External (new tab) vs in-app navigation for the hash link. */
  hashExternal?: boolean
  /** The block explorer's page for the hash, behind the Explorer button, when the hash itself links in-app. */
  explorerHref?: string | null
  /** The external link's button text ("View on Etherscan"); "Explorer" when absent. */
  explorerLabel?: string | null
  /** Extra plain result rows (minimum received, price impact, …) rendered below the receipt card. */
  metrics?: ActionMetricRow[]
  /** The action's own small receipt: no market, block, date or barcode (S46). */
  compact?: boolean
  /** Result rows the small receipt keeps, after the costs (Withdraw's Deposited, Market and interest earned; a health factor). */
  receiptRows?: Array<{ id: string; label: string; value: string }>
  /** Play the reveal animation on mount (default true). */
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

/**
 * A transaction hash as every receipt shows it: 0x1234…abcd. A simulated hash (`sim-…`, never sent to a chain) is
 * shown in the same form, from a stable digest of it, so every receipt reads alike.
 */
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
    // Avana cyan with white text (B1l, 15 Dec Sepolia run): the pale green pill was unreadable.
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

/** The rows a folded receipt keeps longest, the first named last to go. */
const KEPT_ROWS: readonly string[] = ["amount", "hf", "health-factor", "fee", "network"]

export function TransactionReceipt({ data, className }: { data: TransactionReceiptData; className?: string }) {
  const { t } = useTranslation()
  const { exact } = useCurrency()
  const animate = data.animate ?? true
  const tone = TONES[data.tone ?? "confirmed"]
  const StatusIcon = tone.icon
  const spin = data.tone === "pending" && "animate-spin motion-reduce:animate-none"
  // The long form (`compactReceipt: false`) also lists the value, block and date.
  const details = !data.compact
  // A fee under a cent reads "<$0.01", never "$0.00" (a fee was paid).
  const fee = (usd: number) => (usd > 0 && usd < 0.01 ? `<${exact(0.01)}` : exact(usd))

  // One way to the block explorer: the receipt page (`hashExternal`) has its own button under the receipt, so there the
  // hash is plain text and the corner link stays off (S7-46).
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

  // The review's rows, in its names and order (`orderPreviewRows`), what the action did first and its costs last.
  // A rate row that repeats the amount (Repay's "Repay amount") would list the same figure twice.
  const rate =
    data.rateLabel && data.rateValue && data.rateValue.trim() !== data.amountLabel?.trim()
      ? [{ id: "rate", label: data.rateLabel, value: data.rateValue, tooltip: "rate" }]
      : []
  // What a swap bought reads right under what it sold; a position's own APY among its figures.
  const bought = data.rateLabel === "Received" || data.rateLabel === "Minimum received"
  const positionRate = data.rateLabel === "Position APY"
  // "Pledge $5,158.10" over "You sent FRAX / USDC LP ($5,158.10)" says it twice: one row, with what was sent.
  const amount = data.amountLabel?.trim()
  // The whole figure, not its last digits: "1 ETH" is not in "1.001 ETH" or "0.1 ETH".
  const states = (flow: string | null | undefined) => Boolean(flow && amount) && ` ${flow}`.replace("(", " ").includes(` ${amount}`)
  const moved = amount ? [data.walletSends, data.walletReceives].find((flow) => states(flow)) : undefined
  const rows: ReceiptRow[] = [
    ...(data.amountLabel
      ? [{ id: "amount", label: data.amountRowLabel ?? "Amount", value: moved ?? data.amountLabel, tooltip: "amount" }]
      : []),
    ...(bought ? rate : []),
    ...(data.walletSends && data.walletSends !== moved ? [{ id: "sent", label: "You sent", value: data.walletSends }] : []),
    ...(data.walletReceives && data.walletReceives !== moved ? [{ id: "received", label: "You received", value: data.walletReceives }] : []),
    // An amount already in dollars needs no separate Value row.
    ...(details && typeof data.amountUsd === "number" && !data.amountLabel?.trim().startsWith("$")
      ? [{ id: "value", label: "Value", value: exact(data.amountUsd) }]
      : []),
    ...(bought || positionRate ? [] : rate),
    // The review's green "Risk premium +X%" beside its rate, the same on the receipt (Sandbox run 23 Dec, 18 and 29).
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
                // Confirmed: the tick draws itself on and the pill pops, once, as the receipt lands.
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
              {/* The rows say what happened; the line under the title is the transaction alone, never cut (S7-29, S7-50). */}
              {data.description && data.tone !== undefined && data.tone !== "confirmed" ? (
                <p className="text-[13px] text-muted-foreground">{t(data.description)}</p>
              ) : null}
              {hashNode ? <p className="font-data text-[12px] text-muted-foreground">{hashNode}</p> : null}
            </div>
          </div>

          {/* A long receipt folds under "Show more" (Josue, 24 Dec): the health factor and the costs always show. */}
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

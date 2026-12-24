import { shortAddress } from "@/app/lib/short-address"
import { LANGUAGE_HTML_LANG } from "@/app/lib/i18n/language-html-lang"
import type { LanguageCode } from "@/app/components/display-preferences"
import { formatCompactUsd } from "@/app/lib/format"
import { formatShortUnit } from "@/app/lib/currency/format"
import {
  formatDetailTokenAmount,
  isUsdMirroredTokenLabel,
  parseCompactUsdLabel,
  seedPriceUsdForSymbol,
  tokenAmountFromUsd,
} from "@/app/lib/detail-page/transaction-display"
import type { TxHistoryRow } from "@/app/lib/borrow-detail"
import type { LendTransactionHistoryItem } from "@/app/lib/lend-system/contracts"
import type { TransactionHistoryItem } from "@/app/lib/borrow-system/contracts"
import type { LoopTransactionHistoryItem } from "@/app/lib/loop-system/contracts"
import type { LoopTxHistoryRow } from "@/app/lib/loop-system/types"
import { withoutIndexedSessionRows } from "@/app/lib/activity/indexed-session-rows"
import { plainFigure } from "@/app/lib/currency/locale-digits"

/** Shared row shape for detail-page transaction tables. */
export type DetailTransactionRow = {
  id: string
  at: string
  timeLabel?: string
  kind: string
  amountLabel: string
  /** Historical USD at transaction time — used only to bootstrap frozen token qty. */
  amountUsd?: number
  tokenAmountLabel?: string
  token0AmountLabel?: string
  token1AmountLabel?: string
  tokenSymbol?: string
  tokenSymbolSecondary?: string
  counterpartyLabel?: string
  walletLabel?: string
  walletHref?: string
  txHashShort: string
  /** The full transaction hash, when known: a session row an indexed row covers is dropped (indexed-session-rows). */
  txHash?: string
  /** An LP position with no amount of either token on record (the wallet's Activity): the For cell names the pair. */
  lpPair?: boolean
}

export function formatWalletLabel(walletAddress?: string): string | undefined {
  const normalized = walletAddress?.trim()
  if (!normalized) return undefined
  return shortAddress(normalized)
}

export function normalizeDetailMarketKey(value: string): string {
  return value.trim().toLowerCase().replaceAll("_", "-")
}

function detailMarketKeysMatch(left: string | undefined, right: string | undefined): boolean {
  if (!left || !right) return false
  return normalizeDetailMarketKey(left) === normalizeDetailMarketKey(right)
}

/** `gho` and `bal-stable:gho` are the same asset; `uni-v2:gho` is not. */
export function scopedAssetKeysMatch(left: string | undefined, right: string | undefined): boolean {
  if (!left || !right) return false
  const a = normalizeDetailMarketKey(left)
  const b = normalizeDetailMarketKey(right)
  if (a === b) return true
  if (a.includes(":") === b.includes(":")) return false
  return a.slice(a.lastIndexOf(":") + 1) === b.slice(b.lastIndexOf(":") + 1)
}

/** The age of an event at `iso`, measured from `nowMs` (the chain's clock for indexed events: `useChainNowMs`). */
export function formatRelativeTime(iso: string, language: LanguageCode = "EN", nowMs: number = Date.now()) {
  const locale = LANGUAGE_HTML_LANG[language] ?? "en"
  const elapsedMs = Math.max(0, nowMs - new Date(iso).getTime())
  const totalSeconds = Math.max(1, Math.floor(elapsedMs / 1000))
  // French and Russian write the narrow style as "-38 s", which reads as a negative number: they take the short one.
  const narrow = new Intl.RelativeTimeFormat(locale, { numeric: "always", style: "narrow" })
  const rtf = /^[-−]/.test(narrow.format(-1, "second"))
    ? new Intl.RelativeTimeFormat(locale, { numeric: "always", style: "short" })
    : narrow

  if (totalSeconds < 60) return rtf.format(-totalSeconds, "second")
  const totalMinutes = Math.floor(totalSeconds / 60)
  if (totalMinutes < 60) return rtf.format(-totalMinutes, "minute")
  const totalHours = Math.floor(totalMinutes / 60)
  if (totalHours < 24) return rtf.format(-totalHours, "hour")
  return rtf.format(-Math.floor(totalHours / 24), "day")
}

function formatRelativeAge(elapsedMs: number) {
  const s = Math.max(1, Math.floor(elapsedMs / 1000))
  if (s < 60) return formatShortUnit(s, "second")
  const m = Math.floor(s / 60)
  if (m < 60) return formatShortUnit(m, "minute")
  const h = Math.floor(m / 60)
  if (h < 24) return formatShortUnit(h, "hour")
  return formatShortUnit(Math.floor(h / 24), "day")
}

export function mergeTransactionRows(
  sessionRows: DetailTransactionRow[],
  convexRows: DetailTransactionRow[],
  seedRows: DetailTransactionRow[] = [],
  limit = 25,
): DetailTransactionRow[] {
  const seen = new Set<string>()
  const merged: DetailTransactionRow[] = []
  for (const row of [...withoutIndexedSessionRows(sessionRows, convexRows), ...convexRows, ...seedRows]) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    merged.push(row)
  }
  // Newest first across every source: a session row from 10 days ago sat above one from an hour ago (#40). A row
  // without a readable time keeps its place after the dated ones (the sort is stable).
  const time = (row: DetailTransactionRow) => {
    const ms = Date.parse(row.at)
    return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY
  }
  return merged.sort((a, b) => time(b) - time(a) || 0).slice(0, limit)
}

export function mapBorrowTxRow(row: TxHistoryRow): DetailTransactionRow {
  const pairedAmount =
    row.token0AmountLabel && row.token1AmountLabel ? `${row.token0AmountLabel} / ${row.token1AmountLabel}` : undefined
  return {
    id: row.id,
    at: row.at,
    timeLabel: row.timeLabel,
    kind: row.kind,
    amountLabel: row.amountLabel,
    amountUsd: parseCompactUsdLabel(row.amountLabel.replace(/^\+/, "")) ?? undefined,
    tokenAmountLabel: row.tokenAmountLabel ?? pairedAmount ?? row.token0AmountLabel ?? row.token1AmountLabel,
    token0AmountLabel: row.token0AmountLabel,
    token1AmountLabel: row.token1AmountLabel,
    tokenSymbol: row.tokenSymbol,
    tokenSymbolSecondary: row.tokenSymbolSecondary,
    counterpartyLabel: row.counterpartyLabel,
    walletLabel: row.walletLabel,
    walletHref: row.walletHref,
    txHashShort: row.txHashShort,
  }
}

/** A Loop market's indexed activity row (from `loop:getMarketDetail`). */
export function mapLoopTxRow(row: LoopTxHistoryRow): DetailTransactionRow {
  return {
    id: row.id,
    at: row.at,
    timeLabel: row.timeLabel,
    kind: row.kind,
    amountLabel: row.amountLabel,
    amountUsd: row.amountUsd ?? parseCompactUsdLabel(row.amountLabel.replace(/^[+−-]/, "")) ?? undefined,
    tokenAmountLabel: row.tokenAmountLabel,
    tokenSymbol: row.tokenSymbol,
    tokenSymbolSecondary: row.tokenSymbolSecondary,
    walletLabel: row.walletLabel,
    walletHref: row.walletHref,
    txHashShort: row.txHashShort,
    ...(row.txHash ? { txHash: row.txHash } : {}),
  }
}

/** This session's confirmed Loop actions in a market, until the indexer reports them. Amounts are USD. */
export function mapLoopSessionRows(
  history: readonly LoopTransactionHistoryItem[],
  marketId: string,
  pairLabel: string,
  debtSymbol: string,
  walletAddress?: string,
): DetailTransactionRow[] {
  const now = Date.now()
  return history
    .filter((item) => item.status === "success" && detailMarketKeysMatch(item.marketId, marketId))
    .map((item) => ({
      id: item.id,
      at: new Date(item.timestamp).toISOString(),
      timeLabel: formatRelativeAge(now - item.timestamp),
      kind: item.kind,
      amountLabel: formatCompactUsd(item.amountUsd),
      amountUsd: item.amountUsd,
      tokenSymbol: debtSymbol,
      counterpartyLabel: pairLabel,
      walletLabel: formatWalletLabel(walletAddress),
      txHashShort: item.hash.slice(0, 10),
      txHash: item.hash,
    }))
}

export function mapLendSessionRows(
  history: LendTransactionHistoryItem[],
  marketId: string,
  assetSymbol: string,
  priceUsd?: number,
  walletAddress?: string,
): DetailTransactionRow[] {
  const now = Date.now()
  return history
    .filter((item) => detailMarketKeysMatch(item.marketId, marketId))
    .map((item) => {
      // Unsigned, like the indexed rows beside it (#40): the row's kind already says Withdraw.
      const signedUsd = priceUsd != null && priceUsd > 0 ? formatCompactUsd(item.amount * priceUsd) : undefined
      return {
        id: item.id,
        at: new Date(item.timestamp).toISOString(),
        timeLabel: formatRelativeAge(now - item.timestamp),
        kind: item.kind === "deposit" ? "supply" : item.kind === "claim" ? "rewards" : "withdraw",
        amountLabel: signedUsd ?? "—",
        amountUsd: priceUsd != null && priceUsd > 0 ? item.amount * priceUsd : undefined,
        tokenAmountLabel: formatDetailTokenAmount(item.amount),
        tokenSymbol: assetSymbol,
        walletLabel: formatWalletLabel(walletAddress),
        txHashShort: item.hash.slice(0, 10),
        txHash: item.hash,
      }
    })
}

/** An Umbrella action as the Earn page's Activity History names it. */
export type UmbrellaRowKind = "stake" | "unstake" | "cooldown" | "claim"

/** Umbrella's kinds as each source names them: the Sandbox engine's (`startCooldown`) and the app's intents' (`claimRewards`). */
const UMBRELLA_ROW_KIND: Readonly<Record<string, UmbrellaRowKind>> = {
  stake: "stake",
  unstake: "unstake",
  startCooldown: "cooldown",
  cooldown: "cooldown",
  claim: "claim",
  claimRewards: "claim",
}

/** One row of the Sandbox engine's `sandbox/transactions:getActivity` (the fields read here). */
export type UmbrellaSandboxItem = {
  id: string
  product: string
  kind: string
  status: string
  amountUsd: number
  marketSlug: string | null
  hash: string
  at: number
}

/** A transaction services/convex follows for the wallet (`intents.listForWallet`, the fields read here). */
export type UmbrellaIntentItem = { chainId: number; txHash: string; kind: string; status: string; submittedAt: number }

/** The token and amount this browser's receipt showed for a hash (intent-token-hints). */
export type UmbrellaTokenHint = { symbol: string; amountLabel?: string }

/**
 * The Sandbox engine's Umbrella reference prices (sandbox/umbrella.ts `UMBRELLA_MARKETS[m].priceUsd`): $1 for the
 * stables, the app-wide baseline for the rest (WETH 1934, which the engine keeps equal to it).
 */
const UMBRELLA_SANDBOX_STABLES: ReadonlySet<string> = new Set(["gho", "usdc", "usdt"])

function umbrellaSandboxReferencePrice(slug: string): number | undefined {
  const id = slug.slice(slug.lastIndexOf(":") + 1).toLowerCase()
  if (UMBRELLA_SANDBOX_STABLES.has(id)) return 1
  const baseline = seedPriceUsdForSymbol(id.toUpperCase())
  return Number.isFinite(baseline) && baseline > 0 ? baseline : undefined
}

/** "1,000 GHO" → 1000; null for an amount the receipt did not spell out ("—", "<0.000001 GHO"). */
function hintTokenAmount(label: string | undefined): number | null {
  const match = (label ? plainFigure(label.trim()) : undefined)?.match(/^([\d,]+(?:\.\d+)?)\s+\S+$/)
  if (!match) return null
  const amount = Number(match[1]!.replace(/,/g, ""))
  return Number.isFinite(amount) ? amount : null
}

/**
 * The wallet's Umbrella actions on this asset (stake, cooldown, unstake, claim) as Activity History rows, newest first,
 * beside its Supply and Withdraw. The indexer does not export Umbrella's events, so they come from:
 * - Sandbox: the engine's own activity (`product: "umbrella"`, USD at the engine's price, its market slug the asset);
 * - chain: the intents services/convex keeps for Umbrella actions, named by the token their receipt showed in this
 *   browser (an intent has no token of its own, so one this browser did not send cannot be tied to an asset).
 */
export function mapUmbrellaActivityRows({
  sandboxItems = [],
  intents = [],
  hints = {},
  marketId,
  assetSymbol,
  priceUsd,
  walletAddress,
  language = "EN",
  nowMs = Date.now(),
}: {
  sandboxItems?: readonly UmbrellaSandboxItem[]
  intents?: readonly UmbrellaIntentItem[]
  hints?: Readonly<Record<string, UmbrellaTokenHint>>
  marketId: string
  assetSymbol: string
  priceUsd?: number
  walletAddress?: string
  language?: LanguageCode
  nowMs?: number
}): DetailTransactionRow[] {
  // Aged on the wall clock, the clock both sources write ("11d ago", as the indexed rows beside them read).
  const age = (at: number) => formatRelativeTime(new Date(at).toISOString(), language, nowMs)
  const symbol = assetSymbol.trim().toLowerCase()
  const livePrice = priceUsd != null && Number.isFinite(priceUsd) && priceUsd > 0 ? priceUsd : undefined
  const walletLabel = formatWalletLabel(walletAddress)
  const rows: DetailTransactionRow[] = []
  const seen = new Set<string>()
  const push = (row: DetailTransactionRow) => {
    const key = (row.txHash ?? row.id).toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    rows.push(row)
  }

  for (const item of sandboxItems) {
    const kind = UMBRELLA_ROW_KIND[item.kind]
    if (item.product !== "umbrella" || item.status !== "success" || !kind) continue
    const slug = item.marketSlug ?? ""
    if (!scopedAssetKeysMatch(slug, marketId) && slug.toLowerCase() !== symbol) continue
    const ledgerUsd = Math.abs(item.amountUsd)
    // The engine keeps Umbrella amounts in USD at each market's fixed reference price (its tokens are USD / that), as
    // the Umbrella page reads them; the dollars are the tokens at the page's live price, as the Supply rows beside them.
    const referencePrice = umbrellaSandboxReferencePrice(slug || symbol)
    const tokens = referencePrice ? ledgerUsd / referencePrice : null
    const usd = tokens != null && livePrice ? tokens * livePrice : ledgerUsd
    push({
      id: `umbrella:${item.id}`,
      at: new Date(item.at).toISOString(),
      timeLabel: age(item.at),
      kind,
      amountLabel: formatCompactUsd(usd),
      amountUsd: usd,
      ...(tokens != null ? { tokenAmountLabel: formatDetailTokenAmount(tokens) } : {}),
      tokenSymbol: assetSymbol,
      walletLabel,
      txHashShort: item.hash.slice(0, 10),
      txHash: item.hash,
    })
  }

  for (const intent of intents) {
    const kind = UMBRELLA_ROW_KIND[intent.kind]
    // Mined only: a pending stake is the receipt's, a reverted one did not move anything. An intent named `claim` is a
    // Lend rewards claim (above); Umbrella's own claim is `claimRewards`.
    if (!kind || intent.kind === "claim" || !["included", "confirmed", "indexed"].includes(intent.status)) continue
    const hint = hints[intent.txHash.toLowerCase()]
    if (!hint || hint.symbol.trim().toLowerCase() !== symbol) continue
    const tokens = hintTokenAmount(hint.amountLabel)
    const usd = tokens != null && livePrice ? tokens * livePrice : undefined
    push({
      id: `umbrella:${intent.chainId}:${intent.txHash.toLowerCase()}`,
      at: new Date(intent.submittedAt).toISOString(),
      timeLabel: age(intent.submittedAt),
      kind,
      amountLabel: usd != null ? formatCompactUsd(usd) : "—",
      ...(usd != null ? { amountUsd: usd } : {}),
      ...(tokens != null ? { tokenAmountLabel: formatDetailTokenAmount(tokens) } : {}),
      tokenSymbol: assetSymbol,
      walletLabel,
      txHashShort: intent.txHash.slice(0, 10),
      txHash: intent.txHash,
    })
  }

  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

/**
 * Borrow splits across two pages: `scope: "pool"` shows the COLLATERAL side (pledge, remove,
 * claim fees, liquidation) and `scope: "asset"` the DEBT side (borrow, repay). Omit `scope`
 * for no side filter.
 */
export function mapBorrowSessionRows(
  history: TransactionHistoryItem[],
  marketSlug?: string,
  assetSymbol?: string,
  scope?: "pool" | "asset",
  walletAddress?: string,
): DetailTransactionRow[] {
  const now = Date.now()
  const actionToKind: Record<TransactionHistoryItem["kind"], string> = {
    deposit: "supply",
    borrow: "borrow",
    repay: "repay",
    withdraw: "withdraw",
    liquidate: "liquidation",
    claim: "rewards",
  }
  const allowsSide = (kind: TransactionHistoryItem["kind"]) => {
    if (scope !== "pool" && scope !== "asset") return true
    const debtSide = kind === "borrow" || kind === "repay"
    return scope === "asset" ? debtSide : !debtSide
  }
  return history
    .filter(
      (item) =>
        // A kind the table has no name for (a row a newer build recorded) is left out rather than drawn unnamed.
        item.kind in actionToKind &&
        allowsSide(item.kind) &&
        (!marketSlug ||
          scopedAssetKeysMatch(item.marketId, marketSlug) ||
          scopedAssetKeysMatch(item.assetId, marketSlug)),
    )
    .map((item) => {
      const kind = actionToKind[item.kind]
      const usd = Number(item.executedAmountUsd6) / 1_000_000
      const symbol = assetSymbol ?? item.assetId?.split(":").pop()?.toUpperCase() ?? "USD"
      const seedPrice = seedPriceUsdForSymbol(symbol)
      const tokenQty = usd / seedPrice
      return {
        id: item.id,
        at: new Date(item.timestamp).toISOString(),
        timeLabel: formatRelativeAge(now - item.timestamp),
        kind,
        amountLabel: formatCompactUsd(usd),
        amountUsd: usd,
        tokenAmountLabel: formatDetailTokenAmount(tokenQty),
        tokenSymbol: symbol,
        walletLabel: formatWalletLabel(walletAddress),
        txHashShort: item.hash.slice(0, 10),
        txHash: item.hash,
      }
    })
}

export function enrichDetailTransactionRow(
  row: DetailTransactionRow,
  context: Record<string, string> = {},
  preset: "standard" | "pool" = "standard",
): DetailTransactionRow {
  if (
    preset === "pool" &&
    row.token0AmountLabel &&
    row.token1AmountLabel &&
    context.token0Symbol &&
    context.token1Symbol
  ) {
    const w0 = context.token0Weight ? Number(context.token0Weight) : 0.5
    const w1 = context.token1Weight ? Number(context.token1Weight) : 0.5
    return enrichPoolRowWithPair(
      row,
      context.token0Symbol,
      context.token1Symbol,
      row.token0AmountLabel,
      row.token1AmountLabel,
      w0,
      w1,
    )
  }
  if (preset === "pool") return row

  const symbol = row.tokenSymbol ?? context.assetSymbol ?? context.collateralSymbol
  if (!symbol) return row
  return enrichBorrowRowWithAsset(row, symbol)
}

export function enrichBorrowRowWithAsset(row: DetailTransactionRow, assetSymbol: string): DetailTransactionRow {
  const symbol = row.tokenSymbol ?? assetSymbol
  let tokenAmountLabel = row.tokenAmountLabel

  const usd = row.amountUsd ?? parseCompactUsdLabel(row.amountLabel)
  const hasValidToken =
    Boolean(tokenAmountLabel) && !isUsdMirroredTokenLabel({ ...row, tokenSymbol: symbol, tokenAmountLabel })

  if (!hasValidToken && usd != null) {
    tokenAmountLabel = tokenAmountFromUsd(usd, symbol)
  }

  return {
    ...row,
    tokenSymbol: symbol,
    tokenAmountLabel,
    amountUsd: usd ?? undefined,
  }
}

export function enrichPoolRowWithPair(
  row: DetailTransactionRow,
  token0Symbol: string,
  token1Symbol: string,
  token0AmountLabel?: string,
  token1AmountLabel?: string,
  token0Weight = 0.5,
  token1Weight = 0.5,
): DetailTransactionRow {
  const token0 = token0AmountLabel ?? row.token0AmountLabel
  const token1 = token1AmountLabel ?? row.token1AmountLabel
  let tokenAmountLabel = row.tokenAmountLabel

  if (token0 && token1 && token0 !== "—" && token1 !== "—") {
    tokenAmountLabel = `${token0} / ${token1}`
  } else if (!tokenAmountLabel || isUsdMirroredTokenLabel({ ...row, tokenSymbol: token0Symbol, tokenAmountLabel })) {
    const usd = row.amountUsd ?? parseCompactUsdLabel(row.amountLabel)
    if (usd != null) {
      const absUsd = Math.abs(usd)
      const t0 = tokenAmountFromUsd(absUsd * token0Weight, token0Symbol)
      const t1 = tokenAmountFromUsd(absUsd * token1Weight, token1Symbol)
      tokenAmountLabel = `${t0} / ${t1}`
    }
  }

  const usd = row.amountUsd ?? parseCompactUsdLabel(row.amountLabel)

  return {
    ...row,
    tokenSymbol: row.tokenSymbol ?? token0Symbol,
    tokenSymbolSecondary: row.tokenSymbolSecondary ?? token1Symbol,
    token0AmountLabel: token0 ?? tokenAmountLabel?.split("/")[0]?.trim(),
    token1AmountLabel: token1 ?? tokenAmountLabel?.split("/")[1]?.trim(),
    tokenAmountLabel,
    amountUsd: usd ?? undefined,
  }
}

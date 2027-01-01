import { shortAddress } from "@/app/lib/short-address"
import { compactAgo, relativeTimeFormatter } from "@/app/lib/i18n/relative-time"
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

export type DetailTransactionRow = {
  id: string
  at: string
  timeLabel?: string
  kind: string
  amountLabel: string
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
  /** The transaction on the network's explorer, for a mined row on a real network, with the explorer's name. */
  explorerHref?: string
  explorerLabel?: string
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

/**
 * How long ago `iso` was. By default the short form a table's Time cell holds at full size (compactAgo); a label
 * that puts it in a sentence ("Last price {age}") passes `inSentence` for the language's full "… ago" words.
 */
export function formatRelativeTime(
  iso: string,
  language: LanguageCode = "EN",
  nowMs: number = Date.now(),
  { inSentence = false }: { inSentence?: boolean } = {},
) {
  const elapsedMs = Math.max(0, nowMs - new Date(iso).getTime())
  const totalSeconds = Math.max(1, Math.floor(elapsedMs / 1000))
  const totalMinutes = Math.floor(totalSeconds / 60)
  const totalHours = Math.floor(totalMinutes / 60)
  const [count, unit] =
    totalSeconds < 60
      ? ([totalSeconds, "second"] as const)
      : totalMinutes < 60
        ? ([totalMinutes, "minute"] as const)
        : totalHours < 24
          ? ([totalHours, "hour"] as const)
          : ([Math.floor(totalHours / 24), "day"] as const)

  const compact = inSentence ? null : compactAgo(language, count, unit)
  if (compact) return compact
  // French and Russian write the narrow style as "-38 s", which reads as a negative number: they take the short one.
  const narrow = relativeTimeFormatter(language, { numeric: "always", style: "narrow" })
  const rtf = /^[-−]/.test(narrow.format(-1, "second"))
    ? relativeTimeFormatter(language, { numeric: "always", style: "short" })
    : narrow
  return rtf.format(-count, unit)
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

export type UmbrellaRowKind = "stake" | "unstake" | "cooldown" | "claim"

const UMBRELLA_ROW_KIND: Readonly<Record<string, UmbrellaRowKind>> = {
  stake: "stake",
  unstake: "unstake",
  startCooldown: "cooldown",
  cooldown: "cooldown",
  claim: "claim",
  claimRewards: "claim",
}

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

export type UmbrellaIntentItem = { chainId: number; txHash: string; kind: string; status: string; submittedAt: number }

/** The token and amount this browser's receipt showed for a hash (intent-token-hints). */
export type UmbrellaTokenHint = { symbol: string; amountLabel?: string }

const UMBRELLA_SANDBOX_STABLES: ReadonlySet<string> = new Set(["gho", "usdc", "usdt"])

function umbrellaSandboxReferencePrice(slug: string): number | undefined {
  const id = slug.slice(slug.lastIndexOf(":") + 1).toLowerCase()
  if (UMBRELLA_SANDBOX_STABLES.has(id)) return 1
  const baseline = seedPriceUsdForSymbol(id.toUpperCase())
  return Number.isFinite(baseline) && baseline > 0 ? baseline : undefined
}

function hintTokenAmount(label: string | undefined): number | null {
  const match = (label ? plainFigure(label.trim()) : undefined)?.match(/^([\d,]+(?:\.\d+)?)\s+\S+$/)
  if (!match) return null
  const amount = Number(match[1]!.replace(/,/g, ""))
  return Number.isFinite(amount) ? amount : null
}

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

/** Borrow splits across two pages: `scope: "pool"` shows the COLLATERAL side (pledge, remove, claim fees, liquidation) and `scope: "asset"` the DEBT side (borrow, repay). */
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

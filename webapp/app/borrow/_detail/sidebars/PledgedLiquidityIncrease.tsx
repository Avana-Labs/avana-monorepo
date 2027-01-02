"use client"

import { useActionStage } from "@/app/lib/action-system/use-action-stage"
import { actionDeadlineSeconds } from "@/app/lib/settings/app-settings"
import { useEffect, useMemo, useRef, useState } from "react"
import { decodeFunctionResult, encodeFunctionData, formatUnits, isAddress, parseAbi, parseUnits, type Address, type Hex } from "viem"
import { aaveAdapterAbi, avanaBorrowRouterAbi } from "@avana/protocol/abis"
import { encodeAddLiquidity } from "@avana/protocol/calldata"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { adapterFor, chainBorrowRefs, requestBorrowPositionsRefresh } from "@/app/lib/borrow-system/chain-refs"
import { connectedBorrowWallet, tiedWallet, viemRouterChain } from "@/app/lib/borrow-system/chain-execution-viem"
import { lpValueFee } from "@/app/lib/borrow-system/current-actions"
import { frontendFeeRules } from "@/app/lib/fees/front-end-fee"
import { formatTokenAmount } from "@/app/lib/format"
import { sendCallMode, walletCallMode } from "@/app/lib/routers/atomic-batch"
import { buildPull, planRouterPull, type RouterChain, type RouterWallet } from "@/app/lib/routers/pull"
import { routerAddresses, routersMissing } from "@/app/lib/routers/router-addresses"
import { sendRouterCall } from "@/app/lib/routers/send"
import { isWalletCancel } from "@/app/lib/routers/user-rejection"
import { reportActionFailure, reportWalletCancelled, type WalletStep } from "@/app/lib/routers/wallet-steps"
import { isStillPending } from "@/app/lib/routers/send-messages"
import { followSendShowing } from "@/app/lib/routers/held-send"
import { recordSentHashes, recordSubmittedIntent } from "@/app/lib/intents/record-intent"
import type { UserCollateralPosition } from "@/app/lib/borrow-system/model"
import { useBorrowSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { useConvexProductWalletBalances } from "@/app/lib/swap-system/use-convex-wallet-balances"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { cn } from "@/lib/utils"
import type { ActionMetricRow, ActionPreviewUi, ActionStage, ActionSuccessUi } from "@/app/lib/action-system/contracts"
import { ACTION_INFO_TOOLTIPS } from "@/app/lib/action-system/metric-tooltips"
import { NETWORK_COST_UNAVAILABLE } from "@/app/lib/action-system/network-cost"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { ActionAmountCard } from "@/app/components/action-page/action-amount-card"
import { ActionConfigureStage } from "@/app/components/action-page/action-configure-stage"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { ActionProcessingStage } from "@/app/components/action-page/action-processing-stage"
import { ActionSuccessStage } from "@/app/components/action-page/action-success-stage"
import { useFrozenMarket } from "@/app/lib/borrow-system/use-frozen-markets"
import { useTransactAccess } from "@/app/lib/transact-access"

/**
 * The pool's Increase: adds both tokens to a pledged LP position, on the same action card as Pledge, Remove and
 * Collect: one amount card per token with its balance and Max, the fee, network cost, collateral and
 * health factor rows, the brand "Increase" button, then Review, the wallet's one prompt and the receipt.
 */

const tokenLabel = (value: bigint, decimals: number) => formatTokenAmount(Number(formatUnits(value, decimals)))
const approvalAbi = parseAbi(["function approve(address spender, uint256 amount) returns (bool)"])
const amountBps = 9_900n
const bps = 10_000n
const minimum = (amount: bigint) => (amount * amountBps + bps - 1n) / bps
// 10^decimals. Its own statement: Turbopack's evaluator rejects `**` nested in a product.
function tokenScale(decimals: number): bigint {
  const scale = 10n ** BigInt(decimals)
  return scale
}

/** A reviewed increase: the `AvanaBorrowRouter.addLiquidity` arguments, its fee and what the review showed. */
type Quote = {
  chainId: number
  expiresAt: number
  adapter: Address
  positionKey: Hex
  tokens: readonly [Address, Address]
  /** token0 and token1 desired, then their minimums. */
  amounts: readonly [bigint, bigint, bigint, bigint]
  feeReserveId: bigint
  fee: bigint
  feeToken: Address
  feeLabel: string
  expected: readonly [string, string]
  min: readonly [string, string]
  addedUsd: number
  /** The wallet's prompts for this increase: one window for a wallet that batches. */
  walletSteps?: WalletStep[]
}

/**
 * A reviewed increase's summary rows: the fee and network cost always show; the minimums the call accepts and
 * the slippage they allow open under "Show more".
 */
export function increaseSummaryRows(
  quote: Pick<Quote, "expected" | "min" | "feeLabel">,
  symbols: readonly string[] | undefined,
  networkCostLabel: string | undefined,
): ActionMetricRow[] {
  const symbol = (index: number) => symbols?.[index] ?? ""
  return [
    { id: "summary-fee", label: "Avana fee", value: quote.feeLabel, tooltip: ACTION_INFO_TOOLTIPS.fee },
    // The row waits for its estimate: no bare "—" before it.
    ...(networkCostLabel !== undefined && networkCostLabel !== NETWORK_COST_UNAVAILABLE
      ? [
          {
            id: "summary-network-cost",
            label: "Network cost",
            value: networkCostLabel,
            tooltip: ACTION_INFO_TOOLTIPS.networkCost,
          },
        ]
      : []),
    {
      id: "increase-minimum",
      label: "Minimum received",
      value: `${quote.min[0]} ${symbol(0)} · ${quote.min[1]} ${symbol(1)}`,
      priority: "detail",
    },
    { id: "increase-slippage", label: "Max slippage", value: "1%", priority: "detail" },
  ]
}

/** A typed amount in the token's units; null for text that is no amount or past the token's precision. */
function units(value: string, decimals: number): bigint | null {
  const input = value.trim().replace(/,/g, "")
  if (!input) return 0n
  if (!/^\d*(\.\d*)?$/.test(input) || input === "." || (input.split(".")[1]?.length ?? 0) > decimals) return null
  return parseUnits(input, decimals)
}

export function PledgedLiquidityIncrease({
  wallet,
  marketId,
  positions,
  valuesUsd,
  closeHref,
  onPledge,
  pairSymbols,
}: {
  wallet: string
  marketId: string
  /** The wallet's pledged NFTs in the pool, the largest first. */
  positions: readonly UserCollateralPosition[]
  /** Each NFT's value in USD, by position id. */
  valuesUsd?: Readonly<Record<string, number>>
  closeHref?: string
  /** With nothing pledged, the button pledges first: the Pledge tab. */
  onPledge?: () => void
  /** The pool's two token symbols, for the cards before the market's details load (a guest's card). */
  pairSymbols?: readonly [string, string]
}) {
  const { t } = useTranslation()
  const { exact, compact } = useCurrency()
  const session = useBorrowSessionContextOptional()
  const balances = useConvexProductWalletBalances(wallet)
  // The largest pledged NFT until another is picked.
  const [pickedId, setPositionId] = useState("")
  const position = positions.find((entry) => entry.id === pickedId) ?? positions[0]
  const [amounts, setAmounts] = useState<[string, string]>(["", ""])
  const [stage, setStage] = useActionStage<ActionStage>("configure")
  const [quote, setQuote] = useState<Quote | null>(null)
  const [hash, setHash] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  // The review reads the gas of the calls this quote sends, live (network-cost.ts), once it opens.
  const liveGas = useMemo(
    () => (quote && isAddress(wallet, { strict: false }) ? () => increaseGasUnits(wallet as Address, quote) : undefined),
    [quote, wallet],
  )
  const refs = chainBorrowRefs(wallet)
  // The NFT's own band market (its recorded market); the pool's canonical band until one is chosen.
  const bandSlug = position?.marketId ?? marketId
  // Adding liquidity pledges more on the band: a frozen band refuses it, as it refuses a pledge.
  const { reason: frozenReason, pending: frozenPending } = useFrozenMarket("borrow", "supply", bandSlug)
  const market = refs?.markets?.find((row) => row.poolSlug === bandSlug)
  const symbols = market?.tokenSymbols?.length === 2 ? market.tokenSymbols : pairSymbols
  const decimals = market?.tokenDecimals?.length === 2 ? market.tokenDecimals : undefined

  const priceUsd = (index: number) => {
    const token = market?.tokens?.[index]
    const price = refs?.tokenPrices?.find((p) => p.chainId === market?.chainId && p.token.toLowerCase() === token?.toLowerCase())
    return price ? Number(price.priceUsd8) / 1e8 : 0
  }
  const balanceOf = (index: number) => {
    const symbol = symbols?.[index]?.toLowerCase()
    const row = balances?.find((b) => b.sourceType === "wallet" && (b.assetId === symbol || b.symbol?.toLowerCase() === symbol))
    return { amount: row?.amount ?? 0, exact: row?.exactAmount ?? String(row?.amount ?? 0) }
  }
  // Both token cards alike: a guest sees no balance line, and a wallet holding none of a token reads "—", never "0.00".
  const guest = useTransactAccess() === "guest"
  const balanceText = (index: number) => (balanceOf(index).amount > 0 ? formatTokenAmount(balanceOf(index).amount) : "—")
  const fillMax = (index: 0 | 1) => (balanceOf(index).amount > 0 ? () => setAmount(index, balanceOf(index).exact) : undefined)

  const parsed = decimals ? ([units(amounts[0], decimals[0]), units(amounts[1], decimals[1])] as const) : ([null, null] as const)
  const typedUsd = [0, 1].map((i) => Number(amounts[i]?.replace(/,/g, "") || 0) * priceUsd(i))
  const addedUsd = typedUsd[0]! + typedUsd[1]!
  const entered = (parsed[0] ?? 0n) > 0n || (parsed[1] ?? 0n) > 0n
  const short = symbols ? [0, 1].find((i) => Number(amounts[i]?.replace(/,/g, "") || 0) > balanceOf(i).amount) : undefined

  // The pledged value of the band and its account's health factor: the increase adds to both.
  const bandValueUsd = positions.filter((p) => p.marketId === bandSlug).reduce((sum, p) => sum + (valuesUsd?.[p.id] ?? 0), 0)
  const debt = session?.state.accounts[wallet]?.debtPositions.find((d) => d.marketId === bandSlug && d.accountHealthFactorWad !== undefined)
  const hfBefore = debt?.accountHealthFactorWad !== undefined ? Number(debt.accountHealthFactorWad) / 1e18 : null
  const hfAfter = hfBefore !== null && bandValueUsd > 0 ? (hfBefore * (bandValueUsd + addedUsd)) / bandValueUsd : null

  const feeEstimate = useMemo(() => {
    if (!refs || !market) return null
    const reserves = refs.debtReserves.filter((r) => r.chainId === market.chainId && r.spoke.toLowerCase() === market.spoke.toLowerCase())
    const { fee, feeReserveId } = lpValueFee(frontendFeeRules(), "pledge", BigInt(Math.round(addedUsd * 1e6)), reserves)
    const reserve = reserves.find((r) => BigInt(r.reserveId) === feeReserveId)
    return formatTokenAmount(Number(formatUnits(fee, reserve?.decimals ?? 6)), (reserve?.assetSlug ?? "").toUpperCase())
  }, [addedUsd, market, refs])

  const pair = symbols ? `${symbols[0]} / ${symbols[1]}` : ""
  const metrics: ActionMetricRow[] = [
    // Compact figures, so the one line under the button ("Collateral $12.4K · HF 1.85 · ⛽") is never cut off.
    { id: "collateral-after", label: "Collateral", value: compact(bandValueUsd + addedUsd), before: compact(bandValueUsd), after: compact(bandValueUsd + addedUsd) },
    ...(hfBefore !== null && hfAfter !== null
      ? [{ id: "health-factor", label: "Health factor", value: hfAfter.toFixed(2), before: hfBefore.toFixed(2), after: hfAfter.toFixed(2) }]
      : []),
  ]
  const blocked =
    parsed[0] === null || parsed[1] === null
      ? STATUS_LINES.invalidAmount
      : short !== undefined
        ? t("Insufficient {symbol}").replace("{symbol}", symbols![short]!)
        : null
  const preview: ActionPreviewUi | null =
    symbols && entered
      ? {
          allowed: !blocked,
          amountLabel: "",
          amountUsdLabel: exact(typedUsd[0]!),
          rateLabel: "",
          rateValue: "",
          marketLabel: "Pool",
          marketValue: pair,
          balanceLabel: "Balance",
          balanceValue: formatTokenAmount(balanceOf(0).amount),
          maxAmount: null,
          metrics,
          platformFeeLabel: feeEstimate ?? "—",
          risk: null,
          blockedReason: blocked,
          blockedCta: blocked,
          validationErrors: [],
          warnings: [],
        }
      : null

  // The pool's ratio for this position (token1 per token0), read once by quoting an increase of the wallet's balances:
  // typing one token fills the other, as Uniswap does. Null until read, or when the wallet holds too little to read it.
  const [ratio, setRatio] = useState<number | null>(null)
  const ratioProbe = position?.positionKey && market && decimals && symbols ? `${position.positionKey}:${market.poolSlug}` : null
  const probeBalances = [balanceOf(0).exact, balanceOf(1).exact] as const
  useEffect(() => {
    setRatio(null)
    if (!ratioProbe || !refs || !market || !decimals || market.tokens?.length !== 2 || !position?.positionKey) return
    const adapter = adapterFor(refs, market)
    const client = chainPublicClient(market.chainId)
    const desired = [units(probeBalances[0], decimals[0]) ?? 0n, units(probeBalances[1], decimals[1]) ?? 0n] as const
    if (!adapter || !client || desired[0] <= 0n || desired[1] <= 0n) return
    let live = true
    const [token0, token1] = market.tokens as readonly [Address, Address]
    void client
      .simulateCalls({
        account: wallet as Address,
        calls: [
          ...([[token0, desired[0]], [token1, desired[1]]] as const).map(([token, amount]) => ({
            to: token,
            data: encodeFunctionData({ abi: approvalAbi, functionName: "approve", args: [adapter.lpVault as Address, amount] }),
          })),
          {
            to: adapter.aaveAdapter as Address,
            data: encodeAddLiquidity({ positionKey: position.positionKey, amount0Desired: desired[0], amount1Desired: desired[1], amount0Min: 0n, amount1Min: 0n }),
          },
        ],
      })
      .then((simulation) => {
        const result = simulation.results.at(-1)
        if (!live || result?.status !== "success" || !result.data) return
        const [, , used0, used1] = decodeFunctionResult({ abi: aaveAdapterAbi, functionName: "addLiquidity", data: result.data })
        const a0 = Number(formatUnits(used0, decimals[0]))
        const a1 = Number(formatUnits(used1, decimals[1]))
        if (a0 > 0 && a1 > 0) setRatio(a1 / a0)
      })
      .catch(() => {})
    return () => {
      live = false
    }
    // The probe reruns per position and balance only.
  }, [ratioProbe, probeBalances[0], probeBalances[1]])

  const setAmount = (index: 0 | 1, value: string) => {
    setQuote(null)
    setFailure(null)
    const typed = Number(value.replace(/,/g, ""))
    if (ratio !== null && decimals && value.trim() !== "" && Number.isFinite(typed)) {
      const other = index === 0 ? typed * ratio : typed / ratio
      const otherDecimals = Math.min(decimals[index === 0 ? 1 : 0]!, 8)
      const filled = typed > 0 ? other.toFixed(otherDecimals).replace(/\.?0+$/, "") : ""
      setAmounts(index === 0 ? [value, filled] : [filled, value])
      return
    }
    setAmounts(index === 0 ? [value, amounts[1]] : [amounts[0], value])
  }

  /** Simulates the increase on the chain and opens Review with what it adds and its fee. */
  const review = async () => {
    if (pending.current || !refs || !market || !symbols || !decimals || !position?.positionKey) return
    pending.current = true
    setBusy(true)
    setFailure(null)
    try {
      const adapter = adapterFor(refs, market)
      const client = chainPublicClient(market.chainId)
      if (!adapter || !client || market.tokens?.length !== 2) throw new Error(t("This network is not available."))
      const [token0, token1] = market.tokens as readonly [Address, Address]
      const amount0Desired = parsed[0] ?? 0n
      const amount1Desired = parsed[1] ?? 0n
      const increase = { positionKey: position.positionKey, amount0Desired, amount1Desired }
      const approvals = ([[token0, amount0Desired], [token1, amount1Desired]] as const).flatMap(([token, amount]) =>
        amount > 0n ? [{ to: token, data: encodeFunctionData({ abi: approvalAbi, functionName: "approve", args: [adapter.lpVault as Address, amount] }) }] : [],
      )
      const simulation = await client.simulateCalls({
        account: wallet as Address,
        calls: [...approvals, { to: adapter.aaveAdapter as Address, data: encodeAddLiquidity({ ...increase, amount0Min: 0n, amount1Min: 0n }) }],
      })
      const result = simulation.results.at(-1)
      if (simulation.results.some((leg) => leg.status !== "success") || result?.status !== "success" || !result.data) {
        throw new Error(t("The chain could not quote this increase. Check the amounts and your balances."))
      }
      const [liquidity, , used0, used1] = decodeFunctionResult({ abi: aaveAdapterAbi, functionName: "addLiquidity", data: result.data })
      if (liquidity <= 0n) throw new Error(t("These amounts would add no liquidity."))
      // The fee is charged on the value added, as a pledge of it, in a debt reserve of the market's Spoke (USDC first).
      const priceOf = (token: Address) =>
        BigInt(refs.tokenPrices?.find((p) => p.chainId === market.chainId && p.token.toLowerCase() === token.toLowerCase())?.priceUsd8 ?? "0")
      const addedUsd6 =
        (used0 * priceOf(token0)) / (100n * tokenScale(decimals[0])) + (used1 * priceOf(token1)) / (100n * tokenScale(decimals[1]))
      const reserves = refs.debtReserves.filter((r) => r.chainId === market.chainId && r.spoke.toLowerCase() === market.spoke.toLowerCase())
      const { fee, feeReserveId, feeToken } = lpValueFee(frontendFeeRules(), "pledge", addedUsd6, reserves)
      const feeReserve = reserves.find((r) => BigInt(r.reserveId) === feeReserveId)
      const routers = routerAddresses(market.chainId)
      const symbolOf = (token: Address) =>
        token.toLowerCase() === token0.toLowerCase() ? symbols[0] : token.toLowerCase() === token1.toLowerCase() ? symbols[1] : (feeReserve?.assetSlug ?? "").toUpperCase() || undefined
      const walletSteps = routers
        ? await planRouterPull({
            chain: viemRouterChain(client),
            owner: wallet as Address,
            chainId: market.chainId,
            spender: routers.borrowRouter,
            permit2: routers.permit2,
            legs: [
              { token: token0, amount: amount0Desired },
              { token: token1, amount: amount1Desired },
              { token: feeToken, amount: fee },
            ],
            symbolOf,
            calls: await walletCallMode(market.chainId),
          }).catch(() => undefined)
        : undefined
      setQuote({
        ...(walletSteps ? { walletSteps } : {}),
        chainId: market.chainId,
        expiresAt: Date.now() + 60_000,
        adapter: adapter.aaveAdapter as Address,
        positionKey: position.positionKey,
        tokens: [token0, token1],
        amounts: [amount0Desired, amount1Desired, minimum(used0), minimum(used1)],
        feeReserveId,
        fee,
        feeToken,
        feeLabel: formatTokenAmount(Number(formatUnits(fee, feeReserve?.decimals ?? 6)), (feeReserve?.assetSlug ?? "").toUpperCase()),
        expected: [tokenLabel(used0, decimals[0]), tokenLabel(used1, decimals[1])],
        min: [tokenLabel(minimum(used0), decimals[0]), tokenLabel(minimum(used1), decimals[1])],
        addedUsd: Number(addedUsd6) / 1e6,
      })
      setStage("review")
    } catch (error) {
      setFailure(increaseFailure(error, t("The increase could not be completed. Check the network and try again.")))
    } finally {
      setBusy(false)
      pending.current = false
    }
  }

  /** One router transaction: both tokens and the fee pulled in the wallet's one prompt, the fee inside the same call. */
  const send = async () => {
    if (pending.current || !quote) return
    pending.current = true
    setBusy(true)
    setFailure(null)
    try {
      if (Date.now() >= quote.expiresAt) {
        setStage("configure")
        throw new Error(t("The quote expired. Review the increase again."))
      }
      const routers = routerAddresses(quote.chainId)
      const client = chainPublicClient(quote.chainId)
      if (!routers || !client) throw new Error(t(routersMissing()))
      // Setup as calls with the router call, as every action sends it: one window for a wallet that batches.
      const signer = await connectedBorrowWallet(quote.chainId, { calls: "action" })
      if (signer?.account.toLowerCase() !== wallet.toLowerCase()) throw new Error(t("Connect this wallet on the position's network."))
      const chain = viemRouterChain(client)
      const deadline = (await chain.latestBlockTimestamp()) + actionDeadlineSeconds()
      // Still pending after the long wait: Review with Confirm locked until it lands, so it is never sent twice.
      const sent = await followSendShowing(
        async (follower) => {
          // Its sends are this page's, whatever else is in flight.
          const wallet = tiedWallet(signer, follower)
          // "Submitted" only once the wallet has signed and the chain has the transaction.
          return sendRouterCall({
            chain,
            wallet,
            call: await increaseCall(chain, wallet, routers, quote, deadline),
            onSubmitted: (submitted) => {
              setHash(submitted)
              setStage("submitted")
              // Activity lists the Increase while it is in flight, as every other action's (it recorded nothing).
              recordSentHashes(recordSubmittedIntent, { chainId: quote.chainId, wallet: signer.account, kind: "addCollateral", hashes: [submitted] })
            },
          })
        },
        (isHeld) => setStage(isHeld ? "review" : "submitted"),
      )
      if (sent.status !== "success") throw new Error(t("The transaction reverted. Review a fresh quote."))
      setHash(sent.hash)
      setStage("success")
      requestBorrowPositionsRefresh()
    } catch (error) {
      // The review again, and the notice under its buttons: a cancel, or the failure's reason.
      if (isWalletCancel(error)) reportWalletCancelled(true)
      else
        reportActionFailure(increaseFailure(error, t("The increase could not be completed. Check the network and try again.")), {
          pending: isStillPending(error),
        })
      setStage("review")
    } finally {
      setBusy(false)
      pending.current = false
    }
  }

  const reset = () => {
    setQuote(null)
    setHash(null)
    setAmounts(["", ""])
    setStage("configure")
  }

  const quotedPreview: ActionPreviewUi | null =
    quote && symbols
      ? {
          allowed: true,
          amountLabel: `${quote.expected[1]} ${symbols[1]}`,
          amountUsdLabel: exact(typedUsd[1]!),
          assetSymbol: symbols[1],
          rateLabel: "",
          rateValue: "",
          marketLabel: "Pool",
          marketValue: pair,
          balanceLabel: "Balance",
          balanceValue: "",
          maxAmount: null,
          // The minimums the call accepts and the slippage they allow, under "Show more".
          metrics: [...metrics, ...increaseSummaryRows(quote, symbols, undefined).filter((row) => row.priority === "detail")],
          platformFeeLabel: quote.feeLabel,
          risk: null,
          blockedReason: null,
          validationErrors: [],
          warnings: [],
          ...(quote.walletSteps ? { walletSteps: quote.walletSteps } : {}),
        }
      : null
  const processingPreview: ActionPreviewUi | null = quotedPreview && symbols ? { ...quotedPreview, assetSymbol: symbols[0], borrowSymbol: symbols[1] } : null
  const success: ActionSuccessUi | null =
    stage === "success" && quote && symbols
      ? {
          title: "Liquidity increased",
          description: "",
          receiptHash: hash,
          receiptChainId: quote.chainId,
          metrics: [],
          primaryCtaLabel: "Done",
          primaryCtaHref: closeHref ?? "",
          receiptContext: { verb: "Increase", amountUsd: quote.addedUsd, amountLabel: `${exact(quote.addedUsd)} ${pair}`, rateLabel: "", rateValue: "", marketValue: pair },
        }
      : null

  const tokenCard = (index: 0 | 1, readOnly: boolean, value?: string) =>
    symbols ? (
      <ActionAmountCard
        label={symbols[index]!}
        amount={value ?? amounts[index]}
        onAmountChange={(next) => setAmount(index, next)}
        approxUsdLabel={exact(typedUsd[index]!)}
        assetLabel={symbols[index]!}
        assetSymbol={symbols[index]}
        amountDecimals={decimals?.[index]}
        readOnly={readOnly}
        balanceLabel={readOnly || guest ? undefined : "Balance"}
        balanceValue={readOnly || guest ? undefined : balanceText(index)}
        onMax={readOnly || guest ? undefined : fillMax(index)}
        variant="raised"
      />
    ) : null

  return (
    <div className="flex flex-col gap-1" data-testid="pool-increase">
      {positions.length > 1 && stage === "configure" ? (
        // More than one pledged NFT: pick by value, never by its id.
        <div className="mb-1 flex flex-wrap gap-2" role="radiogroup" aria-label={t("Choose a position")}>
          {positions.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="radio"
              aria-checked={position?.id === entry.id}
              onClick={() => {
                setPositionId(entry.id)
                setQuote(null)
              }}
              className={cn(
                "whitespace-nowrap rounded-full border px-3 py-1 text-[12px] transition-colors",
                position?.id === entry.id ? "border-foreground text-foreground" : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {compact(valuesUsd?.[entry.id] ?? 0)}
            </button>
          ))}
        </div>
      ) : null}

      {stage === "submitted" ? (
        <ActionProcessingStage verb="Increase" preview={processingPreview} onClose={reset} stage="submitted" />
      ) : null}

      {stage === "success" && success ? <ActionSuccessStage success={success} onPrimary={reset} networkCost="borrow-increase" /> : null}

      {stage === "review" && quotedPreview ? (
        <ActionReviewStage
          title="Review increase"
          leadBeforeAfter
          hideHeader
          preview={quotedPreview}
          amountLabel={symbols?.[1]}
          contextCard={tokenCard(0, true, quote?.expected[0])}
          primaryLabel="Increase"
          onPrimary={() => void send()}
          onSecondary={() => setStage("configure")}
          primaryPending={busy}
          blockedReason={failure}
          networkCost="borrow-increase"
          liveGas={liveGas}
        />
      ) : null}

      {stage === "configure" ? (
        <ActionConfigureStage
          stage="configure"
          verb="Increase"
          amount={amounts[0]}
          onAmountChange={(value) => setAmount(0, value)}
          inputLabel={symbols?.[0]}
          assetSymbol={symbols?.[0]}
          // The token's pill with its icon, as on every other amount card: read-only, no picker.
          hideAssetSelector={!symbols}
          amountUsdLabel={exact(typedUsd[0]!)}
          preview={preview}
          showBalance={Boolean(symbols)}
          balanceLabel="Balance"
          amountDecimals={decimals?.[0]}
          balanceValue={balanceText(0)}
          onMax={fillMax(0)}
          belowAmountSlot={tokenCard(1, false)}
          onPrimary={() => void review()}
          isPending={busy}
          outcome={failure ? { tone: "error", title: "Action unavailable", message: failure } : null}
          amountRequired={false}
          singlePrimaryCta
          networkCost="borrow-increase"
          // With nothing pledged, the button says so as Remove's does: "Pledge LP" there read as the tab's own action.
          nextStep={
            !position && onPledge
              ? { reason: STATUS_LINES.noLpPledged }
              : !position
                ? { reason: STATUS_LINES.nothingToPledge }
                : !symbols
                  ? { reason: "Price unavailable" }
                  : null
          }
          unavailableReason={frozenReason}
          unavailablePending={frozenPending}
        />
      ) : null}
    </div>
  )
}

/** The chain's own reason (viem's short message, e.g. the revert reason) before the generic line: never "check the network" for a revert. */
/** The router's `addLiquidity` call of a quoted increase, its pull built for `wallet`: the one call send and the fee read share. */
async function increaseCall(
  chain: RouterChain,
  wallet: RouterWallet,
  routers: { borrowRouter: Address; permit2: Address },
  quote: Quote,
  deadline: bigint,
): Promise<{ to: Address; data: Hex }> {
  const pull = await buildPull({
    chain,
    wallet,
    spender: routers.borrowRouter,
    permit2: routers.permit2,
    legs: [
      { token: quote.tokens[0], amount: quote.amounts[0] },
      { token: quote.tokens[1], amount: quote.amounts[1] },
      { token: quote.feeToken, amount: quote.fee },
    ],
    deadline,
  })
  const data = encodeFunctionData({
    abi: avanaBorrowRouterAbi,
    functionName: "addLiquidity",
    args: [quote.adapter, quote.positionKey, quote.amounts, quote.feeReserveId, quote.fee, pull],
  })
  return { to: routers.borrowRouter, data }
}

/** The gas of the calls a quoted increase sends from `account`, read from the chain without sending anything (live-gas.ts). */
async function increaseGasUnits(account: Address, quote: Quote): Promise<number | null> {
  const routers = routerAddresses(quote.chainId)
  const client = chainPublicClient(quote.chainId)
  if (!routers || !client) return null
  const chain = viemRouterChain(client)
  const { liveActionGasUnits } = await import("@/app/lib/routers/live-gas")
  return liveActionGasUnits({
    account,
    run: async (wallet) => {
      const deadline = (await chain.latestBlockTimestamp()) + actionDeadlineSeconds()
      const sender = await wallet(quote.chainId)
      return sendRouterCall({ chain, wallet: sender, call: await increaseCall(chain, sender, routers, quote, deadline) })
    },
    chain: () => chain,
    callMode: (chainId) => sendCallMode(chainId, "action"),
  })
}

function increaseFailure(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "shortMessage" in error && typeof error.shortMessage === "string" && error.shortMessage) {
    return error.shortMessage
  }
  return error instanceof Error && error.message ? error.message : fallback
}

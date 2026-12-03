"use client"

import { actionDeadlineSeconds } from "@/app/lib/settings/app-settings"
import { useRef, useState, type FormEvent } from "react"
import { decodeFunctionResult, encodeFunctionData, formatUnits, parseAbi, parseUnits, type Address, type Hex } from "viem"
import { aaveAdapterAbi, avanaBorrowRouterAbi } from "@avana/protocol/abis"
import { encodeAddLiquidity } from "@avana/protocol/calldata"
import { Button } from "@/components/ui/button"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { adapterFor, chainBorrowRefs, requestBorrowPositionsRefresh } from "@/app/lib/borrow-system/chain-refs"
import { connectedBorrowWallet, viemRouterChain } from "@/app/lib/borrow-system/chain-execution-viem"
import { lpValueFee } from "@/app/lib/borrow-system/current-actions"
import { frontendFeeRules } from "@/app/lib/fees/front-end-fee"
import { formatTokenAmount } from "@/app/lib/format"
import { buildPull } from "@/app/lib/routers/pull"
import { ROUTERS_UNAVAILABLE, routerAddresses } from "@/app/lib/routers/router-addresses"
import { sendRouterCall } from "@/app/lib/routers/send"
import type { UserCollateralPosition } from "@/app/lib/borrow-system/model"
import { useTransactAccess } from "@/app/lib/transact-access"
import { useTranslation } from "@/app/lib/i18n/use-translation"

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

/** How long the increase's signature stays valid on chain. */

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
}

function units(value: string, decimals: number, invalid: string) {
  const input = value.trim()
  if (!input) return 0n
  if (!/^\d+(\.\d+)?$/.test(input) || (input.split(".")[1]?.length ?? 0) > decimals) {
    throw new Error(invalid)
  }
  return parseUnits(input, decimals)
}

export function PledgedLiquidityIncrease({
  wallet, marketId, positions,
}: {
  wallet: string
  marketId: string
  positions: readonly UserCollateralPosition[]
}) {
  const { t } = useTranslation()
  const access = useTransactAccess()
  const [positionId, setPositionId] = useState(positions.length === 1 ? positions[0]?.id ?? "" : "")
  const [amounts, setAmounts] = useState<[string, string]>(["", ""])
  const [quote, setQuote] = useState<Quote | null>(null)
  const [status, setStatus] = useState("")
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const refs = chainBorrowRefs(wallet)
  // The NFT's own band market (its recorded market); the pool's canonical band until one is chosen.
  const bandSlug = positions.find((position) => position.id === positionId)?.marketId ?? marketId
  const market = refs?.markets?.find((row) => row.poolSlug === bandSlug)
  const symbols = market?.tokenSymbols

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (pending.current || access !== "ready") return
    pending.current = true
    setBusy(true)
    setStatus("")
    try {
      if (!market || !refs || market.tokens?.length !== 2 || market.tokenDecimals?.length !== 2 || !symbols) throw new Error(t("Market details are still loading."))
      const adapter = adapterFor(refs, market)
      const positionKey = positions.find((position) => position.id === positionId)?.positionKey
      if (!adapter || !positionKey) throw new Error(t("Choose the pledged position to increase."))
      const client = chainPublicClient(market.chainId)
      if (!client) throw new Error(t("This network is not available."))
      const [token0, token1] = market.tokens as readonly [Address, Address]
      const [decimals0, decimals1] = market.tokenDecimals as readonly [number, number]
      const to = adapter.aaveAdapter as Address
      const account = wallet as Address
      if (quote) {
        if (Date.now() >= quote.expiresAt) throw new Error(t("The quote expired. Review the increase again."))
        const routers = routerAddresses(quote.chainId)
        if (!routers) throw new Error(t(ROUTERS_UNAVAILABLE))
        const signer = await connectedBorrowWallet(quote.chainId)
        if (signer?.account.toLowerCase() !== wallet.toLowerCase()) throw new Error(t("Connect this wallet on the position's network."))
        // One router transaction: both tokens and the fee pulled with one signature, the fee inside the same call.
        const chain = viemRouterChain(client)
        const deadline = (await chain.latestBlockTimestamp()) + actionDeadlineSeconds()
        const pull = await buildPull({
          chain,
          wallet: signer,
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
        const sent = await sendRouterCall({ chain, wallet: signer, call: { to: routers.borrowRouter, data } }).catch((error: unknown) => {
          if (error instanceof Error && error.name === "RouterCallRejectedError") throw new Error(t("The chain could not quote this increase. Check the amounts and your balances."))
          throw error
        })
        if (sent.status !== "success") throw new Error(t("The transaction reverted. Review a fresh quote."))
        setQuote(null)
        setAmounts(["", ""])
        setStatus(t("Liquidity increased."))
        requestBorrowPositionsRefresh()
        return
      }
      const invalid = t("Enter a nonnegative amount within the token's precision.")
      const amount0Desired = units(amounts[0], decimals0, invalid)
      const amount1Desired = units(amounts[1], decimals1, invalid)
      if (amount0Desired === 0n && amount1Desired === 0n) throw new Error(t("Enter at least one amount."))
      const increase = { positionKey, amount0Desired, amount1Desired }
      const approvals = ([[token0, amount0Desired], [token1, amount1Desired]] as const).flatMap(([token, amount]) =>
        amount > 0n ? [{ to: token, data: encodeFunctionData({ abi: approvalAbi, functionName: "approve", args: [adapter.lpVault as Address, amount] }) }] : [],
      )
      const simulation = await client.simulateCalls({
        account,
        calls: [...approvals, { to, data: encodeAddLiquidity({ ...increase, amount0Min: 0n, amount1Min: 0n }) }],
      })
      const result = simulation.results.at(-1)
      if (simulation.results.some((leg) => leg.status !== "success") || result?.status !== "success" || !result.data) {
        throw new Error(t("The chain could not quote this increase. Check the amounts and your balances."))
      }
      const [liquidity, , used0, used1] = decodeFunctionResult({ abi: aaveAdapterAbi, functionName: "addLiquidity", data: result.data })
      if (liquidity <= 0n) throw new Error(t("These amounts would add no liquidity."))
      const amount0Min = minimum(used0)
      const amount1Min = minimum(used1)
      // The fee is charged on the value added, as a pledge of it, in a debt reserve of the market's Spoke (USDC first).
      const priceOf = (token: Address) =>
        BigInt(refs.tokenPrices?.find((p) => p.chainId === market.chainId && p.token.toLowerCase() === token.toLowerCase())?.priceUsd8 ?? "0")
      const addedUsd6 =
        (used0 * priceOf(token0)) / (100n * tokenScale(decimals0)) + (used1 * priceOf(token1)) / (100n * tokenScale(decimals1))
      const reserves = refs.debtReserves.filter((r) => r.chainId === market.chainId && r.spoke.toLowerCase() === market.spoke.toLowerCase())
      const { fee, feeReserveId, feeToken } = lpValueFee(frontendFeeRules(), "pledge", addedUsd6, reserves)
      const feeReserve = reserves.find((r) => BigInt(r.reserveId) === feeReserveId)
      setQuote({
        chainId: market.chainId,
        expiresAt: Date.now() + 60_000,
        adapter: to,
        positionKey,
        tokens: [token0, token1],
        amounts: [amount0Desired, amount1Desired, amount0Min, amount1Min],
        feeReserveId,
        fee,
        feeToken,
        feeLabel: formatTokenAmount(Number(formatUnits(fee, feeReserve?.decimals ?? 6)), (feeReserve?.assetSlug ?? "").toUpperCase()),
        expected: [tokenLabel(used0, decimals0), tokenLabel(used1, decimals1)],
        min: [tokenLabel(amount0Min, decimals0), tokenLabel(amount1Min, decimals1)],
      })
    } catch (error) {
      setQuote(null)
      setStatus(error instanceof Error && !("shortMessage" in error) ? error.message : t("The increase could not be completed. Check the network and try again."))
    } finally {
      setBusy(false)
      pending.current = false
    }
  }

  return (
    <form className="space-y-3 rounded-2xl border border-border p-4" onSubmit={(event) => void submit(event)}>
      <label className="block text-sm">
        {t("Pledged position")}
        <select className="mt-1 w-full rounded-lg border border-border bg-background p-2" disabled={busy} value={positionId} onChange={(event) => { setPositionId(event.target.value); setQuote(null) }}>
          <option value="">{t("Choose a position")}</option>
          {positions.map((position) => (
            <option key={position.id} value={position.id}>{t("Position …{id}").replace("{id}", position.positionKey?.slice(-6) ?? "")}</option>
          ))}
        </select>
      </label>
      {(symbols ?? [1, 2].map((n) => t("Token {number}").replace("{number}", String(n)))).map((symbol, i) => (
        <label key={i} className="block text-sm">
          {t("{symbol} amount").replace("{symbol}", symbol)}
          <input className="mt-1 w-full rounded-lg border border-border bg-background p-2" inputMode="decimal" placeholder="0" disabled={busy} value={amounts[i]} onChange={(event) => {
            setQuote(null)
            setAmounts(i === 0 ? [event.target.value, amounts[1]] : [amounts[0], event.target.value])
          }} />
        </label>
      ))}
      {quote ? (
        <p className="text-sm">
          {t(
            "Expected to add {amount0} {symbol0} and {amount1} {symbol1}. Minimums at 1% slippage are {min0} and {min1}.",
          )
            .replace("{amount0}", quote.expected[0])
            .replace("{symbol0}", symbols?.[0] ?? "")
            .replace("{amount1}", quote.expected[1])
            .replace("{symbol1}", symbols?.[1] ?? "")
            .replace("{min0}", quote.min[0])
            .replace("{min1}", quote.min[1])}
          <br />
          {t("Avana Platform Fee")}: {quote.feeLabel}
        </p>
      ) : null}
      {status ? <p role="status" className="text-sm">{status}</p> : null}
      <Button type="submit" className="w-full" disabled={busy || !positionId || access !== "ready"}>
        {busy ? t("Working…") : quote ? t("Increase liquidity") : t("Review increase")}
      </Button>
    </form>
  )
}

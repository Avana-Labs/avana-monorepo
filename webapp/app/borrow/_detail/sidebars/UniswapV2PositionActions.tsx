"use client"

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react"
import { encodeFunctionData, formatUnits, parseAbi, parseUnits, type Address } from "viem"
import { api } from "@/convex/_generated/api"
import { Button } from "@/components/ui/button"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { connectedBorrowWallet, tiedWallet, viemRouterChain } from "@/app/lib/borrow-system/chain-execution-viem"
import { followSendShowing } from "@/app/lib/routers/held-send"
import { useHeldSendHere } from "@/app/lib/routers/use-held-send"
import { isSendCancelled, sendMessageOf, STILL_PENDING, STILL_PENDING_UNTRACKED } from "@/app/lib/routers/send-messages"
import { isUserRejection } from "@/app/lib/routers/user-rejection"
import { CANCELLED_REASON } from "@/app/lib/routers/wallet-steps"
import { requestBorrowPositionsRefresh } from "@/app/lib/borrow-system/chain-refs"
import { refreshWalletBalances, useWalletLpPositions } from "@/app/lib/swap-system/use-convex-wallet-balances"
import { useOptionalWalletGate } from "@/app/lib/web3/wallet-gate"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"
import { cutDecimals, localizeDecimalInput } from "@/app/lib/action-system/amount-input"
import { useAmountInput } from "@/app/components/action-page/use-amount-input"

const wrapperAbi = parseAbi([
  "function POSITIONS() view returns (address)",
  "function positions(uint256) view returns (address pair, uint256 lpAmount)",
  "function wrap(address pair, uint256 amount, address to) returns (uint256 tokenId)",
  "function unwrap(uint256 tokenId, uint256 amount, address to)",
])
const lpAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address, uint256) returns (bool)",
])

export function UniswapV2PositionActions({ marketId, wallet }: { marketId: string; wallet: string }) {
  const { t } = useTranslation()
  const markets = useFastQuery(api.collateralMarkets.listLite, {})
  const market = markets?.find((row) => row.slug === marketId && row.active)
  const nfts = useWalletLpPositions(wallet)?.filter((row) => row.venue === "uniswap-v2" && row.market?.poolSlug === marketId) ?? []
  const [amount, setAmount] = useState("")
  const amountRef = useRef<HTMLInputElement>(null)
  const amountDisplay = localizeDecimalInput(amount)
  const onAmountInput = useAmountInput(amountRef, amountDisplay, (typed) => setAmount(cutDecimals(typed, 18)))
  const [tokenId, selectTokenId] = useState("")
  const [status, setStatus] = useState("")
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  // A send of this page still in flight (this tab's, or one a reload or another tab left): the buttons stay locked
  // until it lands, so it is never sent twice.
  const held = useHeldSendHere(busy)
  const locked = busy || Boolean(held)
  const isV2Market = market && "lpVault" in market && market.integrationKind === "uniswap-v2"
  const walletGate = useOptionalWalletGate()
  const activateWallet = walletGate?.activate
  useEffect(() => {
    if (isV2Market) activateWallet?.()
  }, [activateWallet, isV2Market])
  // The page stays mounted while hidden: "LP tokens wrapped." or the last error was still under the form when the pool
  // was opened again. The line clears when the page is hidden.
  useLayoutEffect(() => () => setStatus(""), [])
  if (!isV2Market) return null

  async function submit(event: FormEvent, action: "wrap" | "unwrap") {
    event.preventDefault()
    if (!market || !("lpVault" in market) || market.integrationKind !== "uniswap-v2" || pending.current || held) return
    pending.current = true
    setBusy(true)
    setStatus("")
    try {
      const [client, signer] = await Promise.all([
        chainPublicClient(market.chainId), connectedBorrowWallet(market.chainId),
      ])
      if (!client || signer?.account.toLowerCase() !== wallet.toLowerCase()) throw new Error(t("Connect your wallet on this market's network."))
      const owner = signer.account
      const pair = `0x${market.pool.slice(-40)}` as Address
      const wrapper = await client.readContract({ address: market.lpVault as Address, abi: wrapperAbi, functionName: "POSITIONS" })
      // Past the long wait the buttons stay locked and the wait goes on, so it is never sent twice.
      const send = (to: Address, data: `0x${string}`) =>
        followSendShowing(
          async (follower) => {
            const hash = await tiedWallet(signer, follower).sendTransaction({ to, data })
            if ((await viemRouterChain(client).waitForReceipt(hash)).status !== "success") throw new Error(t("The transaction reverted."))
          },
          (isHeld, held) => setStatus(isHeld ? t(held?.hash ? STILL_PENDING : STILL_PENDING_UNTRACKED) : ""),
        )
      if (action === "wrap") {
        if (!/^\d+(\.\d{1,18})?$/.test(amount.trim())) throw new Error(t("Enter an LP token amount with up to 18 decimal places."))
        const units = parseUnits(amount.trim(), 18)
        const balance = await client.readContract({ address: pair, abi: lpAbi, functionName: "balanceOf", args: [owner] })
        if (units <= 0n || units > balance) throw new Error(t("Enter an amount up to {amount} LP tokens.").replace("{amount}", formatUnits(balance, 18)))
        const approve = encodeFunctionData({ abi: lpAbi, functionName: "approve", args: [wrapper, units] })
        const wrap = encodeFunctionData({ abi: wrapperAbi, functionName: "wrap", args: [pair, units, owner] })
        // Never a wallet batch: the approval, then the wrap.
        await send(pair, approve)
        await send(wrapper, wrap)
        setAmount("")
        setStatus(t("LP tokens wrapped. Select the new position when pledging collateral."))
      } else {
        const position = nfts.find((row) => row.tokenId.toString() === tokenId)
        if (!position) throw new Error(t("Select a released position."))
        const [positionPair, units] = await client.readContract({ address: wrapper, abi: wrapperAbi, functionName: "positions", args: [position.tokenId] })
        if (positionPair.toLowerCase() !== pair.toLowerCase() || units === 0n) throw new Error(t("This position has no LP tokens for the market."))
        await send(wrapper, encodeFunctionData({ abi: wrapperAbi, functionName: "unwrap", args: [position.tokenId, units, owner] }))
        selectTokenId("")
        setStatus(t("LP tokens returned to your wallet."))
      }
      requestBorrowPositionsRefresh()
      refreshWalletBalances()
    } catch (error) {
      setStatus(
        isUserRejection(error) || isSendCancelled(error)
          ? t(CANCELLED_REASON)
          : sendMessageOf(error)
          ? t(sendMessageOf(error)!)
          : error instanceof Error && !("shortMessage" in error)
            ? error.message
            : t("The action could not be completed. Check your wallet and try again."),
      )
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <section className="mb-8 space-y-4 rounded-2xl border border-border p-4" aria-label={t("Uniswap v2 LP tokens")}>
      <h2 className={SECTION_TITLE_CLASS}>{t("Uniswap v2 LP tokens")}</h2>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => void submit(event, "wrap")}>
        <label className="space-y-1 text-sm">
          <span className="block">{t("LP token amount")}</span>
          <input className="rounded-lg border border-border bg-background p-2" inputMode="decimal" ref={amountRef} value={amountDisplay} onChange={onAmountInput} disabled={locked} />
        </label>
        <Button type="submit" disabled={locked || (walletGate && !walletGate.active) || !amount}>{t("Wrap LP tokens")}</Button>
      </form>
      {nfts.length ? (
        <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => void submit(event, "unwrap")}>
          <label className="space-y-1 text-sm">
            <span className="block">{t("Unpledged position")}</span>
            <select className="rounded-lg border border-border bg-background p-2" value={tokenId} onChange={(event) => selectTokenId(event.target.value)} disabled={locked}>
              <option value="">{t("Choose a position")}</option>
              {nfts.map((row) => <option key={row.tokenId.toString()} value={row.tokenId.toString()}>{t("Position #{id}").replace("{id}", row.tokenId.toString())}</option>)}
            </select>
          </label>
          <Button type="submit" disabled={locked || (walletGate && !walletGate.active) || !tokenId}>{t("Unwrap LP tokens")}</Button>
        </form>
      ) : null}
      {held && !busy ? (
        <p role="status" className="text-sm">{t(held.hash ? STILL_PENDING : STILL_PENDING_UNTRACKED)}</p>
      ) : status ? (
        <p role="status" className="text-sm">{status}</p>
      ) : null}
    </section>
  )
}

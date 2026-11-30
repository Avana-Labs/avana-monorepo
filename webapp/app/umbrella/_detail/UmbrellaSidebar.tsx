"use client"

import { useState } from "react"
import { formatUnits, parseUnits } from "viem"
import { DetailActionTabs } from "@/app/components/detail-action-tabs"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { ActionConfigureStage } from "@/app/components/action-page/action-configure-stage"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { ActionProcessingStage } from "@/app/components/action-page/action-processing-stage"
import { ActionSuccessStage } from "@/app/components/action-page/action-success-stage"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  assetAmount,
  cooldownStatus,
  rewardValueUsd,
  useUmbrella,
  type UmbrellaActionKind,
} from "@/app/lib/umbrella/session"
import { UmbrellaRiskMetrics } from "./UmbrellaCoverage"
import { duration, formatPct, formatUsd, tokenAmount } from "./format"

const tabs = [
  { id: "stake", label: "Stake" },
  { id: "claim", label: "Claim" },
  { id: "cooldown", label: "Cooldown" },
  { id: "unstake", label: "Unstake" },
] as const
const titles = { stake: "Stake", claim: "Claim rewards", cooldown: "Start cooldown", unstake: "Unstake" }

export function enteredAmount(value: string, decimals: number) {
  if (!/^\d*(?:\.\d+)?$/.test(value) || (value.split(".")[1]?.length ?? 0) > decimals) return 0n
  return parseUnits(value || "0", decimals)
}

/** The sandbox's inline four-tab action rail using the deployed V4 contracts. */
export function UmbrellaSidebar({
  marketId,
  onMarketChange,
  initialTab = "stake",
}: {
  marketId: string
  onMarketChange: (id: string) => void
  initialTab?: UmbrellaActionKind
}) {
  const { t } = useTranslation()
  const session = useUmbrella()
  const [tab, setTab] = useState<UmbrellaActionKind>(initialTab)
  const [input, setInput] = useState("")
  const [review, setReview] = useState(false)
  const entry = session.entries.find((item) => item.id === marketId) ?? session.entries[0]
  const market = entry?.market
  const position = entry?.position
  const currentTransaction = session.transaction?.marketId === entry?.id ? session.transaction : undefined
  const title = titles[tab]

  function chooseTab(next: UmbrellaActionKind) {
    if (session.busy) return
    setTab(next)
    setInput("")
    setReview(false)
    session.clearTransaction()
  }

  if (!entry || !market)
    return (
      <p role="status" className="py-4 text-sm text-muted-foreground">
        {t("Market data is unavailable. Retrying automatically.")}
      </p>
    )
  const decimals = market.decimals
  const maxStake = position ? (position.balance < position.maxDeposit ? position.balance : position.maxDeposit) : 0n
  const limit = tab === "stake" ? maxStake : (position?.maxWithdraw ?? 0n)
  const claimValue = rewardValueUsd(entry)
  const amount = tab === "cooldown" ? (position?.staked ?? 0n) : enteredAmount(input, decimals)
  const status = cooldownStatus(position)
  const canCooldown = !!position?.shares && (status === "idle" || status === "expired")
  const hasRewards = position?.rewards.some((reward) => reward.amount > 0n) ?? false
  const blockedReason =
    entry.marketError || entry.walletError
      ? "Market data is unavailable. Retrying automatically."
      : tab === "stake" && !market.active
        ? "This coverage scope is inactive."
        : tab === "claim" && !hasRewards
          ? "No rewards to claim"
          : tab === "cooldown" && !canCooldown
            ? "Start a new cooldown when the current window has closed."
            : tab === "unstake" && status !== "ready"
              ? status === "expired"
                ? "Withdrawal window expired. Restart cooldown."
                : "Complete cooldown before withdrawing."
              : (tab === "stake" || tab === "unstake") && (amount <= 0n || amount > limit)
                ? amount <= 0n
                  ? "Enter a positive amount within the token precision."
                  : "Amount exceeds the available balance."
                : null
  const allowed = !!session.account && !!position && !blockedReason && !session.busy
  const price = Number(market.priceUsd8) / 1e8
  const amountUsd = tab === "claim" ? claimValue : assetAmount(amount, decimals) * price
  const underlyingRewards = position?.rewards.every(
    (reward) => reward.token.toLowerCase() === entry.deployments[0].asset.toLowerCase(),
  )
  const displayAmount =
    tab === "cooldown"
      ? formatUnits(position?.staked ?? 0n, decimals)
      : tab === "claim"
        ? underlyingRewards
          ? formatUnits(position?.rewards.reduce((sum, reward) => sum + reward.amount, 0n) ?? 0n, decimals)
          : "–"
        : input
  const amountLabel =
    tab === "claim"
      ? position?.rewards.map((reward) => tokenAmount(reward.amount, reward.decimals, reward.symbol)).join(", ") || "–"
      : tokenAmount(amount, decimals, market.symbol)
  const preview: ActionPreviewUi = {
    allowed,
    amountLabel,
    amountValue: displayAmount,
    assetLabel: market.symbol,
    assetSymbol: market.symbol,
    amountUsd: amountUsd ?? undefined,
    amountUsdLabel: formatUsd(amountUsd),
    rateLabel: tab === "claim" ? "Claim total" : "Reward APR",
    rateValue: tab === "claim" ? formatUsd(claimValue) : formatPct(market.rewardApr),
    marketLabel: "Covered reserve",
    marketValue: `${market.symbol} Hub Reserve`,
    balanceLabel: tab === "stake" ? "Wallet balance" : "Staked balance",
    balanceValue: position
      ? tokenAmount(tab === "stake" ? position.balance : position.staked, decimals, market.symbol)
      : "–",
    maxAmount: assetAmount(limit, decimals),
    metrics: [
      { id: "cooldown", label: "Cooldown", value: duration(market.cooldown) },
      { id: "withdrawal-window", label: "Withdrawal window", value: duration(market.window) },
    ],
    platformFeeLabel: "–",
    blockedReason,
    validationErrors: [],
    risk:
      tab === "stake"
        ? {
            level: "warning",
            title: "Slashing risk",
            message: "Your stake can lose value when Umbrella covers eligible deficits, including during cooldown.",
          }
        : null,
    warnings:
      tab === "cooldown"
        ? ["Cooldown applies to your full staking balance. Stake remains slashable during cooldown."]
        : [],
  }

  async function submit() {
    if (!allowed) return
    if (!(await session.act(entry, tab, amount))) setReview(false)
  }

  return (
    <div className="flex w-full flex-col" aria-label={t("Umbrella actions")}>
      <DetailActionTabs items={tabs} value={tab} onChange={chooseTab} ariaLabel={t("Umbrella actions")} />
      <div className="mt-2">
        <ActionPageShell title={title} hideTitle hideClose mode="embedded" density="sidebar">
          {session.busy && currentTransaction ? (
            <ActionProcessingStage
              verb={title}
              preview={preview}
              closeHref="/umbrella"
              stage={currentTransaction.phase === "wallet" ? "wallet_sign" : "submitted"}
            />
          ) : currentTransaction?.phase === "confirmed" ? (
            <ActionSuccessStage
              success={{
                title: `${currentTransaction.label} confirmed`,
                description: "Your transaction was confirmed on-chain.",
                receiptHash: currentTransaction.hash ?? null,
                receiptChainId: entry.deployments[0].chainId,
                metrics: [],
                primaryCtaLabel: "Done",
                primaryCtaHref: "/umbrella",
                secondaryCtaLabel: "Done",
              }}
              onPrimary={() => {
                session.clearTransaction()
                setInput("")
                setReview(false)
              }}
              onSecondary={() => {
                session.clearTransaction()
                setInput("")
                setReview(false)
              }}
            />
          ) : review ? (
            <ActionReviewStage
              title={`Review ${title.toLowerCase()}`}
              subtitle="Confirm the details below before signing."
              preview={preview}
              primaryLabel={title}
              onPrimary={() => void submit()}
              onSecondary={() => setReview(false)}
              blockedReason={blockedReason}
              primaryPending={session.busy}
            />
          ) : (
            <ActionConfigureStage
              stage="configure"
              verb={title}
              inputLabel={title}
              amount={displayAmount}
              onAmountChange={setInput}
              preview={preview}
              assetSymbol={market.symbol}
              assetOptions={session.entries
                .filter((item) => item.market)
                .map((item) => ({ id: item.id, label: item.market!.symbol, symbol: item.market!.symbol }))}
              selectedAssetId={entry.id}
              onAssetSelect={(id) => {
                if (!session.busy) {
                  onMarketChange(id)
                  setInput("")
                  setReview(false)
                  session.clearTransaction()
                }
              }}
              onPrimary={() => {
                if (allowed) setReview(true)
              }}
              onSecondary={() => setInput("")}
              singlePrimaryCta
              amountReadOnly={tab === "claim" || tab === "cooldown"}
              showBalance
              balanceLabel={preview.balanceLabel}
              balanceValue={preview.balanceValue}
              onMax={() => setInput(formatUnits(limit, decimals))}
              detailsSlot={<UmbrellaRiskMetrics entry={entry} />}
              deferDetailsUntilAmount
              animateDetails={false}
              allowAssetSwitchWhenReadOnly
              outcome={
                currentTransaction?.error
                  ? { tone: "error", title: "Transaction failed", message: currentTransaction.error }
                  : null
              }
            />
          )}
        </ActionPageShell>
      </div>
    </div>
  )
}

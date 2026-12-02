"use client"

import { maxFillAmount, tokenInputDecimals } from "@/app/lib/action-system/amount-input"
import { useEffect, useState } from "react"
import { formatUnits, parseUnits } from "viem"
import { ActionIcon } from "@/app/components/action-icon"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { DetailActionTabs } from "@/app/components/detail-action-tabs"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { ActionConfigureStage } from "@/app/components/action-page/action-configure-stage"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { ActionProcessingStage } from "@/app/components/action-page/action-processing-stage"
import { ActionSuccessStage, isSimulatedHash } from "@/app/components/action-page/action-success-stage"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"
import { formatActionFeeSummary } from "@/app/lib/action-system/formatters"
import { formatTokenAmount } from "@/app/lib/format"
import { frontendFeeBps } from "@/app/lib/fees/front-end-fee"
import { UMBRELLA_FEE_ACTIONS } from "@/app/lib/umbrella/fees"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { isSandboxPage } from "@/app/lib/network-mode/client"
import { resetWalletStepProgress, type WalletStep } from "@/app/lib/routers/wallet-steps"
import {
  assetAmount,
  rewardValueUsd,
  useUmbrella,
  type UmbrellaActionKind,
  type UmbrellaEntry,
  type UmbrellaTransaction,
} from "@/app/lib/umbrella/session"
import { Button } from "@/components/ui/button"
import { UmbrellaRiskMetrics } from "./UmbrellaCoverage"
import { cooldownView } from "./cooldown"
import { duration, formatPct, formatUsd, tokenAmount } from "./format"

const tabs = [
  { id: "stake", label: "Stake" },
  { id: "claim", label: "Claim" },
  { id: "cooldown", label: "Cooldown" },
  { id: "unstake", label: "Unstake" },
] as const
const titles: Record<UmbrellaTransaction["action"], string> = {
  stake: "Stake",
  claim: "Claim rewards",
  cooldown: "Start cooldown",
  unstake: "Unstake",
  stakeSupply: "Stake",
  withdrawSupply: "Withdraw",
}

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
  // The text a Max click filled in: while the field still reads it, the action uses the exact limit, so the rounded
  // display never leaves dust behind.
  const [maxFilled, setMaxFilled] = useState<{ text: string; amount: bigint } | null>(null)
  const [review, setReview] = useState(false)
  const entry = session.entries.find((item) => item.id === marketId) ?? session.entries[0]
  const market = entry?.market
  const position = entry?.position
  const currentTransaction = session.transaction?.marketId === entry?.id ? session.transaction : undefined
  const title = titles[tab]
  const activeTitle = titles[currentTransaction?.action ?? tab]
  const maxedAmount = maxFilled && input === maxFilled.text ? maxFilled.amount : null
  const walletSteps = useUmbrellaWalletSteps(review ? entry : undefined, session.account, tab, input, maxedAmount)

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
  // A stake pays its front-end fee in the hub asset on top of the amount, so the wallet must hold both.
  const stakeFeeBps = BigInt(frontendFeeBps("stake"))
  const balanceAfterFee = position ? (position.balance * 10_000n) / (10_000n + stakeFeeBps) : 0n
  const maxStake = position ? (balanceAfterFee < position.maxDeposit ? balanceAfterFee : position.maxDeposit) : 0n
  const limit = tab === "stake" ? maxStake : (position?.maxWithdraw ?? 0n)
  const claimValue = rewardValueUsd(entry)
  const price = Number(market.priceUsd8) / 1e8
  const amount =
    tab === "cooldown"
      ? (position?.staked ?? 0n)
      : maxedAmount !== null
        ? maxedAmount < limit
          ? maxedAmount
          : limit
        : enteredAmount(input, decimals)
  const cooldown = cooldownView(t, market, position)
  const status = cooldown.status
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
  const amountUsd = tab === "claim" ? claimValue : assetAmount(amount, decimals) * price
  const underlyingRewards = position?.rewards.every(
    (reward) => reward.token.toLowerCase() === entry.deployments[0].asset.toLowerCase(),
  )
  const displayAmount =
    tab === "cooldown"
      ? formatTokenAmount(assetAmount(position?.staked ?? 0n, decimals))
      : tab === "claim"
        ? underlyingRewards
          ? formatTokenAmount(
              assetAmount(position?.rewards.reduce((sum, reward) => sum + reward.amount, 0n) ?? 0n, decimals),
            )
          : "—"
        : input
  const amountLabel =
    tab === "claim"
      ? position?.rewards.map((reward) => tokenAmount(reward.amount, reward.decimals, reward.symbol)).join(", ") || "—"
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
      : "—",
    maxAmount: assetAmount(limit, decimals),
    metrics:
      tab === "cooldown" || tab === "unstake"
        ? [
            { id: "cooldown-status", label: "Cooldown status", value: cooldown.label },
            { id: "cooldown", label: cooldown.cooldownLabel, value: cooldown.cooldown },
            { id: "withdrawal-window", label: cooldown.windowLabel, value: cooldown.window },
          ]
        : [
            { id: "cooldown", label: "Cooldown period", value: duration(market.cooldown) },
            { id: "withdrawal-window", label: "Unstake window", value: duration(market.window) },
          ],
    // Q-409: 10 bps of the amount staked, unstaked or claimed in the hub asset; the cooldown moves no tokens and is free.
    platformFeeLabel: formatActionFeeSummary(UMBRELLA_FEE_ACTIONS[tab] ?? "cooldown", amountUsd ?? 0),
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
    ...(walletSteps ? { walletSteps } : {}),
  }

  async function submit() {
    if (!allowed) return
    resetWalletStepProgress()
    if (!(await session.act(entry, tab, amount))) setReview(false)
  }

  function reset() {
    session.clearTransaction()
    setInput("")
    setReview(false)
  }

  const confirmedTitle = ({ action, amount }: UmbrellaTransaction) => {
    const messages = {
      stake: t("Staked {amount}"),
      stakeSupply: t("Staked {amount}"),
      unstake: t("Unstaked {amount}"),
      withdrawSupply: t("Withdrew {amount}"),
      cooldown: t("Cooldown started"),
      claim: t("Rewards claimed"),
    }
    return messages[action].replace("{amount}", tokenAmount(amount, decimals, market.symbol))
  }

  return (
    <div className="flex w-full flex-col" aria-label={t("Umbrella actions")}>
      <DetailActionTabs items={tabs} value={tab} onChange={chooseTab} ariaLabel={t("Umbrella actions")} />
      {!review && (!currentTransaction || currentTransaction.phase === "error") ? (
        <SuppliedShares entry={entry} />
      ) : null}
      <div className="mt-2">
        <ActionPageShell title={title} hideTitle hideClose mode="embedded" density="sidebar">
          {session.busy && currentTransaction ? (
            <ActionProcessingStage
              verb={activeTitle}
              preview={preview}
              closeHref="/umbrella"
              stage={currentTransaction.phase === "wallet" ? "wallet_sign" : "submitted"}
            />
          ) : currentTransaction?.phase === "confirmed" ? (
            <ActionSuccessStage
              success={{
                title: confirmedTitle(currentTransaction),
                description: isSimulatedHash(currentTransaction.hash)
                  ? "Your simulated transaction was recorded in Sandbox."
                  : "Your transaction was confirmed on-chain.",
                receiptHash: currentTransaction.hash ?? null,
                receiptChainId: entry.deployments[0].chainId,
                receiptContext: currentTransaction.amount
                  ? {
                      verb: activeTitle,
                      amountLabel: tokenAmount(currentTransaction.amount, decimals, market.symbol),
                      amountUsd: assetAmount(currentTransaction.amount, decimals) * price,
                      rateLabel: "",
                      rateValue: "",
                      marketValue: preview.marketValue,
                    }
                  : undefined,
                metrics: [],
                primaryCtaLabel: "Done",
                primaryCtaHref: "/umbrella",
              }}
              onPrimary={reset}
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
              onMax={() => {
                const filled = maxFillAmount(formatUnits(limit, decimals), tokenInputDecimals(price, decimals))
                setInput(filled)
                setMaxFilled({ text: filled, amount: limit })
              }}
              detailsSlot={
                tab === "cooldown" || tab === "unstake" ? (
                  <div className="space-y-3">
                    <CooldownState entry={entry} />
                    <UmbrellaRiskMetrics entry={entry} />
                  </div>
                ) : (
                  <UmbrellaRiskMetrics entry={entry} />
                )
              }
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

/**
 * The wallet prompts of the reviewed stake or unstake (`planUmbrellaWalletSteps`), read once per reviewed amount; null
 * before they are read, on Sandbox pages, and for actions without a router pull.
 */
function useUmbrellaWalletSteps(
  entry: UmbrellaEntry | undefined,
  account: string | null,
  tab: UmbrellaActionKind,
  input: string,
  maxedAmount: bigint | null,
) {
  const market = entry?.market
  const amount = maxedAmount ?? (market ? enteredAmount(input, market.decimals) : 0n)
  const key =
    entry && market && account && (tab === "stake" || tab === "unstake") && amount > 0n && !isSandboxPage()
      ? `${entry.id}:${account}:${tab}:${amount}`
      : null
  const [planned, setPlanned] = useState<{ key: string; steps: WalletStep[] | null } | null>(null)
  useEffect(() => {
    if (!key || !entry || !market || !account) return
    let cancelled = false
    void import("@/app/lib/umbrella/chain")
      .then((chain) =>
        chain.planUmbrellaWalletSteps(entry.deployments[0], account as `0x${string}`, tab, amount, market.symbol, BigInt(market.priceUsd8 ?? 0)),
      )
      .then((steps) => {
        if (!cancelled) setPlanned({ key, steps })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
    // `key` names the entry, account, action and amount the plan is read for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return planned?.key === key ? planned.steps : null
}

/** The selected reserve's live cooldown, from the same view as the cooldown card. */
function CooldownState({ entry }: { entry: UmbrellaEntry }) {
  const { t } = useTranslation()
  const view = cooldownView(t, entry.market!, entry.position)
  return (
    <div className="space-y-3 rounded-radius-xl bg-field-bottom px-4 py-4" data-testid="umbrella-cooldown-state">
      {[
        [t("Cooldown status"), view.label],
        [view.cooldownLabel, view.cooldown],
        [view.windowLabel, view.window],
      ].map(([label, value]) => (
        <div className="flex items-center justify-between gap-3" key={label}>
          <span className="text-[14px] text-muted-foreground">{label}</span>
          <span className="text-[15px] font-semibold tabular-nums">{value}</span>
        </div>
      ))}
    </div>
  )
}

/** TokenizationSpoke supply shares in the wallet that are not staked, with actions to stake or redeem them. */
function SuppliedShares({ entry }: { entry: UmbrellaEntry }) {
  const { t } = useTranslation()
  const session = useUmbrella()
  const market = entry.market!
  const idle = entry.position?.idle ?? 0n
  if (!idle) return null
  const disabled = !session.account || session.busy
  return (
    <div className="mt-2 rounded-radius-xl bg-field-bottom px-4 py-4" data-testid="umbrella-supplied-shares">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-[14px] text-muted-foreground">
          {t("Supplied, not staked")}
          <ActionMetricHelp
            text={t("Aave V4 supply in your wallet that is not staked. Stake it or withdraw it to your wallet.")}
            topic={t("Supplied, not staked")}
          />
        </span>
        <span className="text-[15px] font-semibold tabular-nums">
          {tokenAmount(idle, market.decimals, market.symbol)}
        </span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button
          size="sm"
          variant="brand-secondary"
          className="gap-2"
          disabled={disabled}
          onClick={() => void session.act(entry, "withdrawSupply", idle)}
        >
          <ActionIcon label="withdraw" />
          {t("Withdraw")}
        </Button>
        <Button
          size="sm"
          variant="brand"
          className="gap-2"
          disabled={disabled || !market.active || idle > (entry.position?.maxDeposit ?? 0n)}
          onClick={() => void session.act(entry, "stakeSupply", idle)}
        >
          <ActionIcon label="stake" />
          {t("Stake")}
        </Button>
      </div>
    </div>
  )
}

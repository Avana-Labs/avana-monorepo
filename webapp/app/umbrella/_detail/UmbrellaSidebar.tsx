"use client"

import { isWalletCancel } from "@/app/lib/routers/user-rejection"
import { maxFillAmount, tokenInputDecimals } from "@/app/lib/action-system/amount-input"
import { useEffect, useMemo, useState, type ReactNode } from "react"
import { formatUnits, parseUnits } from "viem"
import { DetailActionTabs } from "@/app/components/detail-action-tabs"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { ActionConfigureStage, type ActionNextStep } from "@/app/components/action-page/action-configure-stage"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { ActionProcessingStage } from "@/app/components/action-page/action-processing-stage"
import { ActionOutcomeBanner } from "@/app/components/action-page/action-banners"
import { STILL_PENDING, STILL_PENDING_UNTRACKED } from "@/app/lib/routers/send-messages"
import {
  ActionAccessPanel,
  ActionLoadingPanel,
  ActionSessionUnavailable,
} from "@/app/components/action-page/action-session-loading"
import { reviewReceiptRows } from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import { ActionSuccessStage } from "@/app/components/action-page/action-success-stage"
import type { ActionMetricRow, ActionPreviewUi } from "@/app/lib/action-system/contracts"
import {
  tokenFigure as walletTokenFigure,
  walletFlowUi,
  type TokenFigure,
  type WalletFlow,
} from "@/app/lib/action-system/wallet-flow"
import type { LiveGasEstimate, NetworkCostAction } from "@/app/lib/action-system/network-cost"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { formatDisplayDate, formatTokenAmount } from "@/app/lib/format"
import { amountBeforeFee, frontendFeeBps } from "@/app/lib/fees/front-end-fee"
import { useFrontendFeeRules } from "@/app/lib/fees/use-frontend-fee-rules"
import { UMBRELLA_FEE_ACTIONS, type UmbrellaAction } from "@/app/lib/umbrella/fees"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { isSandboxPage } from "@/app/lib/network-mode/client"
import { CANCELLED_REASON, resetWalletStepProgress, type WalletStep } from "@/app/lib/routers/wallet-steps"
import { SWAP_ASSETS } from "@/app/lib/swap-system/catalog"
import { useTransactAccess } from "@/app/lib/transact-access"
import { useActionNetworkGuard } from "@/app/lib/web3/use-action-network-guard"
import {
  assetAmount,
  rewardValueUsd,
  useUmbrella,
  type UmbrellaActionKind,
  type UmbrellaEntry,
  type UmbrellaTransaction,
} from "@/app/lib/umbrella/session"
import { cooldownPlan, cooldownStartedPreview, cooldownView } from "./cooldown"
import { duration, formatCompactUsd, formatPct, formatUsd, tokenAmount } from "./format"
import { swapHref } from "@/app/lib/action-system/swap-address"
import { ACTIVITY_HREF } from "@/app/lib/activity/activity-href"

const tabs = [
  { id: "stake", label: "Stake" },
  { id: "claim", label: "Claim" },
  { id: "cooldown", label: "Cooldown" },
  { id: "unstake", label: "Unstake" },
] as const
const titles: Record<UmbrellaTransaction["action"], string> = {
  stake: "Stake",
  claim: "Claim",
  cooldown: "Cooldown",
  unstake: "Unstake",
  stakeSupply: "Stake",
  withdrawSupply: "Withdraw",
}

export function umbrellaFlow(action: UmbrellaAction, moved: readonly TokenFigure[]): WalletFlow {
  const feeAction = UMBRELLA_FEE_ACTIONS[action]
  const rate = feeAction ? frontendFeeBps(feeAction) / 10_000 : 0
  const fees = moved.map((figure) => ({ ...figure, amount: figure.amount * rate, usd: figure.usd * rate }))
  if (action === "cooldown") return {}
  return action === "stake" ? { sends: moved, fees } : { receives: moved, fees }
}

/** A reward amount as the form shows it, at the precision of the "You receive" and fee rows (`tokenFigure`): the claim read "11.41 GHO" in cents while 11.4137 less its 0.0114 fee arrived as "11.4023 GHO", which did not add up. */
export function rewardAmountText(value: number) {
  return walletTokenFigure(Number.isFinite(value) ? value : 0, "").trim()
}

export function enteredAmount(value: string, decimals: number) {
  if (!/^\d*(?:\.\d+)?$/.test(value) || (value.split(".")[1]?.length ?? 0) > decimals) return 0n
  return parseUnits(value || "0", decimals)
}

const chainDate = (seconds: bigint) => formatDisplayDate(Number(seconds) * 1000)

const UMBRELLA_NETWORK_COST: Readonly<Record<UmbrellaActionKind, NetworkCostAction>> = {
  stake: "umbrella-stake",
  claim: "umbrella-claim",
  cooldown: "umbrella-cooldown",
  unstake: "umbrella-unstake",
}

const RECEIPT_KIND: Readonly<Record<UmbrellaAction, UmbrellaActionKind>> = {
  stake: "stake",
  stakeSupply: "stake",
  cooldown: "cooldown",
  unstake: "unstake",
  withdrawSupply: "unstake",
  claim: "claim",
}

export function umbrellaRiskRows(t: (key: string) => string, entry: UmbrellaEntry): ActionMetricRow[] {
  const market = entry.market
  if (!market) return []
  const usd = (value: bigint | undefined) =>
    value === undefined ? "—" : formatCompactUsd((assetAmount(value, market.decimals) * Number(market.priceUsd8)) / 1e8)
  return [
    {
      id: "umbrella-staked",
      label: "Staked",
      value: usd(market.staked),
      tooltip: "Stake currently held in this Umbrella token, including stake in cooldown.",
      priority: "detail",
    },
    {
      id: "umbrella-target",
      label: "Staking target",
      value: usd(market.target),
      tooltip: "The configured reward target. It does not restrict borrowing or guarantee protection.",
      priority: "detail",
    },
    {
      id: "umbrella-offset",
      label: "Avana Deficits Offset",
      value: usd(market.offset),
      tooltip: "Amount paid first for the eligible Spokes from the funded escrow, in the liquidation that records a loss.",
      priority: "detail",
    },
    {
      id: "umbrella-deficit",
      label: t("{symbol} reserve deficit").replace("{symbol}", market.symbol),
      value: usd(market.deficit),
      tooltip: "Unpaid debt recorded on Aave's Hub for the eligible Spokes.",
      priority: "detail",
    },
  ]
}

export function umbrellaSwapHref(symbol: string) {
  const asset = SWAP_ASSETS.find((item) => item.symbol === symbol)
  return swapHref(asset ? { to: asset.id, return: "/umbrella" } : { return: "/umbrella" })
}

/** The sandbox's inline four-tab action rail using the deployed V4 contracts. */
export function UmbrellaSidebar({
  marketId,
  onMarketChange,
  initialTab = "stake",
  initialAmount,
}: {
  marketId: string
  onMarketChange: (id: string) => void
  initialTab?: UmbrellaActionKind
  initialAmount?: string
}) {
  const { t } = useTranslation()
  // The fee rows follow the wallet's fee discount once it loads.
  useFrontendFeeRules()
  const session = useUmbrella()
  // A guest or a wallet still onboarding gets the access button on the card (ActionConfigureStage) and never submits.
  const access = useTransactAccess()
  const network = useActionNetworkGuard()
  const [tab, setTab] = useState<UmbrellaActionKind>(initialTab)
  const [input, setInput] = useState(initialAmount ?? "")
  const [cooldownTyped, setCooldownTyped] = useState(false)
  // The text a Max click filled in, on its market and tab: while the field still reads it there, the action uses the exact limit, so the rounded display never leaves dust behind.
  const [maxFilled, setMaxFilled] = useState<{ key: string; text: string; amount: bigint } | null>(null)
  const [review, setReview] = useState(false)
  const [reviewedRows, setReviewedRows] = useState<{ tab: string; rows: ReturnType<typeof reviewReceiptRows> } | null>(null)
  const [claimedSummary, setClaimedSummary] = useState<{
    label: string
    usd: number | null
    flow: ReturnType<typeof walletFlowUi>
  } | null>(null)
  const entry = session.entries.find((item) => item.id === marketId) ?? session.entries[0]
  const market = entry?.market
  const position = entry?.position
  const currentTransaction = session.transaction?.marketId === entry?.id ? session.transaction : undefined
  const title = titles[tab]
  const activeTitle = titles[currentTransaction?.action ?? tab]
  const maxKey = `${entry?.id ?? ""}:${tab}`
  const maxedAmount = maxFilled && maxFilled.key === maxKey && input === maxFilled.text ? maxFilled.amount : null
  const walletSteps = useUmbrellaWalletSteps(review ? entry : undefined, session.account, tab, input, maxedAmount)
  const liveGas = useUmbrellaLiveGas(review ? entry : undefined, session.account, tab, input, maxedAmount)

  function chooseTab(next: UmbrellaActionKind) {
    if (session.busy) return
    setTab(next)
    setInput("")
    setCooldownTyped(false)
    setReview(false)
    session.clearTransaction()
  }

  const retry = () => void session.refresh()
  const card = (body: ReactNode) => (
    <div className="flex w-full flex-col" aria-label={t("Umbrella actions")}>
      {/* On a phone the review and the receipt take the tabs' room: the sheet is 60% of the screen, and "Show more" sat
          half under the buttons. Back and Done lead to the tabs again. */}
      <DetailActionTabs
        className={review || currentTransaction ? "max-md:hidden" : undefined}
        items={tabs}
        value={tab}
        onChange={chooseTab}
        ariaLabel={t("Umbrella actions")}
      />
      <div className="mt-2">
        <ActionPageShell title={title} hideTitle hideClose mode="embedded" density="sidebar">
          {body}
        </ActionPageShell>
      </div>
    </div>
  )

  // Empty-states spec, states 4 and 5: grey bars and a disabled "Loading…" until the reserve and the wallet's position in it are read; a reserve that could not be read is the card's own state, "Can't load market data right now." with "Try again", which reads again (reads also retry on their own).
  const walletPending = !!session.account && !!market && !position && !entry?.walletError
  if (!entry || !market || walletPending)
    return card(
      access !== "ready" ? (
        <ActionAccessPanel label={title} />
      ) : session.loaded && (!entry || !market) ? (
        <ActionSessionUnavailable label={title} onRetry={retry} />
      ) : (
        <ActionLoadingPanel label={title} />
      ),
    )
  const symbol = market.symbol
  const decimals = market.decimals
  // A stake pays its front-end fee in the hub asset on top of the amount, so the wallet must hold both.
  const balanceAfterFee = position ? amountBeforeFee(position.balance, frontendFeeBps("stake")) : 0n
  const maxStake = position ? (balanceAfterFee < position.maxDeposit ? balanceAfterFee : position.maxDeposit) : 0n
  const plan = cooldownPlan(position)
  // The Sandbox's cooldown takes a typed amount (concurrent cooldowns); on chain it is always the full balance.
  const cooldownEditable = tab === "cooldown" && plan.partial
  const limit = tab === "stake" ? maxStake : tab === "cooldown" ? plan.limit : (position?.maxWithdraw ?? 0n)
  const claimValue = rewardValueUsd(entry)
  const price = Number(market.priceUsd8) / 1e8
  const typedAmount = maxedAmount !== null ? (maxedAmount < limit ? maxedAmount : limit) : enteredAmount(input, decimals)
  const amount =
    tab === "cooldown"
      ? // An untouched field means all the stake not already cooling.
        cooldownEditable && cooldownTyped
        ? typedAmount
        : plan.limit
      : typedAmount
  const cooldown = cooldownView(t, market, position)
  const status = cooldown.status
  const canCooldown = plan.canStart
  // Dust that rounds to $0.00 is no reward: "Claim 0.00 GHO" read as enabled with nothing to claim.
  const hasRewards = (position?.rewards.some((reward) => reward.amount > 0n) ?? false) && (claimValue ?? 0) >= 0.005
  const blockedReason =
    entry.marketError || entry.walletError
      ? "Market data is unavailable. Retrying automatically."
      : tab === "stake" && !market.active
        ? "This coverage scope is inactive."
        : tab === "claim" && !hasRewards
          ? "No rewards yet"
          : tab === "cooldown" && !canCooldown
            ? "Start a new cooldown when the current window has closed."
            : cooldownEditable && (amount <= 0n || amount > limit)
              ? amount <= 0n
                ? "Enter a positive amount within the token precision."
                : "Amount exceeds the available balance."
              : tab === "unstake" && status !== "ready"
                ? status === "expired"
                  ? "Withdrawal window expired. Restart cooldown."
                  : "Complete cooldown before withdrawing."
                : (tab === "stake" || tab === "unstake") && (amount <= 0n || amount > limit)
                  ? amount <= 0n
                    ? "Enter a positive amount within the token precision."
                    : "Amount exceeds the available balance."
                  : null
  // Cooldown and Unstake act on the stake, not the wallet: over it reads "Exceeds stake". While a stake cools none of it can leave: any amount keeps "Wait for cooldown", never "Exceeds stake".
  const dustLimit = decimals > 6 ? 10n ** BigInt(decimals - 6) : 1n
  const amountReason =
    position && (tab === "cooldown" || tab === "unstake") && amount > limit && (tab === "cooldown" ? canCooldown : status === "ready")
      ? t("Exceeds stake")
      : position && tab === "stake" && amount > 0n && amount < dustLimit
        ? t("Amount too small")
        : null
  const allowed =
    access === "ready" &&
    !!session.account &&
    !!position &&
    !blockedReason &&
    !amountReason &&
    !session.busy &&
    session.live
  const nextStep: ActionNextStep | null = amountReason
    ? { reason: amountReason }
    : entry.marketError || entry.walletError
      ? {
          retry,
        }
      : position && position.shares === 0n && (tab === "cooldown" || tab === "unstake")
        ? {
            action: { label: t("Stake {symbol}").replace("{symbol}", symbol), onSelect: () => chooseTab("stake") },
          }
        : position && tab === "cooldown" && !canCooldown
          ? // Why the button waits: the stake already cooling, or an open unstake window on chain.
            {
              reason:
                !plan.partial && status === "ready"
                  ? t(STATUS_LINES.readyToUnstake)
                  : t(STATUS_LINES.stakeCooling).replace("{amount}", tokenAmount(plan.cooling, decimals, symbol)),
            }
          : position && position.balance === 0n && tab === "stake" && market.active
            ? {
                action: { label: t("Swap for {symbol}").replace("{symbol}", symbol), href: umbrellaSwapHref(symbol) },
              }
            : null
  const amountUsd = tab === "claim" ? claimValue : assetAmount(amount, decimals) * price
  const underlyingRewards = position?.rewards.every(
    (reward) => reward.token.toLowerCase() === entry.deployments[0].asset.toLowerCase(),
  )
  const rewardTotal = position?.rewards.reduce((sum, reward) => sum + reward.amount, 0n) ?? 0n
  const displayAmount =
    tab === "cooldown" && !(cooldownEditable && cooldownTyped)
      ? cooldownEditable
        ? maxFillAmount(formatUnits(plan.limit, decimals), tokenInputDecimals(price, decimals))
        : formatTokenAmount(assetAmount(plan.limit, decimals))
      : tab === "claim"
        ? underlyingRewards
          ? rewardAmountText(assetAmount(rewardTotal, decimals))
          : "—"
        : input
  const claimLabel =
    position?.rewards
      .map((reward) => `${rewardAmountText(assetAmount(reward.amount, reward.decimals))} ${reward.symbol}`)
      .join(", ") || "—"
  const amountLabel = tab === "claim" ? claimLabel : tokenAmount(amount, decimals, market.symbol)
  const movedFigures: TokenFigure[] =
    tab === "claim"
      ? (position?.rewards ?? [])
          .filter((reward) => reward.amount > 0n)
          .map((reward) => ({
            symbol: reward.symbol,
            amount: assetAmount(reward.amount, reward.decimals),
            usd: underlyingRewards ? assetAmount(reward.amount, reward.decimals) * price : 0,
          }))
      : amount > 0n
        ? [{ symbol, amount: assetAmount(amount, decimals), usd: assetAmount(amount, decimals) * price }]
        : []
  const restarts = tab === "cooldown" && canCooldown && status === "cooling" && position
  const actionVerb = restarts ? "Restart cooldown" : title
  const cooldownEnds = restarts
    ? {
        before: chainDate(BigInt(position.cooldown.endOfCooldown)),
        after: chainDate(position.chainTime + market.cooldown),
      }
    : null
  const preview: ActionPreviewUi = {
    allowed,
    amountLabel,
    amountValue: displayAmount,
    assetLabel: market.symbol,
    assetSymbol: market.symbol,
    amountUsd: amountUsd ?? undefined,
    amountUsdLabel: formatUsd(amountUsd),
    rateLabel: tab === "claim" ? "Claim total" : tab === "cooldown" ? "" : "Reward APY",
    rateValue: tab === "claim" ? formatUsd(claimValue) : tab === "cooldown" ? "" : formatPct(market.rewardApr),
    marketLabel: "Covered reserve",
    marketValue: `${market.symbol} Hub Reserve`,
    balanceLabel: tab === "stake" ? "Wallet balance" : tab === "claim" ? "Claimable rewards" : "Staked balance",
    balanceValue: position
      ? tab === "claim"
        ? claimLabel
        : tokenAmount(tab === "stake" ? position.balance : position.staked, decimals, market.symbol)
      : "—",
    maxAmount: assetAmount(limit, decimals),
    metrics: [
      ...(tab === "cooldown" || tab === "unstake"
        ? [
            { id: "cooldown-status", label: "Cooldown status", value: cooldown.label },
            ...(tab === "cooldown" && canCooldown && amount > 0n
              ? [
                  // The running cooldown first, so a restart is never a surprise: what it covers and when it ends.
                  ...(cooldownEnds
                    ? [
                        {
                          id: "active-cooldown",
                          label: "Active cooldown",
                          value: `${tokenAmount(plan.cooling, decimals, symbol)} · ${cooldown.cooldown}`,
                          tooltip: "A new cooldown replaces this one and restarts the timer for your whole stake.",
                        },
                      ]
                    : []),
                  { id: "cooled-stake", label: "Cooled stake", value: tokenAmount(plan.partial ? plan.cooling + amount : amount, decimals, symbol) },
                  ...(cooldownEnds
                    ? [
                        {
                          id: "cooldown",
                          label: "Cooldown ends",
                          value: cooldownEnds.after,
                          ...(cooldownEnds.before === cooldownEnds.after ? {} : cooldownEnds),
                        },
                      ]
                    : [{ id: "cooldown", label: "Cooldown period", value: duration(market.cooldown) }]),
                ]
              : plan.cooling > 0n && status === "cooling"
              ? [
                  { id: "cooled-stake", label: "Cooled stake", value: tokenAmount(plan.cooling, decimals, symbol) },
                  { id: "cooldown", label: cooldown.cooldownLabel, value: cooldown.cooldown },
                ]
              : [{ id: "cooldown", label: cooldown.cooldownLabel, value: cooldown.cooldown, priority: "detail" as const }]),
            { id: "withdrawal-window", label: cooldown.windowLabel, value: cooldown.window, priority: "detail" as const },
          ]
        : [
            // A stake is locked for the cooldown before it can leave: its review shows the period up front.
            tab === "stake"
              ? { id: "cooldown", label: "Cooldown period", value: duration(market.cooldown) }
              : { id: "cooldown", label: "Cooldown period", value: duration(market.cooldown), priority: "detail" as const },
            { id: "withdrawal-window", label: "Unstake window", value: duration(market.window), priority: "detail" as const },
          ]),
      ...(tab === "stake"
        ? [
            {
              id: "umbrella-slashing",
              label: "Slashing risk",
              value: t("Covers deficits"),
              tooltip: "Your stake can lose value when Umbrella covers eligible deficits, including during cooldown.",
            },
          ]
        : []),
      ...umbrellaRiskRows(t, entry),
    ],
    // 10 bps of the amount staked, unstaked or claimed in the hub asset; the cooldown moves no tokens and is free.
    ...walletFlowUi(umbrellaFlow(tab, movedFigures)),
    ...(tab === "cooldown" ? { platformFeeLabel: "" } : {}),
    blockedReason,
    validationErrors: [],
    risk: cooldownEnds
      ? {
          level: "warning",
          about: "time",
          title: t("Your cooldown starts over"),
          message:
            cooldownEnds.before === cooldownEnds.after
              ? t("A new cooldown replaces this one and restarts the timer for your whole stake.")
              : t("It ends on {after} instead of {before}, for your whole stake.")
                  .replace("{after}", cooldownEnds.after)
                  .replace("{before}", cooldownEnds.before),
        }
      : null,
    // No note box on review: the locked full-balance field already says what the cooldown covers.
    warnings: [],
    ...(walletSteps ? { walletSteps } : {}),
  }

  async function submit() {
    if (!allowed) return
    if (network.isWrongNetwork && !(await network.switchToTarget())) return
    resetWalletStepProgress()
    setReviewedRows({
      tab,
      rows: reviewReceiptRows(
        tab === "cooldown" && position && market
          ? cooldownStartedPreview(preview, t, chainDate(position.chainTime + market.cooldown))
          : preview,
      ),
    })
    if (tab === "claim") {
      setClaimedSummary({ label: claimLabel, usd: claimValue ?? null, flow: walletFlowUi(umbrellaFlow("claim", movedFigures)) })
    }
    if (!(await session.act(entry, tab, amount))) setReview(false)
  }

  function reset() {
    session.clearTransaction()
    setInput("")
    setCooldownTyped(false)
    setReview(false)
  }

  const claimReceipt = currentTransaction?.action === "claim" ? claimedSummary : null

  const confirmedTitle = ({ action, amount }: UmbrellaTransaction) => {
    const messages = {
      stake: t("Stake successful"),
      stakeSupply: t("Stake successful"),
      unstake: t("Unstake successful"),
      withdrawSupply: t("Withdraw successful"),
      cooldown: t("Cooldown started"),
      claim: t("Claim successful"),
    }
    return messages[action].replace("{amount}", tokenAmount(amount, decimals, market.symbol))
  }

  return card(
    session.busy && currentTransaction ? (
      <>
        <ActionProcessingStage
          verb={activeTitle}
          preview={preview}
          closeHref="/umbrella"
          stage={currentTransaction.phase === "wallet" ? "wallet_sign" : "submitted"}
        />
        {/* Held past the long wait: the card waits on, and the button stays locked until it lands. */}
        {currentTransaction.pending ? (
          <div role="status" data-testid="action-pending-notice">
            <ActionOutcomeBanner
              tone="pending"
              title="Still pending"
              message={currentTransaction.hash ? STILL_PENDING : STILL_PENDING_UNTRACKED}
              {...(currentTransaction.hash ? { href: ACTIVITY_HREF } : {})}
            />
          </div>
        ) : null}
      </>
    ) : currentTransaction?.phase === "confirmed" ? (
      <ActionSuccessStage
        success={{
          title: confirmedTitle(currentTransaction),
          receiptHash: currentTransaction.hash ?? null,
          receiptChainId: entry.deployments[0].chainId,
          ...(reviewedRows?.tab === tab ? { receiptRows: reviewedRows.rows } : {}),
          receiptContext: claimReceipt
            ? {
                verb: activeTitle,
                amountLabel: claimReceipt.label,
                amountUsd: claimReceipt.usd ?? undefined,
                rateLabel: "",
                rateValue: "",
                marketValue: preview.marketValue,
                ...claimReceipt.flow,
              }
            : currentTransaction.amount
            ? {
                verb: activeTitle,
                amountLabel: tokenAmount(currentTransaction.amount, decimals, market.symbol),
                amountUsd: assetAmount(currentTransaction.amount, decimals) * price,
                rateLabel: "",
                rateValue: "",
                marketValue: preview.marketValue,
                ...walletFlowUi(
                  umbrellaFlow(currentTransaction.action, [
                    {
                      symbol: market.symbol,
                      amount: assetAmount(currentTransaction.amount, decimals),
                      usd: assetAmount(currentTransaction.amount, decimals) * price,
                    },
                  ]),
                ),
              }
            : undefined,
          metrics: [],
          primaryCtaLabel: "Done",
          primaryCtaHref: "/umbrella",
        }}
        onPrimary={reset}
        networkCost={UMBRELLA_NETWORK_COST[RECEIPT_KIND[currentTransaction.action]]}
      />
    ) : review ? (
      <ActionReviewStage
        title={`Review ${title.toLowerCase()}`}
        hideHeader
        preview={preview}
        amountLabel={title}
        primaryLabel={actionVerb}
        onPrimary={() => void submit()}
        onSecondary={() => setReview(false)}
        // A wallet that moved to another chain after opening the review can't sign here.
        blockedReason={blockedReason}
        primaryPending={session.busy}
        networkCost={UMBRELLA_NETWORK_COST[tab]}
        liveGas={liveGas}
      />
    ) : (
      <ActionConfigureStage
        stage="configure"
        verb={actionVerb}
        inputLabel={title}
        amount={displayAmount}
        onAmountChange={(value) => {
          setInput(value)
          if (tab === "cooldown") setCooldownTyped(true)
        }}
        amountDecimals={decimals}
        nextStep={nextStep}
        preview={tab === "stake" ? { ...preview, risk: null } : preview}
        assetSymbol={market.symbol}
        assetOptions={session.entries
          .filter((item) => item.market)
          .map((item) => ({ id: item.id, label: item.market!.symbol, symbol: item.market!.symbol }))}
        selectedAssetId={entry.id}
        onAssetSelect={(id) => {
          if (!session.busy) {
            onMarketChange(id)
            setInput("")
            setCooldownTyped(false)
            setReview(false)
            session.clearTransaction()
          }
        }}
        onPrimary={() => {
          if (allowed) setReview(true)
        }}
        onSecondary={() => setInput("")}
        singlePrimaryCta
        amountReadOnly={tab === "claim" || (tab === "cooldown" && !cooldownEditable)}
        showBalance
        balanceLabel={preview.balanceLabel}
        balanceValue={preview.balanceValue}
        onMax={() => {
          const filled = maxFillAmount(formatUnits(limit, decimals), tokenInputDecimals(price, decimals))
          setInput(filled)
          setMaxFilled({ key: maxKey, text: filled, amount: limit })
          if (tab === "cooldown") setCooldownTyped(true)
        }}
        networkCost={UMBRELLA_NETWORK_COST[tab]}
        deferDetailsUntilAmount
        animateDetails={false}
        allowAssetSwitchWhenReadOnly
        outcome={
          currentTransaction?.pending && currentTransaction.error
            ? { tone: "pending", title: "Still pending", message: currentTransaction.error }
            : isWalletCancel(currentTransaction?.error)
              ? { tone: "cancelled", title: CANCELLED_REASON }
              : currentTransaction?.error
                ? { tone: "error", title: "Something went wrong", message: currentTransaction.error }
                : null
        }
      />
    ),
  )
}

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
        chain.planUmbrellaWalletSteps(
          entry.deployments[0],
          account as `0x${string}`,
          tab,
          amount,
          market.symbol,
          BigInt(market.priceUsd8 ?? 0),
        ),
      )
      .then((steps) => {
        if (!cancelled) setPlanned({ key, steps })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [key])
  return planned?.key === key ? planned.steps : null
}

/** The review's network fee: the gas of the calls this action sends, read live (network-cost.ts); none on the Sandbox. */
function useUmbrellaLiveGas(
  entry: UmbrellaEntry | undefined,
  account: string | null,
  tab: UmbrellaActionKind,
  input: string,
  maxedAmount: bigint | null,
): LiveGasEstimate | undefined {
  const market = entry?.market
  const amount = maxedAmount ?? (market ? enteredAmount(input, market.decimals) : 0n)
  const deployment = entry?.deployments[0]
  const priceUsd8 = BigInt(market?.priceUsd8 ?? 0)
  const key = deployment && market && account && !isSandboxPage() ? `${entry.id}:${account}:${tab}:${amount}:${priceUsd8}` : null
  return useMemo(
    () =>
      key && deployment && account
        ? () =>
            import("@/app/lib/umbrella/chain").then((chain) =>
              chain.estimateUmbrellaActionGas(deployment, account as `0x${string}`, tab, amount, priceUsd8),
            )
        : undefined,
    // The key names everything the estimate reads.
    [key],
  )
}

/** TokenizationSpoke supply shares in the wallet that are not staked, with actions to stake or redeem them. */

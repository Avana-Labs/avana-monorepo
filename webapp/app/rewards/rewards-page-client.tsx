"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { api } from "@/convex/_generated/api"
import type { RewardsPromoTabId } from "@/app/lib/data/rewards/catalog"
import {
  questDialog,
  questHref,
  questsByTab as buildQuestsByTab,
  type QuestDialog,
} from "@/app/lib/data/rewards/quests"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { useWalletRewards } from "@/app/lib/rewards/use-wallet-rewards"
import { useHistoryBackfill } from "@/app/lib/rewards/use-history-backfill"
import { pinMarket, recordClientQuest } from "@/app/lib/rewards/record-client-quest"
import { useReferralDialogData, type ReferralInvitee } from "@/app/lib/rewards/use-referral-dialog-data"
import { useTransactAccessCta } from "@/app/lib/transact-access"
import { useRewardsWallet } from "@/app/lib/rewards/use-rewards-wallet"
import { maxRedeemSteps } from "@/app/lib/rewards/redeem-points"
import { formatBpsValue, formatDate as formatDateWith, formatDisplayDate, formatPointsValue } from "@/app/lib/format"
import { formatCompactUsd } from "@/app/lib/borrow-market-rows"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { useAvanaSessions } from "@/app/lib/avana-session/avana-sessions-provider"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"
import { useOnceQuery } from "@/app/lib/convex/use-once-query"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { UnderlineTabStrip } from "@/app/components/tab-primitives"
import { detailSectionStackClass } from "@/app/components/detail-page-primitives"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { STAT_VALUE_CLASS } from "@/app/lib/ui/stat-value-size"
import {
  LIST_TEXT_CLASS,
  PAGE_TITLE_CLASS,
  ROW_BUTTON_CLASS,
  SECTION_TITLE_CLASS,
  STAT_LABEL_CLASS,
  TABLE_CELL_CLASS,
  TABLE_HEADER_ROW_CLASS,
  TABLE_ROW_CLASS,
  TAB_CLASS,
  TAB_FILL_CLASS,
  TAB_FILL_LIST_CLASS,
  TAB_LIST_CLASS,
} from "@/app/lib/ui/type-scale"
import { PortfolioRewardsCards, RewardsPhoneBar } from "@/app/dashboard/_rewards-components/rewards-balance-hero"
import { RewardsQuestSection } from "@/app/dashboard/_rewards-components/quests-tab"
import {
  RewardsEducationDialog,
  RewardsPinMarketDialog,
  RewardsReferralDialog,
} from "@/app/dashboard/_rewards-components/rewards-task-dialogs"
import { truncateAddress } from "@/app/components/wallet-control-shared"
import { SECONDARY_BUTTON_LOOK_CLASS } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { TABLE_PIN_BODY, TABLE_PIN_HEADER, TABLE_SLIDE_BOX } from "@/app/lib/ui/table-row-hover"

const REWARDS_TABS = ["rewards", "referral", "leaderboard"] as const
type RewardsTab = (typeof REWARDS_TABS)[number]
const TAB_LABELS: Record<RewardsTab, string> = {
  rewards: "Season 1",
  referral: "Referral",
  leaderboard: "Leaderboard",
}

function resolveTab(value: string | null): RewardsTab {
  return REWARDS_TABS.find((tab) => tab === value) ?? "rewards"
}

const QUEST_SECTIONS: ReadonlyArray<{ id: Extract<RewardsPromoTabId, "getting-started" | "lend" | "borrow">; title: string }> = [
  { id: "getting-started", title: "Getting started" },
  { id: "lend", title: "Earn rewards" },
  { id: "borrow", title: "Borrow rewards" },
]

const INVITEE_ACTION_LABELS: Record<string, string> = {
  supply: "Deposit",
  pledge: "Pledge",
  borrow: "Borrow",
  repay: "Repay",
}

type LeaderboardRow = { rank: number; owner: string; invited: number; active: number }

/* The page sets the app's type scale (@/app/lib/ui/type-scale): the claimable points are its one large figure, section titles are 16px medium, tabs 14px medium, stat labels 12px muted, quest cards 13px text over 12px captions, and the tables take every table's format (the Loop table's: a 44px header strip, 15px text in 66px rows), with h-7 13px buttons; only Claim is brand. */
const NOTE_CLASS = "text-[13px] text-muted-foreground"
/** A table: the shared 15px text, its cells separate so the header strip keeps its rounded ends. */
const TABLE_CLASS = cn("border-separate border-spacing-0", TABLE_CELL_CLASS)
const BODY_ROW_CLASS = cn(TABLE_ROW_CLASS, "group")
const CELL_CLASS = "border-b border-border px-3 py-2 group-last:border-b-0"
const REFERRAL_STAT_VALUE_CLASS = cn("mt-2 min-w-0 text-foreground", STAT_VALUE_CLASS, "text-[20px]")
const OUTLINE_BUTTON_CLASS = cn(
  "inline-flex items-center transition-colors disabled:pointer-events-none disabled:opacity-50",
  SECONDARY_BUTTON_LOOK_CLASS,
  ROW_BUTTON_CLASS,
)

const formatDate = formatDisplayDate
const avaLabel = (value: number) => `${formatPointsValue(value)} AVA`

function ReferralPanel({ wallet, onCopied }: { wallet: string | null; onCopied: () => Promise<void> }) {
  const { t } = useTranslation()
  const referral = useReferralDialogData(Boolean(wallet))
  const [copied, setCopied] = useState(false)

  if (!wallet) return <p className={NOTE_CLASS}>{t("Connect a wallet to get your invite link.")}</p>

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h2 className={SECTION_TITLE_CLASS}>{t("Invite friends")}</h2>
        <p className={cn("max-w-[560px]", NOTE_CLASS)}>
          {t("Share your link. You earn AVA when a friend connects and when three friends open a position.")}
        </p>
        <div className="flex max-w-[640px] flex-col gap-2 sm:flex-row sm:items-center">
          <p className="min-w-0 flex-1 break-all rounded-md border border-border bg-surface-inset px-3 py-2 font-data text-[13px] text-foreground">
            {referral.link ?? t("Getting your link…")}
          </p>
          <button
            type="button"
            disabled={!referral.link}
            onClick={() => {
              if (!referral.link) return
              void (async () => {
                try {
                  await navigator.clipboard.writeText(referral.link ?? "")
                  setCopied(true)
                  await onCopied()
                } catch {
                  // Clipboard access can be refused; the link stays on screen to copy by hand.
                }
              })()
            }}
            className={cn(OUTLINE_BUTTON_CLASS, "sm:w-32")}
          >
            {copied ? t("Copied") : t("Copy link")}
          </button>
        </div>
      </section>
      <dl className="grid max-w-[420px] grid-cols-2 gap-3">
        <div className="min-w-0 rounded-md border border-border p-4">
          <dt className={STAT_LABEL_CLASS}>{t("Invited")}</dt>
          <dd className={REFERRAL_STAT_VALUE_CLASS}><FitFigure value={formatPointsValue(referral.invited)} /></dd>
        </div>
        <div className="min-w-0 rounded-md border border-border p-4">
          <dt className={STAT_LABEL_CLASS}>{t("Active")}</dt>
          <dd className={REFERRAL_STAT_VALUE_CLASS}><FitFigure value={formatPointsValue(referral.active)} /></dd>
        </div>
      </dl>
      {referral.invitees.length > 0 ? <InviteesTable invitees={referral.invitees} /> : null}
    </div>
  )
}

const INVITEES_TABLE_CLASS = "max-sm:text-[14px]"
const INVITEE_HEADER_CELL_CLASS = "px-3 max-sm:px-2"
const INVITEE_CELL_CLASS = cn(CELL_CLASS, "whitespace-nowrap max-sm:px-2")
const INVITEE_FLEX_CELL_CLASS = "max-sm:w-full max-sm:max-w-0 max-sm:truncate"

function inviteeShortDate(ms: number, nowMs: number = Date.now()): string {
  return new Date(ms).getFullYear() === new Date(nowMs).getFullYear()
    ? formatDateWith(ms, { month: "short", day: "numeric" })
    : formatDateWith(ms, { month: "numeric", day: "numeric", year: "2-digit" })
}

function InviteesTable({ invitees }: { invitees: readonly ReferralInvitee[] }) {
  const { t } = useTranslation()
  return (
    <table className={cn("w-full max-w-[640px]", TABLE_CLASS, INVITEES_TABLE_CLASS)} aria-label={t("Invited")}>
      <thead>
        <tr className={TABLE_HEADER_ROW_CLASS}>
          <th className={cn(INVITEE_HEADER_CELL_CLASS, "text-start")}>{t("Wallet")}</th>
          <th className={cn(INVITEE_HEADER_CELL_CLASS, "text-start")}>{t("Date")}</th>
          <th className={cn(INVITEE_HEADER_CELL_CLASS, "text-start")}>{t("Action")}</th>
          <th className={cn(INVITEE_HEADER_CELL_CLASS, "text-end")}>{t("Status")}</th>
        </tr>
      </thead>
      <tbody>
        {invitees.map((invitee) => {
          const label = invitee.action ? INVITEE_ACTION_LABELS[invitee.action.kind] : undefined
          return (
            <tr key={invitee.wallet} className={BODY_ROW_CLASS} data-testid="referral-invitee">
              <td className={cn(INVITEE_CELL_CLASS, "font-data")}>{truncateAddress(invitee.wallet)}</td>
              <td className={cn(INVITEE_CELL_CLASS, "text-muted-foreground")}>
                <span className="sm:hidden">{inviteeShortDate(invitee.joinedAt)}</span>
                <span className="max-sm:hidden">{formatDate(invitee.joinedAt)}</span>
              </td>
              <td className={cn(INVITEE_CELL_CLASS, INVITEE_FLEX_CELL_CLASS, "text-foreground")}>
                {invitee.action
                  ? [label ? t(label) : null, formatCompactUsd(invitee.action.amountUsd)].filter(Boolean).join(" · ")
                  : "—"}
              </td>
              <td
                className={cn(INVITEE_CELL_CLASS, "text-end", invitee.activatedAt === null && "text-muted-foreground")}
              >
                {invitee.activatedAt === null ? t("Invited") : t("Active")}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

type PointsBoardRow = { rank: number; wallet: string; points: number; quests: number; invited: number }

const boardAddress = (address: string) => (address.includes("…") ? address : truncateAddress(address))

const isOwnRow = (address: string, wallet: string | null) =>
  wallet !== null && boardAddress(address).toLowerCase() === boardAddress(wallet).toLowerCase()

type BoardQuery = typeof api.wallet.rewards.leaderboard | typeof api.wallet.referrals.leaderboard

function useBoard(query: BoardQuery, wallet: string | null) {
  const sandbox = useIsSandbox()
  const shared = useFastQuery(query as typeof api.wallet.rewards.leaderboard, sandbox && wallet ? { wallet } : {}) as
    | { rows: unknown[]; me: unknown }
    | null
    | undefined
  const own = useOnceQuery(query as typeof api.wallet.rewards.leaderboard, !sandbox && wallet ? { wallet } : "skip") as { me: unknown } | null | undefined
  return useMemo(() => (shared && own?.me ? { ...shared, me: own.me } : shared), [shared, own])
}

/** A chain's leaderboard: every wallet with points, ranked by them (`wallet.rewards.leaderboard`), with the connected wallet's own place pinned on top, so the board is never empty to it. */
export function PointsLeaderboardPanel({ wallet }: { wallet: string | null }) {
  const { t } = useTranslation()
  const board = useBoard(api.wallet.rewards.leaderboard, wallet) as
    | { rows: PointsBoardRow[]; me: Omit<PointsBoardRow, "wallet"> | null }
    | null
    | undefined

  if (board === undefined) return <p className={NOTE_CLASS}>{t("Loading…")}</p>
  const listed = board?.rows ?? []
  const me = wallet && board?.me ? { ...board.me, wallet: wallet.toLowerCase() } : null
  const rows = me && !listed.some((row) => isOwnRow(row.wallet, wallet)) ? [me, ...listed] : listed

  return (
    <div className="space-y-4" data-testid="points-leaderboard">
      <p className={NOTE_CLASS}>{t("Wallets ranked by AVA earned.")}</p>
      {me ? (
        <div
          className={cn(
            "flex min-h-12 items-center justify-between gap-3 rounded-md border border-brand-light px-4 py-1.5",
            LIST_TEXT_CLASS,
          )}
        >
          <span className="text-foreground">
            {t("Your rank")}: <span className="tabular-nums">#{me.rank}</span>
          </span>
          <span className="tabular-nums text-muted-foreground">{avaLabel(me.points)}</span>
        </div>
      ) : null}
      {rows.length === 0 ? (
        <p className={NOTE_CLASS}>{t("Connect a wallet to see your rank.")}</p>
      ) : (
        // Every column at every width: a phone slides the table inside its box under the locked Wallet column.
        <div className={TABLE_SLIDE_BOX}>
        <table className={cn("w-full max-sm:min-w-[480px]", TABLE_CLASS)}>
          <thead>
            <tr className={TABLE_HEADER_ROW_CLASS}>
              <th className="px-3 text-start">{t("Rank")}</th>
              <th className={cn("px-3 text-start", TABLE_PIN_HEADER)}>{t("Wallet")}</th>
              <th className="px-3 text-end">{t("AVA earned")}</th>
              <th className="px-3 text-end">{t("Quests done")}</th>
              <th className="px-3 text-end">{t("Invited")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const mine = isOwnRow(row.wallet, wallet)
              return (
                <tr key={`${row.rank}-${row.wallet}`} data-mine={mine || undefined} className={cn(BODY_ROW_CLASS, mine && "text-brand")}>
                  <td className={cn(CELL_CLASS, "tabular-nums")}>#{row.rank}</td>
                  <td className={cn(CELL_CLASS, "whitespace-nowrap font-data", TABLE_PIN_BODY)}>
                    {boardAddress(row.wallet)}
                    {mine ? <span className="ms-2 text-[12px]"><span className="sr-only"> </span>({t("You")})</span> : null}
                  </td>
                  <td className={cn(CELL_CLASS, "text-end tabular-nums")}>{formatPointsValue(row.points)}</td>
                  <td className={cn(CELL_CLASS, "text-end tabular-nums")}>{row.quests}</td>
                  <td className={cn(CELL_CLASS, "text-end tabular-nums")}>{row.invited}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        </div>
      )}
    </div>
  )
}

function LeaderboardPanel({ wallet }: { wallet: string | null }) {
  const { t } = useTranslation()
  const board = useBoard(api.wallet.referrals.leaderboard, wallet) as
    | { rows: LeaderboardRow[]; me: Omit<LeaderboardRow, "owner"> | null }
    | null
    | undefined

  if (board === undefined) return <p className={NOTE_CLASS}>{t("Loading…")}</p>
  const rows = board?.rows ?? []

  return (
    <div className="space-y-4">
      <p className={NOTE_CLASS}>{t("Referrers ranked by active invited wallets, then by wallets invited.")}</p>
      {board?.me ? (
        <div
          className={cn(
            "flex min-h-12 items-center justify-between gap-3 rounded-md border border-brand-light px-4 py-1.5",
            LIST_TEXT_CLASS,
          )}
        >
          <span className="text-foreground">
            {t("Your rank")}: <span className="tabular-nums">#{board.me.rank}</span>
          </span>
          <span className="tabular-nums text-muted-foreground">
            {t("{invited} invited · {active} active")
              .replace("{invited}", String(board.me.invited))
              .replace("{active}", String(board.me.active))}
          </span>
        </div>
      ) : null}
      {rows.length === 0 ? (
        <p className={NOTE_CLASS}>{t("No referrals yet. Share your link to lead the board.")}</p>
      ) : (
        <table className={cn("w-full", TABLE_CLASS)}>
          <thead>
            <tr className={TABLE_HEADER_ROW_CLASS}>
              <th className="px-3 text-start">{t("Rank")}</th>
              <th className="px-3 text-start">{t("Wallet")}</th>
              <th className="px-3 text-end">{t("Active")}</th>
              <th className="px-3 text-end">{t("Invited")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const mine = isOwnRow(row.owner, wallet)
              return (
                <tr key={`${row.rank}-${row.owner}`} className={cn(BODY_ROW_CLASS, mine && "text-brand")}>
                  <td className={cn(CELL_CLASS, "tabular-nums")}>#{row.rank}</td>
                  <td className={cn(CELL_CLASS, "font-data")}>
                    {boardAddress(row.owner)}
                    {mine ? <span className="ms-2 text-[12px]"><span className="sr-only"> </span>({t("You")})</span> : null}
                  </td>
                  <td className={cn(CELL_CLASS, "text-end tabular-nums")}>{row.active}</td>
                  <td className={cn(CELL_CLASS, "text-end tabular-nums")}>{row.invited}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}

function Leaderboard({ wallet }: { wallet: string | null }) {
  return useIsSandbox() ? <LeaderboardPanel wallet={wallet} /> : <PointsLeaderboardPanel wallet={wallet} />
}

export function RewardsPageClient() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { t } = useTranslation()
  const avana = useAvanaSessions()
  const walletId = avana.walletId
  // The Sandbox wallet on a Sandbox page, else the signed-in wallet: the Sandbox never asks for a wallet.
  const wallet = useRewardsWallet()
  const address = searchParams.toString()
  const [tapped, setTapped] = useState<{ tab: RewardsTab; at: string } | null>(null)
  if (tapped && tapped.at !== address) setTapped(null)
  const tab = tapped && tapped.at === address ? tapped.tab : resolveTab(searchParams.get("tab"))

  const rewards = useWalletRewards(walletId ?? wallet)
  useHistoryBackfill(walletId, rewards)
  const rewardsLoading = Boolean(walletId ?? wallet) && rewards === undefined
  const questsByTab = useMemo(
    () => {
      const done = new Set(rewards?.completedQuests ?? [])
      if (wallet) done.add("connect-wallet")
      if (done.has("invite-first-wallet") || done.has("bring-3-active-users")) done.add("share-referral-link")
      return buildQuestsByTab({ earned: t("Earned") }, done)
    },
    [t, rewards, wallet],
  )
  // The card shows a connected wallet as Earned, so credit it too: a wallet that never signed in had no record of it.
  const connectRecorded = rewards?.completedQuests.has("connect-wallet") ?? true
  useEffect(() => {
    if (wallet && !connectRecorded) void recordClientQuest("connect-wallet")
  }, [wallet, connectRecorded])
  const linkOwed = Boolean(
    rewards &&
      !rewards.completedQuests.has("share-referral-link") &&
      (rewards.completedQuests.has("invite-first-wallet") || rewards.completedQuests.has("bring-3-active-users")),
  )
  useEffect(() => {
    if (wallet && linkOwed) void recordClientQuest("share-referral-link")
  }, [wallet, linkOwed])
  const heldBps = rewards?.activeRedemptions.reduce((sum, r) => sum + r.bps, 0) ?? 0
  // Points kept from the last visit are shown, but Redeem waits for the live read.
  const canRedeem = rewards && !rewards.kept ? maxRedeemSteps(rewards.availablePoints, heldBps, rewards.redemption) > 0 : false
  const redeemHref = canRedeem ? actionPagePath("rewards", "claim", { return: `/rewards?tab=${tab}` }) : undefined

  const { onClick: getStarted } = useTransactAccessCta()
  const [dialog, setDialog] = useState<QuestDialog | null>(null)
  const [pinKind, setPinKind] = useState<QuestDialog | null>(null)
  if ((dialog === "pin-pool" || dialog === "pin-lend") && pinKind !== dialog) setPinKind(dialog)
  const openQuest = useCallback(
    async (questId: string) => {
      const target = questDialog(questId)
      if (target && target !== "primer" && !wallet && getStarted) {
        getStarted()
        return
      }
      if (target) {
        setDialog(target)
        return
      }
      const href = questHref(questId)
      if (href) router.push(href)
    },
    [router, wallet, getStarted],
  )
  const referral = useReferralDialogData(dialog === "referral")
  const pinOptions = useMemo(
    () =>
      pinKind === "pin-pool"
        ? Object.values(avana.borrow.state.markets).map((market) => ({
            id: market.id,
            label: market.display.name,
            symbols: market.display.visuals?.map((visual) => visual.symbol),
            detail: [market.display.venue, market.display.feeTier, market.spokeName].filter(Boolean).join(" · "),
          }))
        : pinKind === "pin-lend"
          ? Object.values(avana.lend.state.markets).map((market) => ({
              id: market.marketId,
              label: market.asset.symbol,
              symbols: [market.asset.symbol],
            }))
          : [],
    [pinKind, avana.borrow.state.markets, avana.lend.state.markets],
  )

  const changeTab = useCallback(
    (next: RewardsTab) => {
      setTapped({ tab: next, at: address })
      router.push(next === "rewards" ? "/rewards" : `/rewards?tab=${next}`, { scroll: false })
    },
    [router, address],
  )

  return (
    <>
      <div className={detailSectionStackClass}>
        {/*
          Below lg one column in this order: the title, the points cards with Claim, then the tabs, so a phone shows the
          balance and Claim at the top. From lg the title and the tabs share the left column and the cards' aside spans
          both rows on the right, as before; the 1fr row takes any extra height of a tall aside, so the title row stays put.
        */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[auto_1fr] lg:gap-x-20 lg:gap-y-0">
          <h1 className={cn(PAGE_TITLE_CLASS, "lg:col-start-1 lg:row-start-1 lg:mb-6")}>
            {t("Rewards")}
          </h1>
          <aside className="min-w-0 space-y-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
            <PortfolioRewardsCards
              earnedAmount={rewards?.earnedPoints ?? 0}
              claimableAmount={rewards?.availablePoints ?? 0}
              claimHref={redeemHref}
              redeemMinPoints={rewards?.redemption.pointsPerStep}
              variant="hero"
              loading={rewardsLoading}
              phoneBar
            />
            {rewards && rewards.activeRedemptions.length > 0 ? (
              <section className="rounded-md border border-border p-4">
                <h2 className={STAT_LABEL_CLASS}>{t("Active fee discounts")}</h2>
                <ul className={cn("mt-2 space-y-1", LIST_TEXT_CLASS)}>
                  {rewards.activeRedemptions.map((redemption) => (
                    <li key={`${redemption.bps}:${redemption.endsAt}`}>
                      {t("{bps} bps off until {date}")
                        .replace("{bps}", formatBpsValue(redemption.bps))
                        .replace("{date}", formatDate(redemption.endsAt))}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </aside>
          <div className="min-w-0 lg:col-start-1 lg:row-start-2">
            <UnderlineTabStrip
              items={REWARDS_TABS.map((id) => ({ id, label: t(TAB_LABELS[id]) }))}
              value={tab}
              onChange={changeTab}
              ariaLabel={t("Rewards tabs")}
              className="mb-6"
              listClassName={cn(TAB_LIST_CLASS, TAB_FILL_LIST_CLASS)}
              tabClassName={cn(TAB_CLASS, TAB_FILL_CLASS)}
            />
            {tab === "rewards" ? (
              <div className={detailSectionStackClass} aria-busy={rewardsLoading || undefined}>
                {QUEST_SECTIONS.map(({ id, title }, index) => {
                  const quests = questsByTab[id] ?? []
                  if (quests.length === 0) return null
                  return (
                    <RewardsQuestSection
                      key={id}
                      title={t(title)}
                      quests={quests}
                      lead={index === 0}
                      loading={rewardsLoading}
                      onTaskAction={openQuest}
                      variant="compact"
                    />
                  )
                })}
              </div>
            ) : null}
            {tab === "referral" ? (
              <div className={detailSectionStackClass}>
                <ReferralPanel wallet={wallet} onCopied={() => recordClientQuest("share-referral-link")} />
                {(questsByTab.referrals ?? []).length > 0 ? (
                  <RewardsQuestSection
                    title={t("Referral rewards")}
                    quests={questsByTab.referrals}
                    loading={rewardsLoading}
                    onTaskAction={openQuest}
                    variant="compact"
                  />
                ) : null}
              </div>
            ) : null}
            {tab === "leaderboard" ? (
              hasConvexClient ? (
                <Leaderboard wallet={wallet} />
              ) : (
                <p className={NOTE_CLASS}>{t("The leaderboard is not available on this network.")}</p>
              )
            ) : null}
          </div>
        </div>
      </div>

      <RewardsPhoneBar
        redeemHref={redeemHref}
        redeemMinPoints={rewards?.redemption.pointsPerStep}
        claimableAmount={rewards?.availablePoints ?? 0}
      />

      <RewardsEducationDialog
        open={dialog === "primer"}
        onOpenChange={(open) => !open && setDialog(null)}
        onComplete={async () => {
          if (!wallet) getStarted?.()
          else await recordClientQuest("review-risk-basics")
        }}
      />
      <RewardsReferralDialog
        open={dialog === "referral"}
        onOpenChange={(open) => !open && setDialog(null)}
        link={referral.link}
        invited={referral.invited}
        active={referral.active}
        onCopy={() => recordClientQuest("share-referral-link")}
      />
      <RewardsPinMarketDialog
        open={dialog === "pin-pool" || dialog === "pin-lend"}
        onOpenChange={(open) => !open && setDialog(null)}
        markets={pinOptions}
        onPin={(slug) => pinMarket(dialog === "pin-lend" ? "lend" : "pool", slug).then(() => undefined)}
      />
    </>
  )
}

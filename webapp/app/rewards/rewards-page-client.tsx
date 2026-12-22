"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { usePaginatedQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { RewardsPromoTabId } from "@/app/lib/data/rewards/catalog"
import {
  questDialog,
  questHref,
  questsByTab as buildQuestsByTab,
  questTitle,
  type QuestDialog,
} from "@/app/lib/data/rewards/quests"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { useWalletRewards } from "@/app/lib/rewards/use-wallet-rewards"
import { useHistoryBackfill } from "@/app/lib/rewards/use-history-backfill"
import { pinMarket, recordClientQuest } from "@/app/lib/rewards/record-client-quest"
import { useReferralDialogData, type ReferralInvitee } from "@/app/lib/rewards/use-referral-dialog-data"
import { useRewardsWallet } from "@/app/lib/rewards/use-rewards-wallet"
import { maxRedeemSteps } from "@/app/lib/rewards/redeem-points"
import { formatDisplayDate, formatPointsValue } from "@/app/lib/format"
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
import { PortfolioRewardsCards } from "@/app/dashboard/_rewards-components/rewards-balance-hero"
import { RewardsQuestSection } from "@/app/dashboard/_rewards-components/quests-tab"
import {
  RewardsEducationDialog,
  RewardsPinMarketDialog,
  RewardsReferralDialog,
} from "@/app/dashboard/_rewards-components/rewards-task-dialogs"
import { truncateAddress } from "@/app/components/wallet-control-shared"
import { SECONDARY_BUTTON_LOOK_CLASS } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

const REWARDS_TABS = ["rewards", "referral", "leaderboard", "history"] as const
type RewardsTab = (typeof REWARDS_TABS)[number]
const TAB_LABELS: Record<RewardsTab, string> = {
  // The quests and points of the current season; the tab id stays "rewards" so /rewards links keep working.
  rewards: "Season 1",
  referral: "Referral",
  leaderboard: "Leaderboard",
  history: "History",
}

function resolveTab(value: string | null): RewardsTab {
  return REWARDS_TABS.find((tab) => tab === value) ?? "rewards"
}

const QUEST_SECTIONS: ReadonlyArray<{ id: Extract<RewardsPromoTabId, "getting-started" | "lend" | "borrow">; title: string }> = [
  { id: "getting-started", title: "Getting started" },
  { id: "lend", title: "Lend Rewards" },
  { id: "borrow", title: "Borrow Rewards" },
]

const HISTORY_KIND_LABELS: Record<string, string> = {
  quest: "Quest",
  fee: "Fees paid",
  redemption: "Fee discount",
}

/** An invited friend's first action, by kind; a kind not listed shows its amount only. */
const INVITEE_ACTION_LABELS: Record<string, string> = {
  supply: "Supply",
  pledge: "Pledge",
  borrow: "Borrow",
  repay: "Repay",
}

type LeaderboardRow = { rank: number; owner: string; invited: number; active: number }
type HistoryRow = { kind: "quest" | "fee" | "redemption"; key: string; points: number; at: number; bps?: number; endsAt?: number }

/*
 * The page sets the app's type scale (@/app/lib/ui/type-scale, DS1): the claimable points are its one large figure,
 * section titles are 16px medium, tabs 14px medium, stat labels 12px muted, quest cards 13px text over 12px captions,
 * and the tables take every table's format (the Loop table's: a 44px header strip, 15px text in 66px rows), with h-7
 * 13px buttons; only Claim is brand.
 */
/** A short muted line: a note, an empty list or a list loading. */
const NOTE_CLASS = "text-[13px] text-muted-foreground"
/** A table: the shared 15px text, its cells separate so the header strip keeps its rounded ends. */
const TABLE_CLASS = cn("border-separate border-spacing-0", TABLE_CELL_CLASS)
/** A table's body row: 66px. */
const BODY_ROW_CLASS = cn(TABLE_ROW_CLASS, "group")
/** A cell of a 66px row, its line under it (none under the last row). */
const CELL_CLASS = "border-b border-border px-3 py-2 group-last:border-b-0"
/** The referral counts: stat figures (20px), under the AVA balance; `FitFigure` steps a long one down. */
const REFERRAL_STAT_VALUE_CLASS = cn("mt-2 min-w-0 text-foreground", STAT_VALUE_CLASS, "text-[20px]")
/** A button: the row buttons' h-7 and 13px, in the shared secondary look (B2); only Claim is brand. */
const OUTLINE_BUTTON_CLASS = cn(
  "inline-flex items-center transition-colors disabled:pointer-events-none disabled:opacity-50",
  SECONDARY_BUTTON_LOOK_CLASS,
  ROW_BUTTON_CLASS,
)

const formatDate = formatDisplayDate
/** An amount of reward points with their name: "1,000 AVA". */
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
            // One width for "Copy link" and "Copied" from sm, so the swap does not move the link.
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

/** The invited friends, newest first: when each joined, its first action and whether it is active. */
function InviteesTable({ invitees }: { invitees: readonly ReferralInvitee[] }) {
  const { t } = useTranslation()
  return (
    <table className={cn("w-full max-w-[640px]", TABLE_CLASS)} aria-label={t("Invited")}>
      <thead>
        <tr className={TABLE_HEADER_ROW_CLASS}>
          <th className="px-3 text-start">{t("Wallet")}</th>
          <th className="px-3 text-start">{t("Date")}</th>
          <th className="px-3 text-start">{t("Action")}</th>
          <th className="px-3 text-end">{t("Status")}</th>
        </tr>
      </thead>
      <tbody>
        {invitees.map((invitee) => {
          const label = invitee.action ? INVITEE_ACTION_LABELS[invitee.action.kind] : undefined
          return (
            <tr key={invitee.wallet} className={BODY_ROW_CLASS}>
              <td className={cn(CELL_CLASS, "font-data")}>{truncateAddress(invitee.wallet)}</td>
              <td className={cn(CELL_CLASS, "text-muted-foreground")}>{formatDate(invitee.joinedAt)}</td>
              <td className={cn(CELL_CLASS, "text-foreground")}>
                {invitee.action
                  ? [label ? t(label) : null, formatCompactUsd(invitee.action.amountUsd)].filter(Boolean).join(" · ")
                  : "—"}
              </td>
              <td className={cn(CELL_CLASS, "text-end", invitee.activatedAt === null && "text-muted-foreground")}>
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

type BoardQuery = typeof api.wallet.rewards.leaderboard | typeof api.wallet.referrals.leaderboard

/**
 * A leaderboard: its rows are the same for every visitor and come from the CDN, one copy a minute for everyone; the
 * connected wallet's own place is read from Convex once a visit. As one live query per tab, any wallet earning a point
 * made Convex run the board again for every open Rewards tab. Sandbox answers both in the tab, as before.
 */
function useBoard(query: BoardQuery, wallet: string | null) {
  const sandbox = useIsSandbox()
  const shared = useFastQuery(query as typeof api.wallet.rewards.leaderboard, sandbox && wallet ? { wallet } : {}) as
    | { rows: unknown[]; me: unknown }
    | null
    | undefined
  const own = useOnceQuery(query as typeof api.wallet.rewards.leaderboard, !sandbox && wallet ? { wallet } : "skip") as { me: unknown } | null | undefined
  return useMemo(() => (shared && own?.me ? { ...shared, me: own.me } : shared), [shared, own])
}

/**
 * A chain's leaderboard: every wallet with points, ranked by them (`wallet.rewards.leaderboard`), with the connected
 * wallet's own place pinned on top, so the board is never empty to it. Sandbox keeps its seeded referral board below.
 */
export function PointsLeaderboardPanel({ wallet }: { wallet: string | null }) {
  const { t } = useTranslation()
  const board = useBoard(api.wallet.rewards.leaderboard, wallet) as
    | { rows: PointsBoardRow[]; me: Omit<PointsBoardRow, "wallet"> | null }
    | null
    | undefined

  if (board === undefined) return <p className={NOTE_CLASS}>{t("Loading…")}</p>
  const listed = board?.rows ?? []
  const me = wallet && board?.me ? { ...board.me, wallet: wallet.toLowerCase() } : null
  // The connected wallet's row leads the table when it is not among the listed ones.
  const rows = me && !listed.some((row) => row.wallet === me.wallet) ? [me, ...listed] : listed

  return (
    <div className="space-y-4" data-testid="points-leaderboard">
      <p className={NOTE_CLASS}>{t("Wallets ranked by AVA earned.")}</p>
      {me ? (
        <div
          className={cn(
            "flex min-h-12 items-center justify-between gap-3 rounded-md border border-brand/40 px-4 py-1.5",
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
        <table className={cn("w-full", TABLE_CLASS)}>
          <thead>
            <tr className={TABLE_HEADER_ROW_CLASS}>
              <th className="px-3 text-start">{t("Rank")}</th>
              <th className="px-3 text-start">{t("Wallet")}</th>
              <th className="px-3 text-end">{t("AVA earned")}</th>
              <th className="px-3 text-end">{t("Quests done")}</th>
              <th className="px-3 text-end">{t("Invited")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const mine = me !== null && row.wallet === me.wallet
              return (
                <tr key={row.wallet} data-mine={mine || undefined} className={cn(BODY_ROW_CLASS, mine && "text-brand")}>
                  <td className={cn(CELL_CLASS, "tabular-nums")}>#{row.rank}</td>
                  <td className={cn(CELL_CLASS, "font-data")}>
                    {truncateAddress(row.wallet)}
                    {mine ? <span className="ms-2 text-[12px]">({t("You")})</span> : null}
                  </td>
                  <td className={cn(CELL_CLASS, "text-end tabular-nums")}>{formatPointsValue(row.points)}</td>
                  <td className={cn(CELL_CLASS, "text-end tabular-nums")}>{row.quests}</td>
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
            "flex min-h-12 items-center justify-between gap-3 rounded-md border border-brand/40 px-4 py-1.5",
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
              const mine = wallet !== null && row.owner.toLowerCase() === wallet.toLowerCase()
              return (
                <tr key={row.owner} className={cn(BODY_ROW_CLASS, mine && "text-brand")}>
                  <td className={cn(CELL_CLASS, "tabular-nums")}>#{row.rank}</td>
                  <td className={cn(CELL_CLASS, "font-data")}>
                    {truncateAddress(row.owner)}
                    {mine ? <span className="ms-2 text-[12px]">({t("You")})</span> : null}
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

/** Sandbox lists its seeded referrers; a chain ranks every wallet by points. */
function Leaderboard({ wallet }: { wallet: string | null }) {
  return useIsSandbox() ? <LeaderboardPanel wallet={wallet} /> : <PointsLeaderboardPanel wallet={wallet} />
}

/** A history row's name: the quest it was earned for ("Supply $500"), else its kind. */
function historyLabel(row: HistoryRow, t: (key: string) => string): string {
  const quest = row.kind === "quest" && row.key.startsWith("quest:") ? questTitle(row.key.slice("quest:".length)) : undefined
  return t(quest ?? HISTORY_KIND_LABELS[row.kind] ?? HISTORY_KIND_LABELS.quest!)
}

function HistoryPanel({ wallet }: { wallet: string }) {
  const { t } = useTranslation()
  const { results, status, loadMore } = usePaginatedQuery(api.wallet.rewards.history, { wallet }, { initialNumItems: 25 })
  const rows = results as HistoryRow[]

  if (status === "LoadingFirstPage") return <p className={NOTE_CLASS}>{t("Loading…")}</p>
  if (rows.length === 0) return <p className={NOTE_CLASS}>{t("No AVA yet.")}</p>

  return (
    <div className="space-y-4">
      <table className={cn("w-full", TABLE_CLASS)}>
        <thead>
          <tr className={TABLE_HEADER_ROW_CLASS}>
            <th className="px-3 text-start">{t("Date")}</th>
            <th className="px-3 text-start">{t("Type")}</th>
            <th className="px-3 text-end">{t("Amount")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.kind}:${row.key}:${row.at}`} className={BODY_ROW_CLASS}>
              <td className={cn(CELL_CLASS, "whitespace-nowrap text-muted-foreground")}>{formatDate(row.at)}</td>
              <td className={cn(CELL_CLASS, "text-foreground")}>
                {historyLabel(row, t)}
                {row.kind === "redemption" && row.bps
                  ? ` · ${t("{bps} bps off until {date}")
                      .replace("{bps}", String(row.bps))
                      .replace("{date}", formatDate(row.endsAt ?? row.at))}`
                  : null}
              </td>
              <td
                className={cn(
                  CELL_CLASS,
                  "whitespace-nowrap text-end tabular-nums",
                  row.kind === "redemption" ? "text-muted-foreground" : "text-foreground",
                )}
              >
                {row.kind === "redemption" ? "−" : "+"}
                {avaLabel(row.points)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {status === "CanLoadMore" ? (
        <button type="button" onClick={() => loadMore(25)} className={OUTLINE_BUTTON_CLASS}>
          {t("Load more")}
        </button>
      ) : null}
    </div>
  )
}

/**
 * The Rewards page: points earned and claimable with the claim (a fee discount), then the Rewards (quests),
 * Referral, Leaderboard and History tabs. Replaces the Dashboard's former Rewards tab.
 */
export function RewardsPageClient() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { t } = useTranslation()
  const avana = useAvanaSessions()
  const walletId = avana.walletId
  // The Sandbox wallet on a Sandbox page, else the signed-in wallet: the Sandbox never asks for a wallet.
  const wallet = useRewardsWallet()
  // The address says which tab is open (S7-70): kept in a state of its own, the tab could stay on Leaderboard under a
  // link to Referral. A tap shows its tab at once, only until the address moves; from then on the address decides.
  const address = searchParams.toString()
  const [tapped, setTapped] = useState<{ tab: RewardsTab; at: string } | null>(null)
  if (tapped && tapped.at !== address) setTapped(null)
  const tab = tapped && tapped.at === address ? tapped.tab : resolveTab(searchParams.get("tab"))

  // The session's wallet, else the page's own (the Sandbox wallet), so the figures load for the wallet the page shows.
  const rewards = useWalletRewards(walletId ?? wallet)
  useHistoryBackfill(walletId, rewards)
  // Until the wallet's record arrives the quests and cards show skeletons: drawn from an empty record, every quest read
  // not done and then flipped to Earned a moment later.
  const rewardsLoading = Boolean(walletId ?? wallet) && rewards === undefined
  const questsByTab = useMemo(
    () => {
      // A connected wallet has done the connect quest, whether or not Convex has recorded it yet.
      const done = new Set(rewards?.completedQuests ?? [])
      if (wallet) done.add("connect-wallet")
      // A wallet that invited a friend has shared its link: copying it is the only way to invite.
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
  // Credit the link quest the card shows as Earned for an invite, so its points are counted too.
  const linkOwed = Boolean(
    rewards &&
      !rewards.completedQuests.has("share-referral-link") &&
      (rewards.completedQuests.has("invite-first-wallet") || rewards.completedQuests.has("bring-3-active-users")),
  )
  useEffect(() => {
    if (wallet && linkOwed) void recordClientQuest("share-referral-link")
  }, [wallet, linkOwed])
  const heldBps = rewards?.activeRedemptions.reduce((sum, r) => sum + r.bps, 0) ?? 0
  const canRedeem = rewards ? maxRedeemSteps(rewards.availablePoints, heldBps, rewards.redemption) > 0 : false
  // Redeeming is its own action page, like every other action; it comes back here.
  const redeemHref = canRedeem ? actionPagePath("rewards", "claim", { return: `/rewards?tab=${tab}` }) : undefined

  const [dialog, setDialog] = useState<QuestDialog | null>(null)
  const openQuest = useCallback(
    async (questId: string) => {
      const target = questDialog(questId)
      if (target) {
        setDialog(target)
        return
      }
      const href = questHref(questId)
      if (href) router.push(href)
    },
    [router],
  )
  const referral = useReferralDialogData(dialog === "referral")
  const pinOptions = useMemo(
    () =>
      dialog === "pin-pool"
        ? Object.values(avana.borrow.state.markets).map((market) => ({
            id: market.id,
            label: market.display.name,
            symbols: market.display.visuals?.map((visual) => visual.symbol),
            // Same-pair pools read apart: the venue, the fee tier and the Spoke ("Uniswap v4 · 0.01% · Loop").
            detail: [market.display.venue, market.display.feeTier, market.spokeName].filter(Boolean).join(" · "),
          }))
        : dialog === "pin-lend"
          ? Object.values(avana.lend.state.markets).map((market) => ({
              id: market.marketId,
              label: market.asset.symbol,
              symbols: [market.asset.symbol],
            }))
          : [],
    [dialog, avana.borrow.state.markets, avana.lend.state.markets],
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
            />
            {rewards && rewards.earnedPoints > 0 ? (
              // What the total is made of, so it reads apart from the quests' own sum (fees paid earn AVA too).
              <p className={NOTE_CLASS}>
                {t("Quests {quests} · Fees paid {fees} · Membership {tenure}")
                  .replace("{quests}", formatPointsValue(rewards.questPoints))
                  .replace("{fees}", formatPointsValue(rewards.feePoints))
                  .replace("{tenure}", formatPointsValue(rewards.tenurePoints))}
              </p>
            ) : null}
            {rewards && rewards.activeRedemptions.length > 0 ? (
              <section className="rounded-md border border-border p-4">
                <h2 className={STAT_LABEL_CLASS}>{t("Active fee discounts")}</h2>
                <ul className={cn("mt-2 space-y-1", LIST_TEXT_CLASS)}>
                  {rewards.activeRedemptions.map((redemption) => (
                    <li key={`${redemption.bps}:${redemption.endsAt}`}>
                      {t("{bps} bps off until {date}")
                        .replace("{bps}", String(redemption.bps))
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
              // Portfolio 2's tab strip: its gaps from sm, and 14px medium labels, muted until chosen.
              listClassName={cn(TAB_LIST_CLASS, TAB_FILL_LIST_CLASS)}
              // Equal columns on a phone (C24), as Portfolio's.
              tabClassName={cn(TAB_CLASS, TAB_FILL_CLASS)}
            />
            {tab === "rewards" && rewardsLoading ? (
              <div className={detailSectionStackClass} aria-busy="true" aria-label={t("Loading…")}>
                {[0, 1].map((section) => (
                  <div key={section} className="space-y-3">
                    <Skeleton className="h-5 w-40" />
                    {[0, 1, 2].map((row) => (
                      <Skeleton key={row} className="h-14 w-full" />
                    ))}
                  </div>
                ))}
              </div>
            ) : tab === "rewards" ? (
              <div className={detailSectionStackClass}>
                {QUEST_SECTIONS.map(({ id, title }) => {
                  const quests = questsByTab[id] ?? []
                  if (quests.length === 0) return null
                  return (
                    <RewardsQuestSection
                      key={id}
                      title={t(title)}
                      quests={quests}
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
                {!rewardsLoading && (questsByTab.referrals ?? []).length > 0 ? (
                  <RewardsQuestSection
                    title={t("Referral rewards")}
                    quests={questsByTab.referrals}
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
            {tab === "history" ? (
              !wallet ? (
                <p className={NOTE_CLASS}>{t("Connect a wallet to see your AVA history.")}</p>
              ) : hasConvexClient ? (
                <HistoryPanel wallet={wallet} />
              ) : (
                <p className={NOTE_CLASS}>{t("Not available")}</p>
              )
            ) : null}
          </div>
        </div>
      </div>

      <RewardsEducationDialog
        open={dialog === "primer"}
        onOpenChange={(open) => !open && setDialog(null)}
        onComplete={() => recordClientQuest("review-risk-basics")}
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

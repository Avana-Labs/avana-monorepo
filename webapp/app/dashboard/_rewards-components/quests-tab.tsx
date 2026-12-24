"use client"

import { useEffect, useState } from "react"
import {
  ArrowRight,
  Droplets,
  Flame,
  Layers3,
  Link2,
  LockKeyhole,
  Orbit,
  Repeat2,
  Rocket,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
  Wallet,
} from "@/app/components/icons"
import { CarouselArrowButtons, useOverflowCarousel } from "@/app/components/carousel-arrow-buttons"
import { type RewardsPromoTabId, type RewardsQuestIconId, type RewardsQuest } from "@/app/lib/data/rewards/catalog"
import { detailSectionStackClass } from "@/app/components/detail-page-primitives"
import { UnderlineTabStrip } from "@/app/components/tab-primitives"
import { SECONDARY_BUTTON_LOOK_CLASS } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { LendAccountSection } from "./lend-account-section"
import { BorrowAccountSection } from "./borrow-account-section"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { formatPointsValue } from "@/app/lib/format"
import { getLocalAssetIcon, localIconSrc } from "@/app/lib/local-asset-icons"
import {
  ROW_BUTTON_CLASS,
  SECTION_TITLE_CLASS,
  LIST_CAPTION_CLASS,
  LIST_TEXT_CLASS,
  LIST_TEXT_NUMERIC_CLASS,
} from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

/**
 * The quest cards' type. "default" is their own look. "compact" is the Rewards page's, on the shared type scale: a
 * 16px medium section title, 13px titles over 12px descriptions, the prize a 13px row figure (so the page's points
 * balance stays its one large figure) and an h-8 13px button.
 */
export type QuestCardsVariant = "default" | "compact"
/** The most cards the carousel shows at once (its `xl` width). */
const CARDS_IN_VIEW = 3

const QUEST_ICON_MAP: Record<RewardsQuestIconId, typeof Wallet> = {
  droplets: Droplets,
  flame: Flame,
  layers3: Layers3,
  link2: Link2,
  lockKeyhole: LockKeyhole,
  orbit: Orbit,
  repeat2: Repeat2,
  rocket: Rocket,
  shieldCheck: ShieldCheck,
  sparkles: Sparkles,
  target: Target,
  trophy: Trophy,
  wallet: Wallet,
}

/** The Avana logo: reward points are AVA. */
function PointsIcon({ size = 20 }: { size?: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a local icon already at its size
    <img
      src={localIconSrc(getLocalAssetIcon("AVA"))}
      alt=""
      width={size}
      height={size}
      className="shrink-0 object-contain"
      style={{ width: size, height: size }}
      aria-hidden
    />
  )
}

function AvanaQuestCard({
  quest,
  onTaskAction,
  inView,
  lead = false,
  loading = false,
  variant = "default",
}: {
  quest: RewardsQuest & { status?: string; progressLabel?: string }
  onTaskAction: (taskId: string) => Promise<unknown>
  /** One of the cards the carousel opens on: its picture is not left for later. */
  inView: boolean
  /** The page's first card: its picture is the largest first paint, so it is asked for ahead of everything else. */
  lead?: boolean
  /** The wallet's record is still on its way: the card is whole but its button, which would say a wrong state. */
  loading?: boolean
  variant?: QuestCardsVariant
}) {
  const { t } = useTranslation()
  const compact = variant === "compact"
  const Icon = QUEST_ICON_MAP[quest.iconId]
  const isClaimable = quest.status === "claimable"
  const isClaimed = quest.status === "claimed"
  const isDisabled = isClaimed || quest.status === "expired" || quest.cta === t("Waiting")
  const canAct =
    !loading &&
    (isClaimable || ((quest.status === "available" || quest.status === "in_progress") && quest.cta !== t("Waiting")))
  const rewardValue = formatPointsValue(Number(quest.reward.replace(/\D/g, "")))
  const metaLine = "progressLabel" in quest && quest.progressLabel ? quest.progressLabel : quest.description

  return (
    <div className="flex h-full flex-col">
      {/* Prize illustration sits on its own above the card — no panel, no overlap. */}
      <div className="flex justify-center pb-1">
        {quest.image ? (
          // eslint-disable-next-line @next/next/no-img-element -- already at its size: the optimizer drew each one again on a first visit
          <img
            src={quest.image}
            alt=""
            width={96}
            height={96}
            fetchPriority={lead ? "high" : undefined}
            loading={lead || inView ? "eager" : "lazy"}
            className={`h-24 w-24 object-contain drop-shadow-md transition duration-300 ${isClaimed ? "opacity-40 grayscale" : ""}`}
          />
        ) : (
          <div className="flex h-24 w-24 items-center justify-center">
            <Icon className="h-14 w-14 text-brand" strokeWidth={1.3} />
          </div>
        )}
      </div>

      <Card className="relative flex flex-1 flex-col items-center rounded-radius-md border border-border/60 bg-card p-3 text-center shadow-none">
        <h3
          className={
            compact
              ? cn("line-clamp-2", LIST_TEXT_CLASS, isClaimed && "opacity-55")
              : `line-clamp-2 text-[13px] font-normal leading-4 tracking-[-0.02em] text-foreground ${isClaimed ? "opacity-55" : ""}`
          }
        >
          {t(quest.title)}
        </h3>
        {/* Two lines at most (never three), and an earned quest's hint faded as designed (Josue, 23 Dec: revert T13). */}
        <p
          className={
            compact
              ? cn("line-clamp-2", LIST_CAPTION_CLASS, isClaimed && "opacity-55")
              : `mt-1 line-clamp-2 text-[13px] leading-4 text-muted-foreground ${isClaimed ? "opacity-55" : ""}`
          }
        >
          {t(metaLine)}
        </p>

        {/* The prize — coin + amount, the hero of the card. Pinned to the card's foot so the prizes and buttons of a
            row line up whether a description takes one line or two. */}
        <div className={`mt-auto flex items-center justify-center gap-1.5 pt-2.5 ${isClaimed ? "opacity-55" : ""}`}>
          <PointsIcon size={compact ? 16 : 22} />
          <span
            className={
              compact
                ? cn("font-data", LIST_TEXT_NUMERIC_CLASS)
                : "font-data text-[20px] font-normal leading-none tracking-tight text-foreground"
            }
          >
            {rewardValue}
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            if (canAct) {
              void onTaskAction(quest.id)
            }
          }}
          disabled={isDisabled || loading}
          aria-label={loading ? t("Loading…") : undefined}
          className={cn(
            "mt-3 inline-flex h-9 w-full items-center justify-center gap-1.5 px-3 text-[13px] font-normal transition-colors [&_svg]:size-4",
            // The row buttons' h-8 and 13px, across the card.
            compact && cn(ROW_BUTTON_CLASS, "w-full"),
            // B2: an open quest's button is the shared gray secondary look, never a cyan tint; only Claim is brand.
            loading
              ? "animate-pulse rounded-radius-sm bg-muted/60 text-transparent"
              : isClaimable
                ? "rounded-radius-sm bg-brand text-white shadow-sm hover:bg-brand/90"
                : isDisabled
                  ? "rounded-radius-sm bg-muted/60 text-muted-foreground"
                  : SECONDARY_BUTTON_LOOK_CLASS,
            // Phones read the card's state as a line, not a button (the card is the button there).
            "hidden sm:inline-flex",
          )}
        >
          {t(quest.cta)}
          {!isDisabled && !loading ? <ArrowRight /> : null}
        </button>
        <span
          aria-hidden
          className={cn(
            "mt-2 inline-flex items-center gap-1 text-[13px] sm:hidden [&_svg]:size-3.5",
            loading ? "animate-pulse rounded-xs bg-muted text-transparent" : isDisabled ? "text-muted-foreground" : "text-brand",
          )}
        >
          {t(quest.cta)}
          {!isDisabled && !loading ? <ArrowRight /> : null}
        </span>

        {quest.expiration ? (
          <div className={compact ? cn(LIST_CAPTION_CLASS, "mt-2") : "mt-2 text-[10px] text-muted-foreground"}>
            {t("Expiration")} · {quest.expiration}
          </div>
        ) : null}
        {/* On a phone the card itself acts, with no button inside it (owner rule): a tap anywhere on it does what the
            desktop button does. */}
        {canAct ? (
          <button
            type="button"
            onClick={() => void onTaskAction(quest.id)}
            aria-label={`${t(quest.cta)}: ${t(quest.title)}`}
            className="absolute inset-0 z-10 rounded-radius-md sm:hidden"
          />
        ) : null}
      </Card>
    </div>
  )
}

function RewardsPromoPanel({
  promoTabs,
  questsByTab,
  onTaskAction,
}: {
  promoTabs: ReadonlyArray<{ id: RewardsPromoTabId; label: string }>
  questsByTab: Record<RewardsPromoTabId, RewardsQuest[]>
  onTaskAction: (taskId: string) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const [activePromoTab, setActivePromoTab] = useState<RewardsPromoTabId>(promoTabs[0]?.id ?? "getting-started")

  useEffect(() => {
    const activateFromHash = () => {
      const hash = window.location.hash.slice(1)
      if (hash === "dashboard-borrow-account") setActivePromoTab("borrow")
      if (hash === "dashboard-lend-account") setActivePromoTab("lend")
    }

    activateFromHash()
    window.addEventListener("hashchange", activateFromHash)
    return () => window.removeEventListener("hashchange", activateFromHash)
  }, [])

  return (
    <section className="space-y-6">
      <UnderlineTabStrip
        items={promoTabs.map((tab) => ({ id: tab.id, label: t(tab.label) }))}
        value={activePromoTab}
        onChange={setActivePromoTab}
        ariaLabel={t("Rewards quest categories")}
        listClassName="w-max min-w-full gap-6 px-2 sm:gap-9 sm:px-0"
      />

      <RewardsPromoContent activePromoTab={activePromoTab} questsByTab={questsByTab} onTaskAction={onTaskAction} />
    </section>
  )
}

export function RewardsPromoContent({
  activePromoTab,
  questsByTab,
  onTaskAction,
  returnHref = "/portfolio",
  showRewards = true,
}: {
  activePromoTab: RewardsPromoTabId
  questsByTab: Record<RewardsPromoTabId, RewardsQuest[]>
  onTaskAction: (taskId: string) => Promise<unknown>
  returnHref?: string
  showRewards?: boolean
}) {
  const { t } = useTranslation()
  const activeQuests = questsByTab[activePromoTab] ?? []
  const rewardsSectionTitle =
    activePromoTab === "lend" ? t("Lend Rewards") : activePromoTab === "borrow" ? t("Borrow Rewards") : null

  return (
    <div className={detailSectionStackClass}>
      {activePromoTab === "lend" ? <LendAccountSection returnHref={returnHref} /> : null}
      {activePromoTab === "borrow" ? <BorrowAccountSection returnHref={returnHref} /> : null}

      {showRewards && activeQuests.length > 0 ? (
        <RewardsQuestSection title={rewardsSectionTitle} quests={activeQuests} onTaskAction={onTaskAction} />
      ) : showRewards ? (
        <p className="text-[13px] text-muted-foreground">{t("No quests here yet — check back soon.")}</p>
      ) : null}
    </div>
  )
}

export function RewardsQuestSection({
  title,
  quests,
  onTaskAction,
  lead = false,
  loading = false,
  variant = "default",
}: {
  /** The page's first section: its first picture loads ahead of the rest. */
  lead?: boolean
  /** The wallet's record is still on its way: the cards stand in place, each with its button still a placeholder. */
  loading?: boolean
  title?: string | null
  quests: Array<RewardsQuest & { status?: string; progressLabel?: string }>
  onTaskAction: (taskId: string) => Promise<unknown>
  /** "compact" on the Rewards page (the shared type scale); the default keeps the section's own look. */
  variant?: QuestCardsVariant
}) {
  const { t } = useTranslation()
  const { scrollerRef, canPrev, canNext, scrollByCard } = useOverflowCarousel()

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {title ? (
          <div>
            <h2
              className={
                variant === "compact"
                  ? SECTION_TITLE_CLASS
                  : "text-[16px] font-normal tracking-tight text-foreground md:text-[18px]"
              }
            >
              {title}
            </h2>
            <p className="mt-1 text-[13px] text-muted-foreground">
              {t("{count} rewards").replace("{count}", String(quests.length))}
            </p>
          </div>
        ) : (
          <span />
        )}
        {/* From 1024px the cards wrap into a grid, so there is nothing to scroll (no sideways scroll or arrows on desktop). */}
        {canPrev || canNext ? (
          <div className="lg:hidden">
            <CarouselArrowButtons
              canPrev={canPrev}
              canNext={canNext}
              onPrev={() => scrollByCard(-1)}
              onNext={() => scrollByCard(1)}
              prevLabel={t("Previous rewards")}
              nextLabel={t("Next rewards")}
            />
          </div>
        ) : null}
      </div>
      <div className="overflow-hidden">
        <div
          ref={scrollerRef}
          className="overflow-x-auto pb-1 [scrollbar-width:none] snap-x snap-mandatory [&::-webkit-scrollbar]:hidden lg:snap-none lg:overflow-visible"
        >
          <ul className="flex w-full gap-3 lg:grid lg:grid-cols-2 xl:grid-cols-4">
            {quests.map((quest, index) => (
              <li
                key={quest.id}
                data-carousel-card
                className="w-[min(220px,72%)] shrink-0 snap-start sm:w-[calc((100%-0.75rem)/2)] lg:w-auto lg:min-w-0"
              >
                <AvanaQuestCard
                  quest={quest}
                  inView={index < CARDS_IN_VIEW}
                  lead={lead && index === 0}
                  loading={loading}
                  onTaskAction={onTaskAction}
                  variant={variant}
                />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

/** Rewards quests surface: Avana-specific onboarding and challenge task tabs. */
export function QuestsTab({
  promoTabs,
  questsByTab,
  onTaskAction,
}: {
  promoTabs: ReadonlyArray<{ id: RewardsPromoTabId; label: string }>
  questsByTab: Record<RewardsPromoTabId, RewardsQuest[]>
  onTaskAction: (taskId: string) => Promise<unknown>
}) {
  return (
    <div className="space-y-6">
      <RewardsPromoPanel promoTabs={promoTabs} questsByTab={questsByTab} onTaskAction={onTaskAction} />
    </div>
  )
}

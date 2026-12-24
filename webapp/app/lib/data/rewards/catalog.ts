export type RewardsPromoTabId = "getting-started" | "lend" | "borrow" | "referrals"

export type RewardsQuestIconId =
  | "droplets"
  | "flame"
  | "layers3"
  | "link2"
  | "lockKeyhole"
  | "orbit"
  | "repeat2"
  | "rocket"
  | "shieldCheck"
  | "sparkles"
  | "target"
  | "trophy"
  | "wallet"

export type RewardsQuest = {
  id: string
  title: string
  description: string
  reward: string
  cta: string
  category: string
  iconId: RewardsQuestIconId
  /** Per-task illustration under public/asset-rewards; when absent the card falls back to iconId. */
  image?: string
  expiration?: string
  /** "available" until done, then "claimed"; the card shows its action only while it is available. */
  status?: string
  progressLabel?: string
}

export const REWARDS_PROMO_TABS = [
  { id: "lend", label: "Lend" },
  { id: "borrow", label: "Borrow" },
  { id: "referrals", label: "Referrals" },
] as const satisfies ReadonlyArray<{ id: RewardsPromoTabId; label: string }>

/**
 * Per-task illustration under public/asset-rewards; an unmapped id falls back to its tag icon.
 * Rendered via next/image, so the 1254² source ships downscaled as lazy WebP/AVIF.
 */
const REWARDS_IMAGE_BY_TASK_ID: Record<string, string> = {
  "connect-wallet": "/asset-rewards/w288/2.webp",
  "review-risk-basics": "/asset-rewards/w288/1.webp",
  "favorite-market": "/asset-rewards/w288/11.webp",
  "first-lend-deposit": "/asset-rewards/w288/3.webp",
  "supply-500-lend": "/asset-rewards/w288/5.webp",
  "favorite-lend-market": "/asset-rewards/w288/13.webp",
  "first-borrow": "/asset-rewards/w288/6.webp",
  "first-repay": "/asset-rewards/w288/10.webp",
  "pledge-uniswap-v3-position": "/asset-rewards/w288/14.webp",
  "share-referral-link": "/asset-rewards/w288/12.webp",
  "invite-first-wallet": "/asset-rewards/w288/4.webp",
  "bring-3-active-users": "/asset-rewards/w288/8.webp",
  // The set's last three, so no quest falls back to a line icon (Josue, 23 Dec): an arrow looping up around coins,
  // a hand passing a coin, and the hourglass of Umbrella's cooldown.
  "first-loop": "/asset-rewards/w288/7.webp",
  "first-swap": "/asset-rewards/w288/9.webp",
  "stake-umbrella": "/asset-rewards/w288/15.webp",
}

export function imageForTask(taskId: string): string | undefined {
  return REWARDS_IMAGE_BY_TASK_ID[taskId]
}

export function emptyRewardsQuestsByTab<T>(): Record<RewardsPromoTabId, T[]> {
  return {
    "getting-started": [],
    lend: [],
    borrow: [],
    referrals: [],
  }
}

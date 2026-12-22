import { questTitle } from "@/app/lib/data/rewards/quests"

/** A row of the wallet's AVA history (services/convex `wallet.rewards.history`). */
export type RewardsHistoryRow = {
  kind: "quest" | "fee" | "redemption"
  key: string
  points: number
  at: number
  bps?: number
  endsAt?: number
}

const HISTORY_KIND_LABELS: Record<string, string> = {
  quest: "Quest",
  fee: "Fees paid",
  redemption: "Fee discount",
}

/** A history row's name: the quest it was earned for ("Supply $500"), else its kind. */
export function rewardsHistoryLabel(row: RewardsHistoryRow, t: (key: string) => string): string {
  const quest = row.kind === "quest" && row.key.startsWith("quest:") ? questTitle(row.key.slice("quest:".length)) : undefined
  return t(quest ?? HISTORY_KIND_LABELS[row.kind] ?? HISTORY_KIND_LABELS.quest!)
}

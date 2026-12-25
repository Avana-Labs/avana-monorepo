import { api } from "@/convex/_generated/api"
import { rewardsWriteTarget } from "./rewards-write-target"

/** Tells Convex the app saw a quest that no chain event shows (`wallet.clientQuests.record`): signing in, reading the risk primer, pinning a market, copying the invite link. */
export type ClientQuestRecorder = (questId: string) => Promise<void>

/** Pins a market to the signed-in wallet's watchlist (`wallet.pinnedMarkets.pin`); Convex checks that the market exists and awards the pin quest once. */
export async function pinMarket(scope: "lend" | "pool", slug: string): Promise<boolean> {
  try {
    const target = await rewardsWriteTarget()
    if (!target) return false
    await target.client.mutation(api.wallet.pinnedMarkets.pin, { wallet: target.wallet, scope, slug })
    return true
  } catch {
    return false
  }
}

export const recordClientQuest: ClientQuestRecorder = async (questId) => {
  try {
    const target = await rewardsWriteTarget()
    if (!target) return
    await target.client.mutation(api.wallet.clientQuests.record, { wallet: target.wallet, questId })
  } catch {
    // Quest tracking is optional.
  }
}

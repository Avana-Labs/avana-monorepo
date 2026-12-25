import { describe, expect, it } from "vitest"
import { CLIENT_QUEST_POINTS } from "@/convex/lib/clientQuests"
import { QUEST_POINTS } from "@/convex/lib/rewards"
import { questHref, questsByTab } from "@/app/lib/data/rewards/quests"

const labels = { earned: "Earned" }
const all = (completed: string[]) => Object.values(questsByTab(labels, new Set(completed))).flat()
const byId = (completed: string[], id: string) => all(completed).find((q) => q.id === id)!

describe("rewards quests", () => {
  it("shows the Convex points of the real quests", () => {
    for (const [id, points] of Object.entries(QUEST_POINTS)) {
      expect(byId([], id).reward, id).toBe(`${points} AVA`)
    }
  })

  it("shows the Convex points of the client quests that are live", () => {
    expect(byId([], "connect-wallet").reward).toBe(`${CLIENT_QUEST_POINTS["connect-wallet"]} AVA`)
    expect(byId([], "connect-wallet")).toMatchObject({ status: "available", cta: "Get Started" })
    expect(byId(["connect-wallet"], "connect-wallet")).toMatchObject({ status: "claimed", cta: "Earned" })
    expect(questHref("connect-wallet")).toBe("/portfolio")
  })
})

import { describe, expect, it } from "vitest"
import { formatHealthFactor } from "@/app/lib/home-view-model"
import { criticalLine, hf, itemCopy, type DigestItem } from "../notification-digest"

// The banner and the drawer write a health factor as the reviews, receipts, pickers and Portfolio do: one helper, so a
// position under 1.10 never reads "1.10" in the banner while the page beside it reads "1.09".

const t = (key: string) => key
const f = { money: (usd: number) => `$${usd.toFixed(2)}`, when: () => "soon" }
const critical = (healthFactor: number): DigestItem => ({
  id: "health-low:1:a:b",
  kind: "health-low",
  urgency: 90,
  subject: "GHO/USDC",
  href: "/borrow/collateral/gho-usdc",
  at: 0,
  healthFactor,
  alertBelow: 1.5,
  positionKey: "1:a:b",
})

describe("the banner and drawer health figure", () => {
  it.each([4.4849, 4.4851, 1.0957, 0.996, 1.5, 2])("%s reads as everywhere else", (value) => {
    expect(hf(value)).toBe(formatHealthFactor(value))
  })

  it("is never rounded up onto the line it is under", () => {
    expect(criticalLine(critical(1.0957), null, t)).toBe("Can you look at this? Your GHO / USDC position is at 1.09 health.")
    expect(itemCopy(critical(0.996), t, f).body).toBe("GHO / USDC is at 0.99 health, under your 1.50 alert.")
  })
})

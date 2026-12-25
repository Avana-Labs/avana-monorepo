import { describe, expect, it } from "vitest"
import { buildNewsItems } from "@/app/borrow/_detail/lib/news"

describe("detail page content honesty", () => {
  it("news builder does not inject picsum placeholders", () => {
    const items = buildNewsItems({
      summary: "x",
      stats: [],
      history: [{ date: "2025-01-01", title: "Onboarded", description: "Added" }],
    } as never)
    expect(items.every((item) => !item.imageUrl?.includes("picsum"))).toBe(true)
  })

  it("moves deployment metadata into the risk parameters feed", () => {
    const items = buildNewsItems({
      summary: "x",
      stats: [{ label: "Deployed On", value: "March 18, 2024" }],
      history: [{ date: "2025-01-01", title: "Onboarded", description: "Added" }],
    } as never)
    expect(items[0]).toMatchObject({
      title: "Deployed",
      source: "Deployment",
      time: "March 18, 2024",
    })
  })
})

import { describe, expect, it } from "vitest"
import { SANDBOX_TRANSLATIONS } from "../translations"

const page = SANDBOX_TRANSLATIONS["markets:getTransactionsPage"]!
const rows = Array.from({ length: 30 }, (_, index) => ({ id: `row-${index}` }))
const ctx = { hasEngine: true, read: async () => rows }

// B7: the Sandbox's Activity History pages on with "Show more" as a chain's does.
describe("Sandbox markets:getTransactionsPage", () => {
  it("lists the snapshot rows after the last one shown, with the next page's cursor", async () => {
    expect(await page({ scope: "lend", slug: "gho", after: "row-24", limit: 3 }, ctx)).toEqual({
      rows: [{ id: "row-25" }, { id: "row-26" }, { id: "row-27" }],
      next: "row-27",
    })
    expect(await page({ scope: "lend", slug: "gho", after: "row-27", limit: 25 }, ctx)).toEqual({
      rows: [{ id: "row-28" }, { id: "row-29" }],
      next: null,
    })
  })

  it("ends on a cursor it does not hold", async () => {
    expect(await page({ scope: "lend", slug: "gho", after: "gone" }, ctx)).toEqual({ rows: [], next: null })
    expect(await page({ scope: "lend", slug: "gho", after: "row-1" }, { hasEngine: false, read: async () => null })).toEqual({ rows: [], next: null })
  })
})

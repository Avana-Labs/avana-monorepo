import { describe, expect, it } from "vitest"
import { getProcessingTitle } from "@/app/lib/action-system/action-page-labels"

describe("getProcessingTitle", () => {
  it("p1-27: Pledge maps to Pledging, never Pledgeing", () => {
    expect(getProcessingTitle("Pledge", "$1.00")).toBe("Pledging $1.00")
    expect(getProcessingTitle("Pledge", "$1.00")).not.toMatch(/Pledgeing/)
  })

  it("A6: names a fee claim by its Collect fees verb", () => {
    expect(getProcessingTitle("Collect fees", "$1.00")).toBe("Collecting fees $1.00")
  })
})

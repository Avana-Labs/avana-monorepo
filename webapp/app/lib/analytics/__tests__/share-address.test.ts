import { describe, expect, it } from "vitest"
import { withoutShareToken } from "../share-address"

describe("the address a visit is counted under", () => {
  it("leaves out the token that opens a shared chat", () => {
    expect(withoutShareToken(`https://app.avana.cc/share/${"a1".repeat(24)}?x=1#top`)).toBe("https://app.avana.cc/share/[token]?x=1#top")
  })
  it("leaves every other address as it is", () => {
    expect(withoutShareToken("https://app.avana.cc/borrow/collateral/1")).toBe("https://app.avana.cc/borrow/collateral/1")
  })
})

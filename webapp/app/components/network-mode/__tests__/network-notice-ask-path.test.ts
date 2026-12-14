import { describe, expect, it } from "vitest"
import { isAskAIPath } from "../network-notice"

describe("network notice on Ask AI", () => {
  it("is hidden on /ask and its threads only", () => {
    expect(isAskAIPath("/ask")).toBe(true)
    expect(isAskAIPath("/ask/abc")).toBe(true)
    expect(isAskAIPath("/asking")).toBe(false)
    expect(isAskAIPath("/portfolio")).toBe(false)
    expect(isAskAIPath("/")).toBe(false)
  })
})

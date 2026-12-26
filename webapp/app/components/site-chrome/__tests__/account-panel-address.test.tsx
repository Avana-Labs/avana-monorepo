import { describe, expect, it } from "vitest"
import { panelAddress } from "../account-panel"
import { shortAddress } from "@/app/lib/short-address"

describe("the account panel's address", () => {
  it("is shortened like every other address in the app", () => {
    const address = "0x1234567890abcdef1234567890abcdef12345678"
    expect(panelAddress(address)).toBe(shortAddress(address))
    expect(panelAddress(address)).toBe("0x1234…5678")
  })
})

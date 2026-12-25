import { describe, expect, it } from "vitest"
import { mainButtonLook, mainButtonState } from "../main-button"

const action = { label: "Deposit" }
const step = { label: "Get LP", href: "/actions/swap" }

describe("mainButtonState next step", () => {
  it("is the gray neutral button before an amount", () => {
    expect(mainButtonLook(mainButtonState({ step, needsAmount: true, action })).tone).toBe("muted")
  })

  it("turns brand once an amount is typed", () => {
    expect(mainButtonLook(mainButtonState({ step, needsAmount: false, action })).tone).toBe("brand")
  })

  it("keeps access and network steps brand", () => {
    expect(mainButtonLook(mainButtonState({ access: { label: "Enter the testnet" }, needsAmount: true, action })).tone).toBe("brand")
  })
})

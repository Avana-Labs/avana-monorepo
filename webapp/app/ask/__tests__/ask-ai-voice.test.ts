import { describe, expect, it } from "vitest"
import { isVoiceConfirm } from "../components/ask-ai-voice"
import { asProposal } from "../components/ask-ai-action-proposal"

describe("Ask AI voice approval", () => {
  it("hears a short yes as a confirmation", () => {
    for (const phrase of ["yes", "Confirm.", "do it", "go ahead!"]) expect(isVoiceConfirm(phrase)).toBe(true)
  })
  it("treats anything longer as a question", () => {
    for (const phrase of ["yes but what about fees", "don't do it", "confirm my balance"]) expect(isVoiceConfirm(phrase)).toBe(false)
  })
})

describe("Ask AI proposals", () => {
  it("keeps intent and drops anything that is not a proposal", () => {
    expect(asProposal({ proposed: true, type: "swap", from: "eth", to: "usdc", amount: "0.1" })).toMatchObject({ type: "swap" })
    expect(asProposal({ proposed: true, type: "action", product: "lend", kind: "deposit" })).toMatchObject({ product: "lend" })
    expect(asProposal({ proposed: false, message: "no" })).toBeNull()
    expect(asProposal({ proposed: true, type: "action" })).toBeNull()
  })
})

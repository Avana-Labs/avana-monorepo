// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { languageNote } from "../../convex/askAIAgent"

describe("the answer is in the latest message's language, not the chat's", () => {
  it.each(["Did my last action go through?", "Deposit 9,000,000 USDC into Earn", "What is my health factor?", "show my loops"])("%s: English", (message) => {
    expect(languageNote(message)).toContain("is in English")
  })
  it.each(["Que me recomiendas", "Deposita 1,5 ETH en Earn", "Wat is mijn rente in Earn", "Mostre o saldo do meu Earn", "Was ist in meinem Earn", "GHO", "USDC 借款利率"])("%s: its own language", (message) => {
    expect(languageNote(message)).not.toContain("is in English")
  })
})

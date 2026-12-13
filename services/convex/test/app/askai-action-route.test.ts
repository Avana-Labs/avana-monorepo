// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { describe, expect, it } from "vitest"
import { routeAskAITurn } from "../../convex/lib/askAI/domainGate"

describe("Ask AI routes action and check-in asks to their tools", () => {
  it.each([
    ["Lend 100 USDC", "propose_action"],
    ["borrow 50 GHO", "propose_action"],
    ["swap 0.1 ETH to USDC", "propose_swap"],
    ["alert me if ETH goes above 4000", "create_checkin"],
    ["Check in with me when ETH drops below $2,000", "create_checkin"],
  ])("%s", (prompt, tool) => {
    expect(routeAskAITurn(prompt).tools).toContain(tool)
  })
  it("leaves questions on their read tools", () => {
    expect(routeAskAITurn("What are my positions?").tools).not.toContain("propose_action")
  })
})

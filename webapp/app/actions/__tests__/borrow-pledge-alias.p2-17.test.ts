import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { actionPagePath, isValidAction, normalizeActionKind } from "@/app/lib/action-system/contracts"

describe("borrow pledge vocabulary", () => {
  it("P2-17: a pledge is Borrow's supply, at the one address /actions/pledge, with borrow txn filters", () => {
    expect(normalizeActionKind("borrow", "pledge")).toBe("supply")
    expect(isValidAction("borrow", "pledge")).toBe(true)
    expect(actionPagePath("borrow", "pledge")).toBe("/actions/pledge")
    expect(actionPagePath("borrow", "supply")).toBe("/actions/pledge")

    const history = readFileSync(
      resolve(__dirname, "../../components/detail-transaction-table/kind-configs.ts"),
      "utf8",
    )
    expect(history).toMatch(/borrow: "Borrow"/)
    expect(history).toMatch(/repay: "Repay"/)

    const client = readFileSync(
      resolve(__dirname, "../../components/action-page/borrow-action-page-client.tsx"),
      "utf8",
    )
    // The Borrow select step names the choice in its search field; the description line over it went in C24.
    expect(client).toMatch(/"Search tokens"/)
    expect(client).not.toMatch(/Choose the asset to borrow/)
    expect(client).not.toMatch(/Pledge LP collateral before you can borrow against this market/)
    expect(client).not.toMatch(/blockedRedirectHref/)
  })
})

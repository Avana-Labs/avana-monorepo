import { describe, expect, it } from "vitest"
import { parseUmbrellaAmount, parseUmbrellaAsset, umbrellaProposalHref, umbrellaTabPath } from "../tab-param"

describe("umbrella asset link", () => {
  it("adds the asset to the tab path", () => {
    expect(umbrellaTabPath("unstake", "USDC")).toBe("/umbrella?tab=unstake&asset=USDC")
    expect(umbrellaTabPath("unstake")).toBe("/umbrella?tab=unstake")
  })
  it("reads a symbol or stake token, upper-cased", () => {
    expect(parseUmbrellaAsset("stkusdc")).toBe("USDC")
    expect(parseUmbrellaAsset("gho")).toBe("GHO")
    expect(parseUmbrellaAsset(undefined)).toBeUndefined()
    expect(parseUmbrellaAsset(" ")).toBeUndefined()
  })
  it("prefills an Ask AI proposal's tab, reserve and amount", () => {
    expect(umbrellaProposalHref({ kind: "stake", assetId: "sandbox:gho", amount: "100" })).toBe(
      "/umbrella?tab=stake&asset=gho&amount=100",
    )
    expect(umbrellaProposalHref({ kind: "unstake" })).toBe("/umbrella?tab=unstake")
    // Cooldown and claim proposals open their own tabs; a kind that is no tab opens on Stake.
    expect(umbrellaProposalHref({ kind: "cooldown", assetId: "umbrella-USDC" })).toBe("/umbrella?tab=cooldown&asset=USDC")
    expect(umbrellaProposalHref({ kind: "claim" })).toBe("/umbrella?tab=claim")
    expect(umbrellaProposalHref({ kind: "stakeSupply" })).toBe("/umbrella?tab=stake")
    expect(parseUmbrellaAmount("100")).toBe("100")
    expect(parseUmbrellaAmount("0")).toBeUndefined()
    expect(parseUmbrellaAmount("1e9")).toBeUndefined()
  })
})

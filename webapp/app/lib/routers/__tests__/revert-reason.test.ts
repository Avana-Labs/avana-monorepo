import { encodeErrorResult, parseAbi } from "viem"
import { describe, expect, it } from "vitest"
import { blockedCtaLabel } from "@/app/lib/action-system/blocked-ui"
import { humanizeBlockedReason } from "@/app/lib/action-system/blocked-reason"
import { loopBlockedCta, translateLoopMessage } from "@/app/lib/loop-system/messages"
import { feeNeededMessage, parseFeeNeeded } from "@/app/lib/routers/fee-balance"
import { REVERT_REASONS, REVERT_UNKNOWN, revertCta, revertReason } from "@/app/lib/routers/revert-reason"

const t = (key: string) => key
const reverted = (data: string) => new Error("reverted", { cause: Object.assign(new Error("execution reverted"), { data }) })

describe("revertReason", () => {
  it("names the reason of a custom error, wherever the client put its bytes", () => {
    expect(revertReason(reverted("0xe450d38c" + "0".repeat(192)))).toBe(REVERT_REASONS.balance)
    expect(revertReason(Object.assign(new Error("x"), { raw: "0x3ad30dd0" }))).toBe(REVERT_REASONS.borrowCap)
    expect(revertReason(new Error('reverted with the following signature:\n0x489aabb5\n\nUnable to decode'))).toBe(REVERT_REASONS.setup)
  })

  it("reads an Error(string)", () => {
    const data = encodeErrorResult({ abi: parseAbi(["error Error(string)"]), errorName: "Error", args: ["ERC20: transfer amount exceeds balance"] })
    expect(revertReason(reverted(data))).toBe(REVERT_REASONS.balance)
  })

  it("never says the chain rejected it, and gives every reason its own button label", () => {
    expect(revertReason(reverted("0xdeadbeef"))).toBe(REVERT_UNKNOWN)
    for (const message of [...Object.values(REVERT_REASONS), REVERT_UNKNOWN]) {
      expect(message).not.toMatch(/chain|reject/i)
      expect(revertCta(message)!.split(" ").length).toBeLessThanOrEqual(4)
      expect(blockedCtaLabel(message).label).toBe(revertCta(message))
      expect(loopBlockedCta(t, message)).toBe(revertCta(message))
      // Not scrubbed for the word "wallet".
      expect(humanizeBlockedReason(message)).toBe(message)
    }
  })
})

describe("feeNeededMessage", () => {
  it("rounds up, and reads back as the fee's token on every form's button", () => {
    const message = feeNeededMessage(1_980_001_000_000_000_000n, 18, "GHO")
    expect(message).toBe("You need 1.99 GHO in your wallet for the fee.")
    expect(parseFeeNeeded(message)).toEqual({ amount: "1.99", symbol: "GHO" })
    expect(blockedCtaLabel(message, { symbol: "LP" })).toEqual({ label: "Insufficient {symbol}", symbol: "GHO" })
    expect(loopBlockedCta(t, message)).toBe("Insufficient GHO")
    expect(translateLoopMessage(t, message)).toBe(message)
    expect(humanizeBlockedReason(message)).toBe(message)
  })
})

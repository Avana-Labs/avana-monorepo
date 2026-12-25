import { describe, expect, it } from "vitest"
import {
  BORROW_ASSET_KIND_CONFIG,
  LEND_KIND_CONFIG,
  LOOP_KIND_CONFIG,
  resolveTransactionKindLabel,
  resolveTransactionKindTone,
} from "../kind-configs"

describe("LEND_KIND_CONFIG", () => {
  it("names and tones the feed's borrow rows as the Borrow and Loop pages do", () => {
    for (const kind of ["borrow", "repay", "liquidation"]) {
      expect(resolveTransactionKindLabel(LEND_KIND_CONFIG, kind)).toBe(resolveTransactionKindLabel(BORROW_ASSET_KIND_CONFIG, kind))
      expect(resolveTransactionKindTone(LEND_KIND_CONFIG, kind)).toBe(resolveTransactionKindTone(BORROW_ASSET_KIND_CONFIG, kind))
    }
    expect(resolveTransactionKindTone(LEND_KIND_CONFIG, "borrow")).toBe(resolveTransactionKindTone(LOOP_KIND_CONFIG, "borrow"))
    expect(resolveTransactionKindTone(LEND_KIND_CONFIG, "borrow")).toBeDefined()
  })
})

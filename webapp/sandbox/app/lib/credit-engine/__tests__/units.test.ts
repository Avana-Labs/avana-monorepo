import { describe, expect, it } from "vitest"
import {
  TOKEN_DECIMALS,
  USD_DECIMALS,
  WAD_DECIMALS,
  formatFixed,
  parseFixed,
} from "@sandbox/app/lib/credit-engine"

describe("credit-engine units", () => {
  it("round-trips fixed-point parsing and formatting", () => {
    expect(formatFixed(parseFixed("123.456789", USD_DECIMALS), USD_DECIMALS)).toBe("123.456789")
    expect(formatFixed(parseFixed("1.25", TOKEN_DECIMALS), TOKEN_DECIMALS)).toBe("1.25")
    expect(formatFixed(parseFixed("0.075", WAD_DECIMALS), WAD_DECIMALS)).toBe("0.075")
  })
})

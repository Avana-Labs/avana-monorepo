import { describe, expect, it } from "vitest"
import {
  formatLoopActivityMarketLabel,
  formatLoopBorrowLabel,
  formatLoopPairLabel,
  formatLoopSupplyLabel,
  translateLoopBorrowLabel,
  translateLoopMarketLabel,
  translateLoopSupplyLabel,
} from "@/app/lib/loop-system/market-labels"
import { resolveLoopTokenLogo } from "@/app/lib/loop-system/token-logo"

const identityT = (key: string) => key

describe("loop market labels", () => {
  it("formats pair and role labels", () => {
    expect(formatLoopPairLabel("USDC", "GHO")).toBe("USDC / GHO")
    expect(formatLoopSupplyLabel("USDC / USDT")).toBe("Supply USDC / USDT")
    expect(formatLoopBorrowLabel("GHO")).toBe("Borrow GHO")
  })

  it("normalizes canonical symbols to user-facing tickers, leg by leg", () => {
    expect(formatLoopSupplyLabel("CRVUSD")).toBe("Supply crvUSD")
    expect(formatLoopBorrowLabel("CRVUSD")).toBe("Borrow crvUSD")
    expect(formatLoopPairLabel("CRV", "CRVUSD")).toBe("CRV / crvUSD")
    expect(formatLoopSupplyLabel("USDC/CRVUSD")).toBe("Supply USDC / crvUSD")
  })

  it("uses capitalized verb keys when phrase templates are untranslated", () => {
    expect(translateLoopSupplyLabel(identityT, "USDC")).toBe("Supply USDC")
    expect(translateLoopBorrowLabel(identityT, "GHO")).toBe("Borrow GHO")
    expect(translateLoopMarketLabel(identityT, "USDC / USDT", "USDC")).toBe("Supply USDC / USDT · Borrow USDC")
  })

  it("uses localized phrase templates when provided", () => {
    const t = (key: string) => (key === "Borrow {borrow}" ? "Emprunter {borrow}" : key)
    expect(translateLoopBorrowLabel(t, "GHO")).toBe("Emprunter GHO")
  })

  it("labels activity from the loaded market, else from the slug, else as Loop", () => {
    const resolve = (id: string) => (id === "v4-stable" ? { pairLabel: "USDC / USDT", debtSymbol: "USDC" } : null)
    expect(formatLoopActivityMarketLabel("v4-stable", resolve)).toBe("USDC / USDT / USDC")
    expect(formatLoopActivityMarketLabel("usdc-usdt")).toBe("USDC / USDT")
    expect(formatLoopActivityMarketLabel(undefined)).toBe("Loop")
  })

  it("resolves a pair's logo from its first leg", () => {
    expect(resolveLoopTokenLogo("USDC / USDT")).toBe(resolveLoopTokenLogo("usdc"))
    expect(resolveLoopTokenLogo("")).toBe(resolveLoopTokenLogo("USDC"))
  })
})

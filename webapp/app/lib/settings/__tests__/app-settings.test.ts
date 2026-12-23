// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import {
  APP_SETTINGS_STORAGE_KEY,
  DEFAULT_APP_SETTINGS,
  actionDeadlineSeconds,
  effectiveSlippageBps,
  fromRemoteAppSettings,
  getAppSettings,
  normalizeAppSettings,
  resetAppSettingsForTests,
  setAppSettings,
  toRemoteAppSettings,
} from "../app-settings"
import { formatCompactCurrency, currencyContext, formatTokenQuantity } from "@/app/lib/currency/format"
import { setCompactNumbers } from "@/app/lib/currency/active-rate"
import { formatCompactUsd } from "@/app/lib/borrow-market-rows"

afterEach(() => {
  window.localStorage.clear()
  resetAppSettingsForTests()
  setCompactNumbers(true)
})

describe("app settings", () => {
  it("keeps known, in-range fields and defaults the rest", () => {
    expect(normalizeAppSettings(null)).toEqual(DEFAULT_APP_SETTINGS)
    const settings = normalizeAppSettings({
      slippageBps: 9_000,
      deadlineMinutes: 2,
      alerts: { healthFactorBelow: 1.3, rateChanges: true },
      askAiModel: "huge",
      compactNumbers: false,
    })
    expect(settings.slippageBps).toBeNull()
    expect(settings.deadlineMinutes).toBe(30)
    expect(settings.alerts).toEqual({ ...DEFAULT_APP_SETTINGS.alerts, rateChanges: true })
    expect(settings.askAiModel).toBe("auto")
    expect(settings.compactNumbers).toBe(false)
  })

  it("persists a change and reads it back after a reload", () => {
    setAppSettings({ slippageBps: 120, deadlineMinutes: 45, alerts: { liquidationRisk: false } })
    expect(JSON.parse(window.localStorage.getItem(APP_SETTINGS_STORAGE_KEY) ?? "{}")).toMatchObject({ slippageBps: 120 })
    resetAppSettingsForTests()
    const reloaded = getAppSettings()
    expect(effectiveSlippageBps(reloaded)).toBe(120)
    expect(reloaded.alerts.liquidationRisk).toBe(false)
    expect(reloaded.alerts.transactionUpdates).toBe(true)
    expect(actionDeadlineSeconds()).toBe(2_700n)
  })

  it("uses Auto slippage (0.5%) until a custom value is set", () => {
    expect(effectiveSlippageBps(getAppSettings())).toBe(50)
  })

  it("sends Auto to the profile as 0 and reads 0 back as Auto", () => {
    expect(toRemoteAppSettings(DEFAULT_APP_SETTINGS).slippageBps).toBe(0)
    expect(fromRemoteAppSettings({ theme: "dark" })).toBeNull()
    expect(fromRemoteAppSettings({ slippageBps: 0, compactNumbers: false })).toMatchObject({ slippageBps: null, compactNumbers: false })
  })

  it("sends only fields the profile's preferences validator accepts, and keeps device-only ones on a pull", () => {
    // The Convex validator (services/convex lib/preferences.ts) refuses a save with any other field.
    const accepted = ["compactNumbers", "slippageBps", "deadlineMinutes", "oneApprovalPerToken", "alerts", "askAiModel", "askAiAaveData"]
    expect(Object.keys(toRemoteAppSettings({ ...DEFAULT_APP_SETTINGS, askAiVoice: false, askAiMemory: true })).sort()).toEqual(accepted.sort())
    setAppSettings({ askAiVoice: false, askAiMemory: true })
    expect(fromRemoteAppSettings({ compactNumbers: false })).toMatchObject({ compactNumbers: false, askAiVoice: false, askAiMemory: true })
  })
})

describe("compact numbers", () => {
  it("shows exact grouped values when off", () => {
    const usd = currencyContext("USD", 1)
    expect(formatCompactCurrency(1_234_567, usd)).toBe("$1.23M")
    expect(formatCompactUsd(1_234_567)).toBe("$1.23M")
    expect(formatTokenQuantity(29_460_000, "USDC")).toBe("29.46M USDC")
    setCompactNumbers(false)
    expect(formatCompactCurrency(1_234_567, usd)).toBe("$1,234,567.00")
    expect(formatCompactUsd(1_234_567)).toBe("$1,234,567.00")
    expect(formatTokenQuantity(29_460_000, "USDC")).toBe("29,460,000.00 USDC")
  })
})

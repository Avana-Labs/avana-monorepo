import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_ALERTS } from "@/convex/lib/preferences"
import { SANDBOX_POSITION_ALERTS_KEY } from "@/app/lib/sandbox-session-key"
import {
  APP_SETTINGS_STORAGE_KEY,
  DEFAULT_APP_SETTINGS,
  getAppSettings,
  HEALTH_FACTOR_ALERT_OPTIONS,
  resetAppSettingsForTests,
} from "@/app/lib/settings/app-settings"
import {
  buildDigest,
  buildFeed,
  DEFAULT_FEED_ALERTS,
  type FeedAlerts,
  type FeedRecords,
} from "@sandbox/app/lib/sandbox-engine/wallet/notifications"
import { alertLevelOf, hf, itemCopy, POSITION_ALERT_PRESETS, summaryLine, watchItems, type Digest, type DigestItem } from "../notification-digest"
import { resetSandboxPositionAlertsForTests, setSandboxPositionAlert, useSandboxAlertArgs } from "../use-notification-feed"

vi.mock("@/app/lib/network-mode/client", () => ({ useIsSandbox: () => true }))

// XM6: the Summary read "under your 2.00 alert" while Settings said 1.50. The sentence, the row's health bar ("Your
// alert") and its alert chips all name `alertLevelOf` the same item, and an item with no level takes the wallet's
// Settings level, never a fixed 2.

const t = (key: string) => key
const NOW = 1_800_000_000_000
const SETTINGS_BELOW = 1.5
const f = { money: (usd: number) => `$${usd.toFixed(2)}`, when: () => "soon", alertBelow: SETTINGS_BELOW }

const inputs = (positions: Array<{ key: string; below: number }> | undefined) => ({
  now: NOW,
  name: null,
  alerts: { ...DEFAULT_FEED_ALERTS, healthFactorBelow: SETTINGS_BELOW, ...(positions ? { positions } : {}) },
  supplies: [],
  loops: [],
  positions: [
    { key: "market:wbtc-usdc", subject: "WBTC/USDC", href: "/borrow/collateral/wbtc-usdc", healthFactor: 1.4, at: NOW },
    { key: "loop:eth-gho", subject: "ETH/GHO", href: "/loop/markets/eth-gho", healthFactor: 1.6, at: NOW },
  ],
  tranches: [],
  transactions: [],
  holdings: [],
  lendRates: [],
  previewUntil: 0,
})

/** The level a row names: its health bar's "Your alert" and the chip shown as chosen. */
const rowLevel = (item: DigestItem) => hf(alertLevelOf(item, f.alertBelow))
const positionItems = (d: Digest) => [...d.needs, ...d.watch].filter((item) => item.positionKey)

describe("one alert level per position: Summary, rows and Settings (XM6)", () => {
  it("with no level set from a row, every sentence and row names the Settings level", () => {
    const d = buildDigest(inputs(undefined))
    const under = d.needs.find((item) => item.positionKey === "market:wbtc-usdc")!
    expect(under.kind).toBe("health-low")
    expect(summaryLine(d, t, f)).toContain("WBTC / USDC is at 1.40 health, under your 1.50 alert.")
    expect(summaryLine(d, t, f)).toContain("above 1.50")
    expect(positionItems(d).map(rowLevel)).toEqual(["1.50", "1.50"])
  })

  it("a level set from a row is the level its Summary sentence and its row both name", () => {
    const d = buildDigest(inputs([{ key: "market:wbtc-usdc", below: 2 }]))
    const under = d.needs.find((item) => item.positionKey === "market:wbtc-usdc")!
    expect(itemCopy(under, t, f).body).toBe(`WBTC/USDC is at 1.40 health, under your ${rowLevel(under)} alert.`)
    expect(summaryLine(d, t, f)).toContain(`under your ${rowLevel(under)} alert`)
    // The other position keeps the Settings level in its row.
    const other = positionItems(d).find((item) => item.positionKey === "loop:eth-gho")!
    expect(rowLevel(other)).toBe("1.50")
  })

  it("for every position the Summary's level is the row's level", () => {
    for (const overrides of [undefined, [{ key: "loop:eth-gho", below: 2 }], [{ key: "market:wbtc-usdc", below: 1.25 }]]) {
      const d = buildDigest(inputs(overrides))
      for (const item of positionItems(d)) {
        if (item.kind === "health-low") expect(itemCopy(item, t, f).body).toContain(`under your ${rowLevel(item)} alert`)
      }
      const near = watchItems(d.watch, f.alertBelow).find((item) => item.positionKey)
      if (d.needs.length === 0 && near) expect(summaryLine(d, t, f)).toContain(`nearest your ${rowLevel(near)} alert`)
    }
  })

  it("an item that carries no level takes the wallet's Settings level, not 2", () => {
    const item: DigestItem = { id: "health-low:market:x", kind: "health-low", urgency: 60, subject: "X/Y", href: "/x", at: 1, healthFactor: 1.4, positionKey: "market:x" }
    expect(alertLevelOf(item, 1.5)).toBe(1.5)
    expect(itemCopy(item, t, f).body).toBe("X/Y is at 1.40 health, under your 1.50 alert.")
    const d: Digest = { name: null, brief: { periodMs: 0, netValueUsd: null, changeUsd: null, earnedUsd: null, best: null, rateMoves: [] }, needs: [item], watch: [], critical: null }
    expect(summaryLine(d, t, f)).toContain("above 1.50")
    // Things to watch measures "near its alert" from the same level: 2.10 is not near a 1.50 alert (× 1.1 = 1.65), only a 2.00 one.
    const watched: DigestItem = { id: "position:market:z", kind: "position", urgency: 10, subject: "Z", href: "/z", at: 1, healthFactor: 2.1, positionKey: "market:z" }
    expect(watchItems([watched], 1.5)).toEqual([])
    expect(watchItems([watched], 2)).toHaveLength(1)
  })
})

// QA, 23 Dec, a fresh Sandbox wallet: "CRV / crvUSD is at 1.80 health, under your 2.00 alert. Deleverage to bring it
// back above 2.00." while Settings → Alerts and every row said 1.50. The browser's Settings held 1.50 and, from an
// earlier wallet, a 2.00 level on the starter loop "loop:crv-crvusd": the new wallet inherited it.
describe("a fresh wallet names one alert level: Summary, rows, Settings and the engine", () => {
  const QA_DEVICE_SETTINGS = {
    ...DEFAULT_APP_SETTINGS,
    alerts: { ...DEFAULT_APP_SETTINGS.alerts, healthFactorBelow: 1.5, positions: [{ key: "loop:crv-crvusd", below: 2 }] },
  }
  const crvLoop = (alerts: FeedAlerts) => ({
    ...inputs(undefined),
    alerts,
    positions: [
      { key: "loop:crv-crvusd", subject: "CRV/crvUSD", href: "/loop/markets/crv-crvusd", healthFactor: 1.8, at: NOW },
      { key: "market:wbtc-usdc", subject: "WBTC/USDC", href: "/borrow/collateral/wbtc-usdc", healthFactor: 2.4, at: NOW },
    ],
  })
  const records = (healthFactor: number): FeedRecords => ({
    transactions: [],
    tranches: [],
    riskSnapshots: [],
    loops: [{ marketSlug: "crv-crvusd", status: "open", healthFactor, openedAt: NOW - 1000, lastUpdatedAt: NOW - 500 }],
    names: { market: () => "CRV/crvUSD", spoke: () => undefined },
  })

  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    resetAppSettingsForTests()
    resetSandboxPositionAlertsForTests()
  })
  afterEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  it("one default: Settings, the Sandbox engine and the backend all start at the same level", () => {
    expect(DEFAULT_FEED_ALERTS.healthFactorBelow).toBe(DEFAULT_APP_SETTINGS.alerts.healthFactorBelow)
    expect(DEFAULT_ALERTS.healthFactorBelow).toBe(DEFAULT_APP_SETTINGS.alerts.healthFactorBelow)
  })

  it("a level another wallet set on this device never reaches the fresh Sandbox wallet", () => {
    window.localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(QA_DEVICE_SETTINGS))
    const settingsBelow = getAppSettings().alerts.healthFactorBelow
    // Settings → Alerts shows the device's level.
    expect(hf(settingsBelow)).toBe("1.50")
    const { result } = renderHook(() => useSandboxAlertArgs())
    const sent = result.current.alerts as FeedAlerts
    expect(sent.healthFactorBelow).toBe(1.5)
    expect(sent.positions).toBeUndefined()

    const d = buildDigest(crvLoop(sent))
    const fmt = { ...f, alertBelow: settingsBelow }
    const summary = summaryLine(d, t, fmt)
    expect(summary).not.toContain("2.00")
    expect(summary).not.toContain("under your")
    // 1.80 sits above a 1.50 alert: no Needs you, and every row names the Settings level.
    expect(d.needs.filter((item) => item.positionKey)).toEqual([])
    expect(positionItems(d).map((item) => hf(alertLevelOf(item, settingsBelow)))).toEqual(["1.50", "1.50"])
    // The engine's feed fires at the same level: no "Health factor is low" for 1.80.
    expect(buildFeed(records(1.8), NOW, sent).filter((item) => item.kind === "health")).toEqual([])
  })

  it("with nothing set at all, Summary, rows, Settings and the engine name the default", () => {
    const settingsBelow = getAppSettings().alerts.healthFactorBelow
    const { result } = renderHook(() => useSandboxAlertArgs())
    const sent = result.current.alerts as FeedAlerts
    expect(sent.healthFactorBelow).toBe(settingsBelow)
    const d = buildDigest(crvLoop(sent))
    const level = hf(settingsBelow)
    expect(summaryLine(d, t, { ...f, alertBelow: settingsBelow })).toContain(`under your ${level} alert`)
    expect(summaryLine(d, t, { ...f, alertBelow: settingsBelow })).toContain(`above ${level}`)
    expect(positionItems(d).map((item) => hf(alertLevelOf(item, settingsBelow)))).toEqual([level, level])
    expect(buildFeed(records(1.8), NOW, sent).some((item) => item.kind === "health")).toBe(settingsBelow > 1.8)
  })

  it("a level set from a row belongs to this Sandbox wallet: its sentence, row, chip and feed all use it", () => {
    window.localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({ ...QA_DEVICE_SETTINGS, alerts: { ...QA_DEVICE_SETTINGS.alerts, positions: undefined } }))
    const { result } = renderHook(() => useSandboxAlertArgs())
    act(() => setSandboxPositionAlert("loop:crv-crvusd", 2))
    const sent = result.current.alerts as FeedAlerts
    expect(sent.positions).toEqual([{ key: "loop:crv-crvusd", below: 2 }])
    // Kept with the Sandbox session, not in the device's Settings.
    expect(window.sessionStorage.getItem(SANDBOX_POSITION_ALERTS_KEY)).toContain("loop:crv-crvusd")
    expect(getAppSettings().alerts.positions).toBeUndefined()
    const d = buildDigest(crvLoop(sent))
    const crv = d.needs.find((item) => item.positionKey === "loop:crv-crvusd")!
    expect(hf(alertLevelOf(crv, 1.5))).toBe("2.00")
    expect(summaryLine(d, t, { ...f, alertBelow: 1.5 })).toContain("under your 2.00 alert")
    expect(buildFeed(records(1.8), NOW, sent).some((item) => item.kind === "health")).toBe(true)
  })
})

describe("every alert level Settings offers", () => {
  it("has its chip in Things to watch, 1.10 included", () => {
    expect(POSITION_ALERT_PRESETS.map((preset) => preset.below).sort()).toEqual([...HEALTH_FACTOR_ALERT_OPTIONS].sort())
  })
})

import { useSyncExternalStore } from "react"

/**
 * The Settings panel's values that are not display preferences (theme, language, currency and hide
 * balances stay in their providers). One store for React and non-React readers: the swap and router
 * code read slippage and the deadline at execution time, the formatters read compact numbers.
 * Persisted in local storage and mirrored into the Convex wallet profile by the preferences sync.
 */
export const HEALTH_FACTOR_ALERT_OPTIONS = [1.1, 1.25, 1.5, 2] as const
export type HealthFactorAlert = (typeof HEALTH_FACTOR_ALERT_OPTIONS)[number]
export const ASK_AI_MODEL_OPTIONS = ["auto", "fast", "thorough"] as const
export type AskAiModel = (typeof ASK_AI_MODEL_OPTIONS)[number]

export type AlertSettings = {
  healthFactorBelow: HealthFactorAlert
  liquidationRisk: boolean
  rewardsReady: boolean
  rateChanges: boolean
  transactionUpdates: boolean
  /** Per-position alert levels set in the notifications drawer (services/convex lib/preferences.ts). */
  positions?: PositionAlert[]
}

export type PositionAlert = { key: string; below: HealthFactorAlert }
export const MAX_POSITION_ALERTS = 50

/** Known levels and keys only, the last `MAX_POSITION_ALERTS` kept; undefined when none is left. */
export function positionAlertsOf(raw: unknown): PositionAlert[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const kept = new Map<string, HealthFactorAlert>()
  for (const entry of raw as Array<Record<string, unknown>>) {
    const key = typeof entry?.key === "string" ? entry.key.trim() : ""
    const below = HEALTH_FACTOR_ALERT_OPTIONS.find((option) => option === entry?.below)
    if (key && key.length <= 120 && below !== undefined) kept.set(key, below)
  }
  return kept.size ? [...kept].slice(-MAX_POSITION_ALERTS).map(([key, below]) => ({ key, below })) : undefined
}

export type AppSettings = {
  compactNumbers: boolean
  /** Custom max slippage in bps; null is Auto. */
  slippageBps: number | null
  deadlineMinutes: number
  oneApprovalPerToken: boolean
  alerts: AlertSettings
  askAiModel: AskAiModel
  askAiAaveData: boolean
  /** The mic in Ask AI's input and saying "confirm" to open the wallet; kept on this device. */
  askAiVoice: boolean
  /** Ask AI keeps chats only when on: off, a chat is deleted once you leave it (B1z15, 15 Dec 2026). */
  askAiMemory: boolean
}

export const AUTO_SLIPPAGE_BPS = 50
export const MAX_SLIPPAGE_BPS = 500
export const MIN_DEADLINE_MINUTES = 5
export const MAX_DEADLINE_MINUTES = 180

export const DEFAULT_APP_SETTINGS: AppSettings = {
  compactNumbers: true,
  slippageBps: null,
  deadlineMinutes: 30,
  oneApprovalPerToken: false,
  alerts: {
    // Josue, 22 Dec: alert at health below 2 by default, so a position shows up well before it is at risk.
    healthFactorBelow: 2,
    liquidationRisk: true,
    rewardsReady: true,
    rateChanges: false,
    transactionUpdates: true,
  },
  askAiModel: "auto",
  askAiAaveData: true,
  askAiVoice: true,
  askAiMemory: false,
}

export const APP_SETTINGS_STORAGE_KEY = "avana-settings"

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback
}

function integerIn(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : null
}

/** Keep only known, in-range fields of a stored or remote settings blob; everything else takes its default. */
export function normalizeAppSettings(raw: unknown): AppSettings {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const alerts = (input.alerts && typeof input.alerts === "object" ? input.alerts : {}) as Record<string, unknown>
  const defaults = DEFAULT_APP_SETTINGS
  const threshold = HEALTH_FACTOR_ALERT_OPTIONS.find((option) => option === alerts.healthFactorBelow)
  const model = ASK_AI_MODEL_OPTIONS.find((option) => option === input.askAiModel)
  return {
    compactNumbers: bool(input.compactNumbers, defaults.compactNumbers),
    slippageBps: integerIn(input.slippageBps, 1, MAX_SLIPPAGE_BPS),
    deadlineMinutes: integerIn(input.deadlineMinutes, MIN_DEADLINE_MINUTES, MAX_DEADLINE_MINUTES) ?? defaults.deadlineMinutes,
    oneApprovalPerToken: bool(input.oneApprovalPerToken, defaults.oneApprovalPerToken),
    alerts: {
      healthFactorBelow: threshold ?? defaults.alerts.healthFactorBelow,
      liquidationRisk: bool(alerts.liquidationRisk, defaults.alerts.liquidationRisk),
      rewardsReady: bool(alerts.rewardsReady, defaults.alerts.rewardsReady),
      rateChanges: bool(alerts.rateChanges, defaults.alerts.rateChanges),
      transactionUpdates: bool(alerts.transactionUpdates, defaults.alerts.transactionUpdates),
      ...(positionAlertsOf(alerts.positions) ? { positions: positionAlertsOf(alerts.positions) } : {}),
    },
    askAiModel: model ?? defaults.askAiModel,
    askAiAaveData: bool(input.askAiAaveData, defaults.askAiAaveData),
    askAiVoice: bool(input.askAiVoice, defaults.askAiVoice),
    askAiMemory: bool(input.askAiMemory, defaults.askAiMemory),
  }
}

/** Stable identity string for echo detection in the profile sync. */
export function serializeAppSettings(settings: AppSettings): string {
  return JSON.stringify(normalizeAppSettings(settings))
}

let current: AppSettings = DEFAULT_APP_SETTINGS
let loaded = false
const listeners = new Set<() => void>()

function readStored(): AppSettings {
  try {
    const raw = window.localStorage.getItem(APP_SETTINGS_STORAGE_KEY)
    return normalizeAppSettings(raw ? JSON.parse(raw) : null)
  } catch {
    return DEFAULT_APP_SETTINGS
  }
}

function ensureLoaded(): void {
  if (loaded || typeof window === "undefined") return
  loaded = true
  current = readStored()
  window.addEventListener("storage", (event) => {
    if (event.key !== APP_SETTINGS_STORAGE_KEY) return
    current = readStored()
    for (const listener of listeners) listener()
  })
}

export function getAppSettings(): AppSettings {
  ensureLoaded()
  return current
}

export function setAppSettings(patch: Partial<Omit<AppSettings, "alerts">> & { alerts?: Partial<AlertSettings> }): void {
  ensureLoaded()
  const next = normalizeAppSettings({ ...current, ...patch, alerts: { ...current.alerts, ...patch.alerts } })
  if (serializeAppSettings(next) === serializeAppSettings(current)) return
  current = next
  try {
    window.localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Private mode or a full quota: the setting still applies to this tab.
  }
  for (const listener of listeners) listener()
}

export function subscribeAppSettings(listener: () => void): () => void {
  ensureLoaded()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Server renders and the first client render use the defaults, so hydration always matches. */
export function useAppSettings(): AppSettings {
  return useSyncExternalStore(subscribeAppSettings, getAppSettings, () => DEFAULT_APP_SETTINGS)
}

/** The max slippage in bps that swaps use and the Loop popover starts from. */
export function effectiveSlippageBps(settings: AppSettings = getAppSettings()): number {
  return settings.slippageBps ?? AUTO_SLIPPAGE_BPS
}

export function deadlineSeconds(settings: AppSettings = getAppSettings()): number {
  return settings.deadlineMinutes * 60
}

/** How long a sent router action and its signatures stay valid on chain. */
export function actionDeadlineSeconds(): bigint {
  return BigInt(deadlineSeconds())
}

/** Test hook: forget the loaded value so the next read goes back to storage. */
export function resetAppSettingsForTests(): void {
  current = DEFAULT_APP_SETTINGS
  loaded = false
  listeners.clear()
}

/**
 * Settings kept on this device only: the wallet profile's preferences validator has no field for them, so a save that
 * carried them would be refused whole, and a profile never resets them.
 */
type DeviceOnlyKey = "askAiVoice" | "askAiMemory"

/** The settings fields of the Convex wallet profile's preferences (slippage 0 is Auto). */
export type RemoteAppSettings = Omit<AppSettings, "slippageBps" | DeviceOnlyKey> & { slippageBps: number }

const REMOTE_KEYS = [
  "compactNumbers",
  "slippageBps",
  "deadlineMinutes",
  "oneApprovalPerToken",
  "alerts",
  "askAiModel",
  "askAiAaveData",
] as const

export function toRemoteAppSettings(settings: AppSettings): RemoteAppSettings {
  const { askAiVoice: _voice, askAiMemory: _memory, ...synced } = settings
  return { ...synced, slippageBps: settings.slippageBps ?? 0 }
}

/**
 * The settings a profile holds, or null when it holds none of them yet (then the local ones seed it). The device-only
 * ones keep their value on this device.
 */
export function fromRemoteAppSettings(
  preferences: Record<string, unknown> | null | undefined,
  device: Pick<AppSettings, DeviceOnlyKey> = getAppSettings(),
): AppSettings | null {
  if (!preferences || !REMOTE_KEYS.some((key) => preferences[key] !== undefined)) return null
  return normalizeAppSettings({
    ...preferences,
    slippageBps: preferences.slippageBps === 0 ? null : preferences.slippageBps,
    askAiVoice: device.askAiVoice,
    askAiMemory: device.askAiMemory,
  })
}

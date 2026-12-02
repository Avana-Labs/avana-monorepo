// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The trading, alert and Ask AI preferences a wallet keeps in `walletProfiles.preferences`, with their bounds and the
// defaults that apply while a field is absent. No server imports: the schema and the profile mutations both read these.

import { v } from "convex/values";

/** Slippage the wallet sets by hand, in bps; 0 (or absent) means Auto. */
export const SLIPPAGE_BPS_RANGE = { min: 0, max: 500 } as const;
/** Transaction deadline, in minutes. */
export const DEADLINE_MINUTES_RANGE = { min: 5, max: 180 } as const;
/** The health factors a wallet may be alerted below. */
export const HEALTH_ALERT_THRESHOLDS = [1.1, 1.25, 1.5, 2] as const;

export const askAiModelValidator = v.union(v.literal("auto"), v.literal("fast"), v.literal("thorough"));
export type AskAiModel = "auto" | "fast" | "thorough";

export const alertSettingsValidator = v.object({
  healthFactorBelow: v.number(),
  liquidationRisk: v.boolean(),
  rewardsReady: v.boolean(),
  rateChanges: v.boolean(),
  transactionUpdates: v.boolean(),
});

export interface AlertSettings {
  readonly healthFactorBelow: number;
  readonly liquidationRisk: boolean;
  readonly rewardsReady: boolean;
  readonly rateChanges: boolean;
  readonly transactionUpdates: boolean;
}

export const DEFAULT_ALERTS: AlertSettings = { healthFactorBelow: 1.5, liquidationRisk: true, rewardsReady: true, rateChanges: false, transactionUpdates: true };

/** The stored fields beyond display: spread into the schema's preferences object. */
export const storedPreferenceFields = {
  compactNumbers: v.optional(v.boolean()),
  slippageBps: v.optional(v.number()),
  deadlineMinutes: v.optional(v.number()),
  oneApprovalPerToken: v.optional(v.boolean()),
  alerts: v.optional(alertSettingsValidator),
  askAiModel: v.optional(askAiModelValidator),
  askAiAaveData: v.optional(v.boolean()),
  /** The Ask AI thread the wallet had open last, so another device reopens it; at most 100 characters. */
  askAiLastThreadId: v.optional(v.string()),
};

/** The same fields as a save accepts them: `slippageBps: 0` returns the wallet to Auto. */
export const savedPreferenceFields = storedPreferenceFields;

export interface StoredPreferences {
  compactNumbers?: boolean;
  slippageBps?: number;
  deadlineMinutes?: number;
  oneApprovalPerToken?: boolean;
  alerts?: AlertSettings;
  askAiModel?: AskAiModel;
  askAiAaveData?: boolean;
  askAiLastThreadId?: string;
}

const clampInt = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n)));

/** The nearest allowed health threshold. */
export function healthThreshold(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_ALERTS.healthFactorBelow;
  return HEALTH_ALERT_THRESHOLDS.reduce((best, t) => (Math.abs(t - n) < Math.abs(best - n) ? t : best), HEALTH_ALERT_THRESHOLDS[0] as number);
}

/** Longest Ask AI thread id kept as the last-open thread. */
export const ASK_AI_LAST_THREAD_ID_MAX = 100;

/**
 * Brings the numeric fields within their bounds; a non-finite slippage or deadline is dropped. Slippage 0 (Auto) is kept
 * so a save can reset it. The last-open Ask AI thread id is trimmed and an over-long one dropped; an empty one stays so
 * a save can clear it (the profile merge then leaves the field out).
 */
export function sanitizeStoredPreferences<T extends { slippageBps?: number; deadlineMinutes?: number; alerts?: AlertSettings; askAiLastThreadId?: string }>(p: T): T {
  const out = { ...p };
  if (typeof out.askAiLastThreadId === "string") {
    const id = out.askAiLastThreadId.trim();
    if (id.length <= ASK_AI_LAST_THREAD_ID_MAX) out.askAiLastThreadId = id;
    else delete out.askAiLastThreadId;
  }
  if (typeof out.slippageBps === "number") {
    if (Number.isFinite(out.slippageBps)) out.slippageBps = clampInt(out.slippageBps, SLIPPAGE_BPS_RANGE.min, SLIPPAGE_BPS_RANGE.max);
    else delete out.slippageBps;
  }
  if (typeof out.deadlineMinutes === "number") {
    if (Number.isFinite(out.deadlineMinutes)) out.deadlineMinutes = clampInt(out.deadlineMinutes, DEADLINE_MINUTES_RANGE.min, DEADLINE_MINUTES_RANGE.max);
    else delete out.deadlineMinutes;
  }
  if (out.alerts) out.alerts = { ...out.alerts, healthFactorBelow: healthThreshold(out.alerts.healthFactorBelow) };
  return out;
}

/** The wallet's manual slippage in bps, or null for Auto (0 or absent). */
export function slippageBpsFor(profile: { preferences?: { slippageBps?: number } } | null | undefined): number | null {
  const bps = profile?.preferences?.slippageBps;
  return bps === undefined || bps <= 0 ? null : bps;
}

/** The wallet's alert settings, the defaults filling what it has not set. */
export function alertSettingsFor(profile: { preferences?: { alerts?: AlertSettings } } | null | undefined): AlertSettings {
  const a = profile?.preferences?.alerts;
  return a ? { ...DEFAULT_ALERTS, ...a, healthFactorBelow: healthThreshold(a.healthFactorBelow) } : DEFAULT_ALERTS;
}

/** The wallet's Ask AI defaults: the model choice and whether Aave data may be read. */
export function askAiSettingsFor(profile: { preferences?: { askAiModel?: AskAiModel; askAiAaveData?: boolean } } | null | undefined): { model: AskAiModel; aaveData: boolean } {
  return { model: profile?.preferences?.askAiModel ?? "auto", aaveData: profile?.preferences?.askAiAaveData ?? true };
}

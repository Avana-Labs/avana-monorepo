// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The shape and defaults of the point-redemption rules. No imports: the webapp reads these, so this module must stay free
// of server code (the checks and the database access live in redemption.ts).

export interface RedemptionRules {
  readonly pointsPerStep: number;
  readonly bpsPerStep: number;
  readonly days: number;
  /** The most bps off that redemptions may give a wallet at once, on top of its tenure discount. */
  readonly maxBps: number;
}

/**
 * Each 100 AVA (reward points) = 0.2 bps off for 30 days, at any time; at most 2 bps of redeemed discount at once, so
 * 1,000 AVA fill it. Redemptions made under earlier rules keep the bps and the end date stored with them.
 */
export const DEFAULT_REDEMPTION: RedemptionRules = { pointsPerStep: 100, bpsPerStep: 0.2, days: 30, maxBps: 2 };

/**
 * The most steps a wallet can redeem now: what its points pay for, within the cap on the discount it may hold at once.
 * Zero when it cannot redeem.
 */
export function redeemableSteps(availablePoints: number, heldBps: number, rules: RedemptionRules): number {
  const byPoints = Math.floor(availablePoints / rules.pointsPerStep);
  // The bps are tenths, which a float cannot hold exactly: (2 - 0.6) / 0.2 comes to 6.999…, and it is 7 steps.
  const byCap = Math.floor((rules.maxBps - heldBps) / rules.bpsPerStep + 1e-9);
  return Math.max(0, Math.min(byPoints, byCap));
}

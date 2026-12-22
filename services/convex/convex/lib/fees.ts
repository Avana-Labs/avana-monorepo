// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The frontend fee and the total shown before signing (Q-409). The app charges 10 bps on every app action that moves
// value: supply, withdraw, pledge, withdraw collateral, borrow, repay, repay with collateral, deleverage (also Loop's
// reduce leverage), swap, loop (on the total borrowed, in the debt token), close (on the debt repaid), Umbrella stake,
// unstake and reward claims, and LP fee claims (on each claimed token, in that token). Free: actions that move no
// tokens (Umbrella's cooldown, a points redemption) and keeper liquidations, which are not app actions.
//
// Router model (Q-231, contracts/design/routers.md): every app action is one call to AvanaBorrowRouter or
// AvanaActionRouter, signed by the wallet that acts, with the fee inside the same call. The fee is an amount the wallet
// signs (a Permit2 transfer leg or an approval the router pulls); the router forwards it to the `feeRecipient` its
// `FEE_SOURCE` RiskModule names (the same timelocked address that receives the liquidation fee share) and reverts above
// `MAX_FEE_BPS` = 25 bps of the action's basis as the router measures it on chain, so the 25 bps ceiling of the listing
// ARFC is enforced by the contract, not only by these rules. The fee and the action succeed or fail together; a direct
// contract call outside the routers pays none. The rules live in Convex (`feeConfig`, never above the same 25 bps);
// this module is the one place that turns them into amounts, and the app passes the same figure as the router call's
// `fee`, so the amount shown is the amount sent. The gas estimate is the simulation of the router call.

export type FeeAction =
  | "supply"
  | "withdraw"
  | "pledge"
  | "borrow"
  | "repay"
  | "withdrawCollateral"
  | "repayWithCollateral"
  | "deleverage"
  | "swap"
  | "loop"
  | "close"
  | "stake"
  | "unstake"
  | "claimRewards"
  | "claimFees";

export const FEE_ACTIONS: readonly FeeAction[] = [
  "supply",
  "withdraw",
  "pledge",
  "borrow",
  "repay",
  "withdrawCollateral",
  "repayWithCollateral",
  "deleverage",
  "swap",
  "loop",
  "close",
  "stake",
  "unstake",
  "claimRewards",
  "claimFees",
];

/** Ceiling the listing ARFC commits to: the app never charges more without a new ARFC. */
export const MAX_FEE_BPS = 25;

/**
 * Whether the user pays the amount (supply, pledge, repay) or receives it (withdraw, borrow). The batch puts the fee
 * first for a paying action and last for a receiving one, whose tokens reach the wallet only during the action. A loop
 * pays: its loan goes into the NFT, so the fee comes from the wallet's debt token before the steps. A close receives:
 * what the repayment leaves comes back to the wallet, and the fee follows it.
 */
export const DIRECTION: Readonly<Record<FeeAction, "pay" | "receive">> = {
  supply: "pay",
  pledge: "pay",
  repay: "pay",
  repayWithCollateral: "pay",
  deleverage: "pay",
  swap: "pay",
  loop: "pay",
  stake: "pay",
  withdraw: "receive",
  borrow: "receive",
  withdrawCollateral: "receive",
  close: "receive",
  unstake: "receive",
  claimRewards: "receive",
  claimFees: "receive",
};

/**
 * Actions whose basis is a USD value paid in the market's debt stablecoin: pledge and withdraw collateral (the
 * position's oracle value; the router caps it at 25 bps of the credit's oracle value).
 */
export const LP_VALUE_ACTIONS: ReadonlySet<FeeAction> = new Set<FeeAction>(["pledge", "withdrawCollateral"]);

/**
 * Actions charged once per token: an LP fee claim takes the fee from each claimed token in that token
 * (`AvanaBorrowRouter.collectFees`' `fees[2]`, each capped at 25 bps of that token collected). Quote each token with the
 * amount basis (`quotePerToken`).
 */
export const PER_TOKEN_ACTIONS: ReadonlySet<FeeAction> = new Set<FeeAction>(["claimFees"]);

export interface FeeRules {
  readonly enabled: boolean;
  readonly defaultBps: number;
  readonly actionBps: Readonly<Partial<Record<string, number>>>;
  readonly exemptActions: readonly string[];
  /** Largest fee in USD per action; null for no cap. */
  readonly maxFeeUsd: number | null;
  /**
   * Bps taken off every rate for one wallet's membership (`tenureDiscountBps`), never below 0 bps. Absent for a wallet
   * with no membership. Not stored in `feeConfig`: Convex computes it per wallet and the app adds it to the rules.
   */
  readonly memberDiscountBps?: number;
}

export interface GasInputs {
  /** Gas of the whole batch from the wallet's simulation. */
  readonly gasUnits: bigint;
  readonly baseFeeWei: bigint;
  readonly priorityFeeWei: bigint;
  /** L1 data fee of the batch on an L2 (the OP Stack gas price oracle's `getL1Fee`), 0 on Ethereum. */
  readonly l1FeeWei: bigint;
  /** Native token price, USD with 8 decimals. */
  readonly nativeUsd8: bigint;
}

/** Basis of every action that does not move an LP position: the action amount, fee paid in the same token. */
export interface AmountBasis {
  readonly kind: "amount";
  /** Action amount in the token's base units. */
  readonly amount: bigint;
  readonly decimals: number;
  /** The token's Lend Spoke price, USD with 8 decimals. */
  readonly priceUsd8: bigint;
}

/** Basis of pledge and withdraw collateral: a USD value, fee paid in the debt stablecoin. */
export interface LpValueBasis {
  readonly kind: "lpValue";
  /** The position's LPOracle value, USD with 8 decimals. */
  readonly valueUsd8: bigint;
  /** Decimals of the stablecoin the fee is paid in. */
  readonly decimals: number;
  /** The stablecoin's price, USD with 8 decimals. */
  readonly priceUsd8: bigint;
}

export interface FeeQuoteInput {
  readonly action: FeeAction;
  readonly basis: AmountBasis | LpValueBasis;
  readonly gas: GasInputs;
}

export interface FeeQuote {
  readonly feeBps: number;
  /** Fee in the fee token's base units (the action token, or the debt stablecoin for an LP action); the app transfers exactly this. */
  readonly feeAmount: bigint;
  readonly capped: boolean;
  readonly amountUsd: number;
  readonly feeUsd: number;
  readonly gasWei: bigint;
  readonly gasUsd: number;
  /** Fee + gas. */
  readonly costUsd: number;
  /** What leaves the wallet (pay: amount + fee + gas) or what the wallet nets (receive: amount − fee − gas). */
  readonly totalUsd: number;
  readonly direction: "pay" | "receive";
}

const usd = (units: bigint, decimals: number, price8: bigint): number => Number((units * price8) / 10n ** BigInt(decimals)) / 1e8;

function checkBps(bps: number, what: string): void {
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_FEE_BPS) throw new Error(`fee rate ${bps} bps for ${what} is outside 0..${MAX_FEE_BPS}`);
}

/** Throws when any rate in the rules is not an integer in 0..MAX_FEE_BPS. */
export function checkFeeRules(rules: Pick<FeeRules, "defaultBps" | "actionBps">): void {
  checkBps(rules.defaultBps, "the default");
  for (const [action, bps] of Object.entries(rules.actionBps)) if (bps !== undefined) checkBps(bps, action);
}

/** Membership tiers by days since the wallet's first interaction: the bps taken off the fee rate. Longest first. */
export const TENURE_DISCOUNT_TIERS: readonly { readonly minDays: number; readonly bps: number }[] = [
  { minDays: 180, bps: 3 },
  { minDays: 90, bps: 2 },
  { minDays: 30, bps: 1 },
];

const DAY_MS = 86_400_000;

/** The bps off the fee for a member since `sinceMs`: 0 under 30 days, 1 from 30, 2 from 90, 3 from 180 (10 → 9 → 8 → 7 at the default rate). */
export function tenureDiscountBps(sinceMs: number, nowMs: number): number {
  const days = (nowMs - sinceMs) / DAY_MS;
  return TENURE_DISCOUNT_TIERS.find((t) => days >= t.minDays)?.bps ?? 0;
}

/** Rates count in tenths of a bps: a redemption of 100 points takes 0.2 bps off. */
const RATE_UNITS_PER_BPS = 10;

/** `bps` to the tenth a rate counts in, so sums of discounts carry no float drift (0.2 + 0.4 is 0.6). */
export const roundBps = (bps: number): number => Math.round(bps * RATE_UNITS_PER_BPS) / RATE_UNITS_PER_BPS;

/** `⌊amount × bps / 10⁴⌋` for a rate that may carry a tenth of a bps; the same units as before for a whole rate. */
export function feeOfAmount(amount: bigint, bps: number): bigint {
  return (amount * BigInt(Math.round(bps * RATE_UNITS_PER_BPS))) / BigInt(10_000 * RATE_UNITS_PER_BPS);
}

/** The rate after the member discount; at least 0. A discount outside 0..MAX_FEE_BPS throws. */
function discounted(rate: number, rules: FeeRules): number {
  const d = rules.memberDiscountBps ?? 0;
  if (!Number.isFinite(d) || d < 0 || d > MAX_FEE_BPS) throw new Error(`member discount ${d} bps is outside 0..${MAX_FEE_BPS}`);
  return Math.max(0, roundBps(rate - d));
}

/** The rate that applies to an action: 0 when fees are off or the action is exempt, else the rate less the member discount. Rules above the ceiling throw. */
export function feeBpsFor(rules: FeeRules, action: FeeAction): number {
  checkFeeRules(rules);
  if (!rules.enabled || rules.exemptActions.includes(action)) return 0;
  return discounted(rules.actionBps[action] ?? rules.defaultBps, rules);
}

/**
 * LP-value fee in the stablecoin's base units: `⌊valueUsd8 × bps × 10^decimals / (10⁴ × priceUsd8)⌋`, one division,
 * so it rounds down once and never exceeds `bps` of the position's value.
 */
export function lpValueFee(valueUsd8: bigint, bps: number, decimals: number, priceUsd8: bigint): bigint {
  if (priceUsd8 <= 0n) throw new Error("stablecoin price must be positive");
  const rate = BigInt(Math.round(bps * RATE_UNITS_PER_BPS));
  return (valueUsd8 * rate * 10n ** BigInt(decimals)) / (BigInt(10_000 * RATE_UNITS_PER_BPS) * priceUsd8);
}

/**
 * Fee `⌊amount × bps / 10⁴⌋` (or the LP-value fee for pledge and withdraw collateral), rounded down so the user never
 * pays above the stated rate, then cut to the USD cap (also rounded down). Gas `gasUnits × (baseFee + priorityFee) +
 * l1Fee`, valued at the native price.
 */
export function quoteFee(rules: FeeRules, q: FeeQuoteInput): FeeQuote {
  if (q.gas.gasUnits < 0n) throw new Error("gas must be non-negative");
  const lp = LP_VALUE_ACTIONS.has(q.action);
  if (lp !== (q.basis.kind === "lpValue")) throw new Error(`${q.action} takes the ${lp ? "lpValue" : "amount"} basis`);
  const feeBps = feeBpsFor(rules, q.action);
  const b = q.basis;
  let feeAmount: bigint;
  let amountUsd: number;
  if (b.kind === "lpValue") {
    if (b.valueUsd8 < 0n) throw new Error("position value must be non-negative");
    feeAmount = lpValueFee(b.valueUsd8, feeBps, b.decimals, b.priceUsd8);
    amountUsd = Number(b.valueUsd8) / 1e8;
  } else {
    if (b.amount < 0n) throw new Error("amount must be non-negative");
    feeAmount = feeOfAmount(b.amount, feeBps);
    amountUsd = usd(b.amount, b.decimals, b.priceUsd8);
  }
  let capped = false;
  if (rules.maxFeeUsd !== null && b.priceUsd8 > 0n) {
    const capAmount = (BigInt(Math.round(rules.maxFeeUsd * 1e8)) * 10n ** BigInt(b.decimals)) / b.priceUsd8;
    if (feeAmount > capAmount) {
      feeAmount = capAmount;
      capped = true;
    }
  }
  const gasWei = q.gas.gasUnits * (q.gas.baseFeeWei + q.gas.priorityFeeWei) + q.gas.l1FeeWei;
  const gasUsd = Number((gasWei * q.gas.nativeUsd8) / 10n ** 18n) / 1e8;
  const feeUsd = usd(feeAmount, b.decimals, b.priceUsd8);
  const costUsd = feeUsd + gasUsd;
  const direction = DIRECTION[q.action];
  return {
    feeBps,
    feeAmount,
    capped,
    amountUsd,
    feeUsd,
    gasWei,
    gasUsd,
    costUsd,
    totalUsd: direction === "pay" ? amountUsd + costUsd : amountUsd - costUsd,
    direction,
  };
}

/** Rules in force until a `feeConfig` row is written: 10 bps on every app action, no exemptions, no USD cap. */
export const DEFAULT_FEE_RULES: FeeRules = { enabled: true, defaultBps: 10, actionBps: {}, exemptActions: [], maxFeeUsd: null };

/**
 * The fee of an action charged once per token (an LP fee claim): one amount-basis quote per claimed token, each in that
 * token, e.g. 10 bps of 120 USDC and of 0.05 WETH claimed is 0.12 USDC and 0.00005 WETH. Gas is counted once, on the
 * first token's quote; the router call carries both amounts.
 */
export function quotePerToken(rules: FeeRules, action: FeeAction, bases: readonly AmountBasis[], gas: GasInputs): FeeQuote[] {
  if (!PER_TOKEN_ACTIONS.has(action)) throw new Error(`${action} is not charged per token`);
  const noGas: GasInputs = { ...gas, gasUnits: 0n, l1FeeWei: 0n };
  return bases.map((basis, i) => quoteFee(rules, { action, basis, gas: i === 0 ? gas : noGas }));
}

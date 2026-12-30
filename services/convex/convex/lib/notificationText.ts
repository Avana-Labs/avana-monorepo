// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

export const NOTIFICATION_TITLES = [
  "Deposit confirmed",
  "Withdrawal confirmed",
  "Borrow confirmed",
  "Repayment confirmed",
  "Position pledged",
  "Collateral added",
  "Position withdrawn",
  "Transaction confirmed",
  "Transaction failed",
  "Position liquidated",
  "Health factor is low",
  "Liquidation risk",
  "Rewards ready to redeem",
] as const;

export const NOTIFICATION_BODIES = [
  "Your deposit to Earn is confirmed on chain.",
  "Your withdrawal from Earn is confirmed on chain.",
  "Your borrow is confirmed on chain.",
  "Your repayment is confirmed on chain.",
  "Your repayment with collateral is confirmed on chain.",
  "Your liquidity position is pledged as collateral.",
  "Your collateral deposit is confirmed on chain.",
  "Your pledged position was withdrawn to your wallet.",
  "One of your borrow positions was liquidated. Open your positions to see what remains.",
] as const;

export const NOTIFICATION_OUTCOMES = {
  confirmed: "{action}: confirmed on chain.",
  failed: "{action}: reverted on chain. No funds moved except the gas fee.",
  dropped: "{action}: not included on chain and dropped. You can submit it again.",
} as const;

const FIGURE_SENTENCES: readonly { pattern: RegExp; key: (m: RegExpExecArray) => string; slots: (m: RegExpExecArray) => Record<string, string> }[] = [
  {
    // alerts.ts, a health factor under the wallet's alert level.
    pattern: /^A borrow position's health factor fell to (\S+), below your alert level of (\S+)\. Repay or add collateral to lower the risk of liquidation\.$/,
    key: () => "A borrow position's health factor fell to {hf}, below your alert level of {level}. Repay or add collateral to lower the risk of liquidation.",
    slots: (m) => ({ hf: m[1]!, level: m[2]! }),
  },
  {
    // alerts.ts, a health factor near liquidation.
    pattern: /^A borrow position's health factor is (\S+)\. At 1\.00 it can be liquidated\. Repay or add collateral now\.$/,
    key: () => "A borrow position's health factor is {hf}. At 1.00 it can be liquidated. Repay or add collateral now.",
    slots: (m) => ({ hf: m[1]! }),
  },
  {
    pattern: /^You have (.+) AVA\. Each (.+) AVA takes (\d+) bps off your fees for (\d+) days\.$/,
    key: () => "You have {balance} AVA. Each {step} AVA takes {bps} bps off your fees for {days} days.",
    slots: (m) => ({ balance: m[1]!, step: m[2]!, bps: m[3]!, days: m[4]! }),
  },
  {
    pattern: /^(.+?) (supply|borrow) rate (rose|fell)$/,
    key: (m) => `{subject} ${m[2] === "supply" ? "deposit" : "borrow"} rate ${m[3]}`,
    slots: (m) => ({ subject: m[1]! }),
  },
  {
    pattern: /^(.+?) (supply|borrow) rate (rose|fell) from (\d+(?:\.\d+)?)% to (\d+(?:\.\d+)?)%\.$/,
    key: (m) => `{subject} ${m[2] === "supply" ? "deposit" : "borrow"} rate is ${m[3] === "rose" ? "up" : "down"} to {rate} (was {prev}).`,
    slots: (m) => ({ subject: m[1]!, prev: `${m[4]}%`, rate: `${m[5]}%` }),
  },
];

export const NOTIFICATION_FIGURE_KEYS = [
  "A borrow position's health factor fell to {hf}, below your alert level of {level}. Repay or add collateral to lower the risk of liquidation.",
  "A borrow position's health factor is {hf}. At 1.00 it can be liquidated. Repay or add collateral now.",
  "You have {balance} AVA. Each {step} AVA takes {bps} bps off your fees for {days} days.",
  "{subject} deposit rate rose",
  "{subject} deposit rate fell",
  "{subject} borrow rate rose",
  "{subject} borrow rate fell",
  "{subject} deposit rate is up to {rate} (was {prev}).",
  "{subject} deposit rate is down to {rate} (was {prev}).",
  "{subject} borrow rate is up to {rate} (was {prev}).",
  "{subject} borrow rate is down to {rate} (was {prev}).",
] as const;

export const INTENT_ACTIONS: Readonly<Record<string, string>> = {
  supply: "Deposit",
  withdraw: "Withdraw",
  pledge: "Pledge",
  addCollateral: "Add collateral",
  withdrawCollateral: "Remove",
  borrow: "Borrow",
  repay: "Repay",
  repayWithCollateral: "Repay with collateral",
  deleverage: "Deleverage",
  closeAccount: "Close",
  claimFees: "Collect fees",
  approve: "Approve",
  swap: "Swap",
  loop: "Leverage",
  close: "Close",
  stake: "Stake",
  unstake: "Unstake",
  claimRewards: "Claim",
};

export const UNKNOWN_ACTION = "Transaction";

export const NOTIFICATION_ACTIONS: readonly string[] = [...new Set([...Object.values(INTENT_ACTIONS), UNKNOWN_ACTION])];

const LEGACY_TEXT: Readonly<Record<string, string>> = {
  "Supply confirmed": "Deposit confirmed",
  "Your supply to Lend is confirmed on chain.": "Your deposit to Earn is confirmed on chain.",
  "Your withdrawal from Lend is confirmed on chain.": "Your withdrawal from Earn is confirmed on chain.",
};

const LEGACY_ACTIONS: Readonly<Record<string, string>> = {
  Supply: "Deposit",
  Withdrawal: "Withdraw",
  Pledge: "Pledge",
  "Collateral deposit": "Add collateral",
  "Collateral withdrawal": "Remove",
  Borrow: "Borrow",
  Repayment: "Repay",
  "Repayment with collateral": "Repay with collateral",
  Deleverage: "Deleverage",
  "Account close": "Close",
  "Fee claim": "Collect fees",
  Approval: "Approve",
  Swap: "Swap",
  Loop: "Leverage",
  "Loop close": "Close",
  Stake: "Stake",
  Unstake: "Unstake",
  "Rewards claim": "Claim",
  Transaction: "Transaction",
};

const LEGACY_OUTCOMES: readonly [RegExp, string][] = [
  [/^(.+) is confirmed on chain\.$/, NOTIFICATION_OUTCOMES.confirmed],
  [/^(.+) reverted on chain\. No funds moved except the gas fee\.$/, NOTIFICATION_OUTCOMES.failed],
  [/^(.+) was not included on chain and was dropped\. You can submit it again\.$/, NOTIFICATION_OUTCOMES.dropped],
];

const FIXED: ReadonlySet<string> = new Set<string>([...NOTIFICATION_TITLES, ...NOTIFICATION_BODIES]);
const ACTIONS: ReadonlySet<string> = new Set(NOTIFICATION_ACTIONS);
const OUTCOMES = Object.values(NOTIFICATION_OUTCOMES).map(
  (key) => [new RegExp(`^(.+)${key.slice("{action}".length).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), key] as const,
);

export function outcomeBody(outcome: keyof typeof NOTIFICATION_OUTCOMES, action: string): string {
  return NOTIFICATION_OUTCOMES[outcome].replace("{action}", action);
}

export type NotificationPhrase = { key: string; action?: string; slots?: Record<string, string> };

export function notificationPhrase(text: string): NotificationPhrase | null {
  const current = LEGACY_TEXT[text] ?? text;
  if (FIXED.has(current)) return { key: current };
  for (const sentence of FIGURE_SENTENCES) {
    const m = sentence.pattern.exec(text);
    if (m) return { key: sentence.key(m), slots: sentence.slots(m) };
  }
  for (const [pattern, key] of OUTCOMES) {
    const action = pattern.exec(text)?.[1];
    // An action saved under an older name (Loop) reads as today's (Leverage).
    if (action && ACTIONS.has(action)) return { key, action };
    if (action && LEGACY_ACTIONS[action] && ACTIONS.has(LEGACY_ACTIONS[action])) return { key, action: LEGACY_ACTIONS[action] };
  }
  for (const [pattern, key] of LEGACY_OUTCOMES) {
    const action = LEGACY_ACTIONS[pattern.exec(text)?.[1] ?? ""];
    if (action) return { key, action };
  }
  return null;
}

export function renderNotificationText(text: string, translate: (key: string) => string): string {
  const phrase = notificationPhrase(text);
  if (!phrase) return text;
  const slots: Record<string, string> = { ...phrase.slots, ...(phrase.action ? { action: translate(phrase.action) } : {}) };
  return translate(phrase.key).replace(/\{(\w+)\}/g, (whole, name: string) => slots[name] ?? whole);
}

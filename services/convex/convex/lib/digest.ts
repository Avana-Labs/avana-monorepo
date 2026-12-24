// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The notifications drawer's digest, computed on read from data the backend already keeps (no RPC, no cron): a short
// brief, the items that need the wallet (one action each, most urgent first), the things worth watching (positions near
// their alert level and opportunities) and at most one critical moment, which the app also shows as a banner on every
// page. Text is not written here: the app composes it from these fields in the visitor's language.

/** What a digest item is about; the app picks its copy and button from it. */
export type DigestKind =
  | "liquidation-risk"
  | "health-low"
  | "cooldown-ready"
  | "rewards-ready"
  | "tx-pending"
  | "tx-failed"
  | "position"
  | "earn-idle"
  | "loop-fit"
  | "rate-move"
  | "checkin";

export interface DigestItem {
  /** Stable while the situation lasts, so a dismissal or a toast keys on it. */
  readonly id: string;
  readonly kind: DigestKind;
  /** Higher first. */
  readonly urgency: number;
  /** A pair, token or loop name, shown as is (not translated). */
  readonly subject: string;
  readonly href: string;
  readonly at: number;
  readonly healthFactor?: number | null;
  /** The position's alert level (its own, else the wallet's) and the key it is saved under. */
  readonly alertBelow?: number;
  readonly positionKey?: string;
  readonly amountUsd?: number;
  readonly ratePct?: number;
  readonly prevRatePct?: number;
  readonly side?: "supply" | "borrow";
  readonly endsAt?: number;
  /** A transaction's kind, such as "borrow". */
  readonly action?: string;
  /** A check-in's reading when it fired ("Now $3,412.50."). */
  readonly detail?: string;
  /** Sandbox only: a critical moment shown on demand, on a real simulated position. */
  readonly preview?: boolean;
}

export interface DigestBrief {
  /** The window the brief covers, ms. */
  readonly periodMs: number;
  readonly netValueUsd: number | null;
  readonly changeUsd: number | null;
  /** A day of interest at today's rates on the wallet's supplies (Sandbox: Lend and loops; a chain: Lend). */
  readonly earnedUsd: number | null;
  readonly best: { readonly subject: string; readonly apyPct: number; readonly href: string } | null;
  readonly rateMoves: readonly DigestItem[];
}

export interface Digest {
  /** The name the wallet saved in its profile; the app never greets an address. */
  readonly name: string | null;
  readonly brief: DigestBrief;
  readonly needs: readonly DigestItem[];
  readonly watch: readonly DigestItem[];
  readonly critical: DigestItem | null;
}

export const DIGEST_PERIOD_MS = 24 * 60 * 60 * 1000;
/** Below this health factor the moment is critical: a banner on every page. */
export const CRITICAL_HF = 1.1;
/** Below this a liquidation is near (alerts.ts `LIQUIDATION_RISK_HF`). */
export const RISK_HF = 1.05;
/** A transaction still pending after this long needs a look. */
export const STUCK_TX_MS = 2 * 60 * 1000;
/** Items per section. */
export const MAX_SECTION_ITEMS = 8;

const byUrgency = (a: DigestItem, b: DigestItem) => b.urgency - a.urgency || b.at - a.at;

/** Urgency of a position at `hf` against its alert level: lower health is more urgent. */
export function healthUrgency(hf: number): number {
  if (hf < RISK_HF) return 100;
  if (hf < CRITICAL_HF) return 90;
  return Math.max(40, Math.round(80 - (hf - 1) * 40));
}

/**
 * The needs and watch items of a set of positions: one below its alert level needs the wallet (risk below 1.05),
 * every other one is watched with its health bar.
 */
export function positionItems(
  positions: ReadonlyArray<{ key: string; subject: string; href: string; healthFactor: number | null; alertBelow: number; at: number }>,
): { needs: DigestItem[]; watch: DigestItem[] } {
  const needs: DigestItem[] = [];
  const watch: DigestItem[] = [];
  for (const p of positions) {
    const base = { subject: p.subject, href: p.href, at: p.at, healthFactor: p.healthFactor, alertBelow: p.alertBelow, positionKey: p.key };
    const hf = p.healthFactor;
    if (hf !== null && hf < p.alertBelow) {
      const kind = hf < RISK_HF ? "liquidation-risk" : "health-low";
      needs.push({ ...base, id: `${kind}:${p.key}`, kind, urgency: healthUrgency(hf) });
    } else {
      watch.push({ ...base, id: `position:${p.key}`, kind: "position", urgency: hf === null ? 10 : Math.max(10, 60 - Math.round((hf - p.alertBelow) * 30)) });
    }
  }
  return { needs, watch };
}

/**
 * The brief's day of interest and best performer from the wallet's Lend supplies (value and supply APY each): a day
 * of interest at today's rates, as the Sandbox brief counts it. No supply: neither is known.
 */
export function supplyBrief(
  supplies: ReadonlyArray<{ subject: string; href: string; valueUsd: number; apyPct: number }>,
): Pick<DigestBrief, "earnedUsd" | "best"> {
  const held = supplies.filter((s) => s.valueUsd > 0 && Number.isFinite(s.apyPct));
  if (held.length === 0) return { earnedUsd: null, best: null };
  const earnedUsd = held.reduce((sum, s) => sum + (s.valueUsd * s.apyPct) / 100, 0) / 365;
  const top = [...held].sort((a, b) => b.apyPct - a.apyPct)[0]!;
  return { earnedUsd, best: { subject: top.subject, apyPct: top.apyPct, href: top.href } };
}

/** The lowest-health need below the critical level, if any. */
export function criticalOf(needs: readonly DigestItem[]): DigestItem | null {
  let worst: DigestItem | null = null;
  for (const n of needs) {
    if ((n.kind !== "liquidation-risk" && n.kind !== "health-low") || typeof n.healthFactor !== "number" || n.healthFactor >= CRITICAL_HF) continue;
    if (!worst || n.healthFactor < (worst.healthFactor as number)) worst = n;
  }
  return worst;
}

/** Sorts and caps the sections and picks the critical moment. */
export function finishDigest(d: { name: string | null; brief: DigestBrief; needs: DigestItem[]; watch: DigestItem[]; critical?: DigestItem | null }): Digest {
  const needs = [...d.needs].sort(byUrgency).slice(0, MAX_SECTION_ITEMS);
  return {
    name: d.name?.trim() ? d.name.trim().slice(0, 40) : null,
    brief: d.brief,
    needs,
    watch: [...d.watch].sort(byUrgency).slice(0, MAX_SECTION_ITEMS),
    critical: d.critical === undefined ? criticalOf(needs) : d.critical,
  };
}

const RATE_BODY = /^(.+?) (supply|borrow) rate (?:rose|fell) from (\d+(?:\.\d+)?)% to (\d+(?:\.\d+)?)%\.$/;

/** A rate-change notification (alerts.ts `scanRates`) as a rate move; null for any other body. */
export function rateMoveOf(n: { _id: string; body: string; href?: string; createdAt: number }): DigestItem | null {
  const m = RATE_BODY.exec(n.body);
  if (!m) return null;
  const [, subject, side, from, to] = m as unknown as [string, string, "supply" | "borrow", string, string];
  const prevRatePct = Number(from);
  const ratePct = Number(to);
  // A move that cost the wallet (a supply rate down, a borrow rate up) ranks above one that helped.
  const cost = side === "supply" ? ratePct < prevRatePct : ratePct > prevRatePct;
  return {
    id: `rate-move:${subject}:${side}`,
    kind: "rate-move",
    urgency: cost ? 30 : 20,
    subject,
    href: n.href ?? (side === "supply" ? "/earn" : "/borrow"),
    at: n.createdAt,
    ratePct,
    prevRatePct,
    side,
  };
}

/**
 * Ask AI check-ins that fired in the window (a backend "ask-checkin" notification, or a Sandbox crossing), newest per
 * check-in: the check-in is the subject ("ETH price above $1"), its reading the detail. Read ones are left out.
 */
export function checkinItems(fires: ReadonlyArray<{ id: string; title: string; body: string; at: number; read?: boolean; href?: string }>, since: number): DigestItem[] {
  const newest = new Map<string, DigestItem>();
  for (const fire of [...fires].sort((a, b) => b.at - a.at)) {
    if (fire.read || fire.at <= since || newest.has(fire.title)) continue;
    newest.set(fire.title, { id: `checkin:${fire.id}`, kind: "checkin", urgency: 40, subject: fire.title, detail: fire.body, href: fire.href?.startsWith("/ask") ? fire.href : "/ask", at: fire.at });
  }
  return [...newest.values()];
}

// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The notifications drawer's digest, computed on read from data the backend already keeps (no RPC, no cron): a short brief, the items that need the wallet (one action each, most urgent first), the things worth watching (positions near their alert level and opportunities) and at most one critical moment, which the app also shows as a banner on every page.

export type DigestKind =
  | "liquidated"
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
  readonly id: string;
  readonly kind: DigestKind;
  readonly urgency: number;
  readonly subject: string;
  readonly href: string;
  readonly at: number;
  readonly healthFactor?: number | null;
  readonly alertBelow?: number;
  readonly positionKey?: string;
  readonly amountUsd?: number;
  readonly ratePct?: number;
  readonly prevRatePct?: number;
  readonly side?: "supply" | "borrow";
  readonly endsAt?: number;
  readonly action?: string;
  readonly detail?: string;
  readonly preview?: boolean;
}

export interface DigestBrief {
  readonly periodMs: number;
  readonly netValueUsd: number | null;
  readonly changeUsd: number | null;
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
export const MAX_SECTION_ITEMS = 8;

const byUrgency = (a: DigestItem, b: DigestItem) => b.urgency - a.urgency || b.at - a.at;

export function healthUrgency(hf: number): number {
  if (hf < RISK_HF) return 100;
  if (hf < CRITICAL_HF) return 90;
  return Math.max(40, Math.round(80 - (hf - 1) * 40));
}

/**
 * The borrow accounts the digest names: those with debt in `positions`, and every account the keeper watches now. `positions` rows come from closed day buckets, so an account opened or borrowed against today has no row, or a row without debt, until its day closes, while the keeper's watch is live. `unlisted` are watched accounts with no row yet.
 */
export function digestAccounts<P extends { readonly key: string; readonly debtUsd: number }>(
  positions: readonly P[],
  watched: ReadonlySet<string>,
): { listed: P[]; unlisted: string[] } {
  const known = new Set(positions.map((p) => p.key));
  return {
    listed: positions.filter((p) => p.debtUsd > 0 || watched.has(p.key)),
    unlisted: [...watched].filter((key) => !known.has(key)),
  };
}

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

export function supplyBrief(
  supplies: ReadonlyArray<{ subject: string; href: string; valueUsd: number; apyPct: number }>,
): Pick<DigestBrief, "earnedUsd" | "best"> {
  const held = supplies.filter((s) => s.valueUsd > 0 && Number.isFinite(s.apyPct));
  if (held.length === 0) return { earnedUsd: null, best: null };
  const earnedUsd = held.reduce((sum, s) => sum + (s.valueUsd * s.apyPct) / 100, 0) / 365;
  const top = [...held].sort((a, b) => b.apyPct - a.apyPct)[0]!;
  return { earnedUsd, best: { subject: top.subject, apyPct: top.apyPct, href: top.href } };
}

export function criticalOf(needs: readonly DigestItem[]): DigestItem | null {
  let worst: DigestItem | null = null;
  for (const n of needs) {
    if ((n.kind !== "liquidation-risk" && n.kind !== "health-low") || typeof n.healthFactor !== "number" || n.healthFactor >= CRITICAL_HF) continue;
    if (!worst || n.healthFactor < (worst.healthFactor as number)) worst = n;
  }
  return worst;
}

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

export function rateMoveOf(n: { _id: string; body: string; href?: string; createdAt: number }): DigestItem | null {
  const m = RATE_BODY.exec(n.body);
  if (!m) return null;
  const [, subject, side, from, to] = m as unknown as [string, string, "supply" | "borrow", string, string];
  const prevRatePct = Number(from);
  const ratePct = Number(to);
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

/** A liquidation that already happened: it stays listed after the debt it cleared is gone from the positions. */
export function liquidationItems(notices: ReadonlyArray<{ id: string; at: number; href?: string }>): DigestItem[] {
  return notices.map((n) => ({ id: `liquidated:${n.id}`, kind: "liquidated", urgency: 95, subject: "", href: n.href ?? "/portfolio", at: n.at }));
}

export function checkinItems(fires: ReadonlyArray<{ id: string; title: string; body: string; at: number; read?: boolean; href?: string }>, since: number): DigestItem[] {
  const newest = new Map<string, DigestItem>();
  for (const fire of [...fires].sort((a, b) => b.at - a.at)) {
    if (fire.read || fire.at <= since || newest.has(fire.title)) continue;
    newest.set(fire.title, { id: `checkin:${fire.id}`, kind: "checkin", urgency: 40, subject: fire.title, detail: fire.body, href: fire.href?.startsWith("/ask") ? fire.href : "/ask", at: fire.at });
  }
  return [...newest.values()];
}

// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A page is a target: an address the campaign names (Merkl's `identifier` or `explorerAddress`) and, for a Lend or Borrow asset page, the token the campaign must pay on, since one Spoke holds many reserves.

export interface MerklOpportunity {
  readonly chainId: number;
  readonly identifier?: string;
  readonly explorerAddress?: string;
  readonly status?: string;
  readonly apr?: number;
  readonly tokens?: readonly { readonly address?: string; readonly symbol?: string }[];
  readonly rewardsRecord?: { readonly breakdowns?: readonly { readonly token?: { readonly symbol?: string } }[] };
}

export interface IncentiveTarget {
  readonly scope: "lend" | "asset" | "pool";
  readonly slug: string;
  readonly addresses: readonly string[];
  /** For Lend and Borrow asset pages: the campaign must list this token (lower case). */
  readonly token?: string;
}

export interface IncentiveMatch {
  readonly scope: IncentiveTarget["scope"];
  readonly slug: string;
  readonly aprPct: number;
  readonly rewardTokens: readonly string[];
  readonly opportunities: number;
}

/** After this long without a successful fetch, a page's incentives are stale (the last known value, flagged). */
export const INCENTIVES_STALE_MS = 3 * 60 * 60 * 1000;

const lower = (a: string | undefined) => (a ?? "").toLowerCase();

export function matchIncentives(opps: readonly MerklOpportunity[], chainId: number, targets: readonly IncentiveTarget[]): IncentiveMatch[] {
  const out: IncentiveMatch[] = [];
  for (const t of targets) {
    let aprPct = 0;
    let n = 0;
    const tokens = new Set<string>();
    for (const o of opps) {
      if (o.chainId !== chainId || (o.status !== undefined && o.status !== "LIVE")) continue;
      if (!t.addresses.includes(lower(o.identifier)) && !t.addresses.includes(lower(o.explorerAddress))) continue;
      if (t.token && !(o.tokens ?? []).some((x) => lower(x.address) === t.token)) continue;
      const apr = typeof o.apr === "number" && Number.isFinite(o.apr) && o.apr > 0 ? o.apr : 0;
      aprPct += apr;
      n += 1;
      for (const b of o.rewardsRecord?.breakdowns ?? []) if (b.token?.symbol) tokens.add(b.token.symbol);
    }
    out.push({ scope: t.scope, slug: t.slug, aprPct, rewardTokens: [...tokens].sort(), opportunities: n });
  }
  return out;
}

/** `asOf` is the last successful fetch (epoch ms); `stale` when it is older than INCENTIVES_STALE_MS. */
export type IncentiveStatus =
  | ({ readonly status: "rewards"; readonly aprPct: number; readonly rewardTokens: readonly string[] } | { readonly status: "none" }) & { readonly asOf: number; readonly stale: boolean }
  | { readonly status: "unknown" };

export function incentiveStatus(match: { aprPct: number; rewardTokens: readonly string[]; opportunities: number } | null, lastOkAt: number | null, now: number): IncentiveStatus {
  if (lastOkAt === null) return { status: "unknown" };
  const asOf = { asOf: lastOkAt, stale: now - lastOkAt > INCENTIVES_STALE_MS };
  if (!match || match.opportunities === 0) return { status: "none", ...asOf };
  return { status: "rewards", aprPct: match.aprPct, rewardTokens: match.rewardTokens, ...asOf };
}

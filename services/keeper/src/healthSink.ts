// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Health reports to Convex (`POST /keeper/v1/health`), which turns them into the wallets' health notifications. The
// LiquidationBots already read every account's health factor each pass (`getUserAccountData` on the market's Spoke);
// `recordingChain` notes each answer, and after the pass the runner posts the accounts below a health factor of 2:
// `{ chainId, block, accounts: [{ spoke, proxy, healthFactorWad }] }`. The request is signed with the shared secret:
// `x-avana-timestamp` is Unix seconds and `x-avana-signature` the hex HMAC-SHA256 of `<timestamp>.<body>`. More than
// HEALTH_REPORT_PAGE accounts go as several posts, in the order of `spoke:proxy`, each with the `range` it covers.
//
// A report is never retried and never blocks the pass: a failure is logged and the next pass sends a fresh one.

import { createHmac } from "node:crypto";
import type { Chain, ReadCall } from "@avana/liquidator/bot";

/** Accounts at or above this health factor (wad) are left out of a report. */
export const HEALTH_REPORT_BELOW_WAD = 2n * 10n ** 18n;
/** At most one report per this interval; the passes between are not reported. */
export const HEALTH_REPORT_MIN_INTERVAL_MS = 30_000;
/** A report that would repeat the last one is sent only this often, so Convex still re-arms accounts that left. */
export const HEALTH_REPORT_HEARTBEAT_MS = 10 * 60_000;

/** Accounts per post: Convex takes at most 2,000, and applies them within the post's timeout. */
export const HEALTH_REPORT_PAGE = 1_000;
const POST_TIMEOUT_MS = 15_000;

export interface HealthTarget {
  readonly url: string;
  readonly secret: string;
}

/** The health factors read during one pass, by Spoke and account. */
export class HealthBook {
  private readonly seen = new Map<string, { spoke: string; proxy: string; healthFactor: bigint }>();

  record(spoke: string, proxy: string, healthFactor: bigint): void {
    const s = spoke.toLowerCase();
    const p = proxy.toLowerCase();
    this.seen.set(`${s}:${p}`, { spoke: s, proxy: p, healthFactor });
  }

  /** The pass's readings; the book starts empty for the next pass. */
  take(): { spoke: string; proxy: string; healthFactor: bigint }[] {
    const out = [...this.seen.values()];
    this.seen.clear();
    return out;
  }
}

/** The bots' chain with every `getUserAccountData` answer noted in `book`; everything else passes through. */
export function recordingChain(chain: Chain, book: HealthBook): Chain {
  return {
    getBlockNumber: () => chain.getBlockNumber(),
    getAccountCreatedLogs: (adapter, fromBlock, toBlock) => chain.getAccountCreatedLogs(adapter, fromBlock, toBlock),
    simulate: (call) => chain.simulate(call),
    send: (call) => chain.send(call),
    ...(chain.submit ? { submit: (call) => chain.submit!(call) } : {}),
    ...(chain.receipt ? { receipt: (hash) => chain.receipt!(hash) } : {}),
    async read<T>(call: ReadCall): Promise<T> {
      const result = await chain.read<T>(call);
      if (call.functionName === "getUserAccountData" && typeof call.args?.[0] === "string") {
        const hf = (result as { healthFactor?: unknown } | null)?.healthFactor;
        if (typeof hf === "bigint") book.record(call.address, call.args[0], hf);
      }
      return result;
    },
  };
}

/**
 * The report's bodies: the readings below a health factor of 2, every number as a decimal string. A report that fits
 * one post has no `range` (it speaks for the whole chain); the posts of a longer one name the accounts each speaks for,
 * after `after` and through `through`, the first and last left open.
 */
export function healthReportBodies(chainId: number, block: bigint, readings: readonly { spoke: string; proxy: string; healthFactor: bigint }[]): string[] {
  const accounts = readings
    .filter((r) => r.healthFactor < HEALTH_REPORT_BELOW_WAD)
    .map((r) => ({ spoke: r.spoke.toLowerCase(), proxy: r.proxy.toLowerCase(), healthFactorWad: r.healthFactor.toString(10) }));
  const report = { chainId, block: block.toString(10) };
  if (accounts.length <= HEALTH_REPORT_PAGE) return [JSON.stringify({ ...report, accounts })];
  const key = (a: { spoke: string; proxy: string }) => `${a.spoke}:${a.proxy}`;
  accounts.sort((a, b) => (key(a) < key(b) ? -1 : 1));
  const bodies: string[] = [];
  let after: string | undefined;
  for (let at = 0; at < accounts.length; at += HEALTH_REPORT_PAGE) {
    const page = accounts.slice(at, at + HEALTH_REPORT_PAGE);
    const through = at + HEALTH_REPORT_PAGE < accounts.length ? key(page.at(-1)!) : undefined;
    bodies.push(JSON.stringify({ ...report, accounts: page, range: { after, through } }));
    after = through;
  }
  return bodies;
}

/** The hex HMAC-SHA256 of `<timestamp>.<body>`. */
export function signHealthReport(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

/** What a report says, to two decimals of health factor: equal fingerprints notify nothing new. */
export function healthReportFingerprint(readings: readonly { spoke: string; proxy: string; healthFactor: bigint }[]): string {
  return readings
    .filter((r) => r.healthFactor < HEALTH_REPORT_BELOW_WAD)
    .map((r) => `${r.spoke.toLowerCase()}:${r.proxy.toLowerCase()}:${r.healthFactor / 10n ** 16n}`)
    .sort()
    .join(",");
}

export interface HealthPosterDeps {
  readonly fetch?: typeof fetch;
  readonly log: (record: Record<string, unknown>) => void;
  readonly now?: () => number;
  readonly minIntervalMs?: number;
  readonly heartbeatMs?: number;
}

export interface HealthPoster {
  /** Posts one pass's readings; resolves once the attempt ends, never rejects. */
  post(chainId: number, block: bigint, readings: readonly { spoke: string; proxy: string; healthFactor: bigint }[]): Promise<void>;
}

export function healthPoster(target: HealthTarget, deps: HealthPosterDeps): HealthPoster {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const minInterval = deps.minIntervalMs ?? HEALTH_REPORT_MIN_INTERVAL_MS;
  const heartbeat = deps.heartbeatMs ?? HEALTH_REPORT_HEARTBEAT_MS;
  let last = -Infinity;
  let busy = false;
  /** The fingerprint Convex last accepted, per chain. */
  const sent = new Map<number, string>();
  return {
    async post(chainId, block, readings) {
      const at = now();
      if (busy || at - last < minInterval) return;
      // An unchanged report only re-sends on the heartbeat: each post is two Convex calls and a write per account.
      const fingerprint = healthReportFingerprint(readings);
      if (sent.get(chainId) === fingerprint && at - last < heartbeat) return;
      busy = true;
      last = at;
      try {
        let refused = false;
        for (const body of healthReportBodies(chainId, block, readings)) {
          // Signed as it leaves: a long report's last page would otherwise carry the first one's time.
          const timestamp = String(Math.floor(now() / 1000));
          const res = await doFetch(target.url, {
            method: "POST",
            headers: { "content-type": "application/json", "x-avana-timestamp": timestamp, "x-avana-signature": signHealthReport(target.secret, timestamp, body) },
            body,
            signal: AbortSignal.timeout(POST_TIMEOUT_MS),
          });
          if (res.status === 200) continue;
          // The other pages still go: each stands on its own.
          refused = true;
          deps.log({ type: "keeper.healthSink", event: "refused", status: res.status, body: (await res.text()).slice(0, 200) });
        }
        if (!refused) sent.set(chainId, fingerprint);
      } catch (err) {
        deps.log({ type: "keeper.healthSink", event: "failed", error: String(err) });
      } finally {
        busy = false;
      }
    },
  };
}

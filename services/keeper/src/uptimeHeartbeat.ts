// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The uptime heartbeat: after a pass, a GET to the Better Stack heartbeat URL (KEEPER_UPTIME_HEARTBEAT_URL_FILE), at
// most once a minute. Better Stack alerts when the beats stop, which a stalled or crashed runner cannot report itself.
// The URL is a credential (anyone holding it can keep the monitor green), so it is read from a file and never logged:
// a failure logs its status or error with the URL cut out. A beat is never retried and never blocks the pass.

/** At most one beat per this interval; the passes between send none. */
export const UPTIME_HEARTBEAT_MIN_INTERVAL_MS = 60_000;

export interface UptimeHeartbeatDeps {
  readonly fetch?: typeof fetch;
  readonly log: (record: Record<string, unknown>) => void;
  readonly now?: () => number;
  readonly minIntervalMs?: number;
}

export interface UptimeHeartbeat {
  /** Sends one beat unless one went out within the interval; resolves once the attempt ends, never rejects. */
  beat(): Promise<void>;
}

/** Checks a heartbeat URL read from its file; the error never repeats the file's contents. */
export function parseHeartbeatUrl(text: string, name: string): string {
  const url = text.trim();
  if (!url) throw new Error(`${name} is empty`);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${name} does not hold a URL`);
  }
  if (parsed.protocol !== "https:") throw new Error(`${name} must hold an https URL`);
  return url;
}

export function uptimeHeartbeat(url: string, deps: UptimeHeartbeatDeps): UptimeHeartbeat {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const minInterval = deps.minIntervalMs ?? UPTIME_HEARTBEAT_MIN_INTERVAL_MS;
  const redact = (m: string) => m.split(url).join("<heartbeat URL>");
  let last = -Infinity;
  let busy = false;
  return {
    async beat() {
      const at = now();
      if (busy || at - last < minInterval) return;
      busy = true;
      last = at;
      try {
        const res = await doFetch(url, { method: "GET", signal: AbortSignal.timeout(5_000) });
        if (!res.ok) deps.log({ type: "keeper.uptimeHeartbeat", event: "refused", status: res.status });
      } catch (err) {
        deps.log({ type: "keeper.uptimeHeartbeat", event: "failed", error: redact(String(err)) });
      } finally {
        busy = false;
      }
    },
  };
}

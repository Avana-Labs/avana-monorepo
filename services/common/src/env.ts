// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Environment reads shared by the services. Every service names its chain's node the same way on every deployment:
// RPC_URL (the primary HTTP endpoint), RPC_URL_FALLBACK (a second provider, never RPC_URL again) and RPC_URL_WS (an
// optional WebSocket endpoint for new heads). The chain itself comes from the release manifest (AVANA_MANIFEST).

export const RPC_URL = "RPC_URL";
export const RPC_URL_FALLBACK = "RPC_URL_FALLBACK";
export const RPC_URL_WS = "RPC_URL_WS";

export interface RpcEndpoints {
  readonly url: string;
  readonly fallback: string;
  readonly ws: string | undefined;
}

/** RPC_URL and RPC_URL_FALLBACK (both required, and different) and the optional RPC_URL_WS. */
export function rpcEndpoints(env: NodeJS.ProcessEnv): RpcEndpoints {
  const url = requireEnv(env, RPC_URL);
  const fallback = requireEnv(env, RPC_URL_FALLBACK);
  if (fallback === url) throw new Error(`${RPC_URL_FALLBACK} must be a second endpoint, not ${RPC_URL} again`);
  return { url, fallback, ws: optionalEnv(env, RPC_URL_WS) };
}

/** Reads a required variable; a missing or empty value stops the process at startup. */
export function requireEnv(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (value === undefined || value.trim() === "") throw new Error(`missing environment variable ${name}`);
  return value.trim();
}

export function optionalEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? undefined : value;
}

/** Comma-separated list, empty entries dropped. */
export function listEnv(env: NodeJS.ProcessEnv, name: string): string[] {
  return (optionalEnv(env, name) ?? "").split(",").map((s) => s.trim()).filter((s) => s !== "");
}

export function intEnv(env: NodeJS.ProcessEnv, name: string): number {
  const raw = requireEnv(env, name);
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be a non-negative integer`);
  return Number(raw);
}

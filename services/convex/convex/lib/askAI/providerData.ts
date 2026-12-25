// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/**
 * The chat's messages as they leave for the browser, without what only the model provider reads: its response and item
 * ids, service tier and encrypted reasoning. They stay stored; nothing in the app reads them.
 */
const PROVIDER_KEYS = ["providerMetadata", "providerOptions", "callProviderMetadata", "resultProviderMetadata"] as const

type Page = { page: object[]; streams?: { kind: "list"; messages: object[] } | { kind: "deltas"; deltas: { parts: unknown[] }[] } }

function without<T>(value: T): T {
  if (!value || typeof value !== "object" || !PROVIDER_KEYS.some((key) => key in value)) return value
  const rest = { ...value } as Record<string, unknown>
  for (const key of PROVIDER_KEYS) delete rest[key]
  return rest as T
}

const withoutInParts = <T extends object>(holder: T): T =>
  "parts" in holder && Array.isArray(holder.parts) ? { ...holder, parts: holder.parts.map(without) } : holder

/** Only the messages, streams and their parts are cleaned: a tool's own output (a card's market data) goes out whole. */
export function withoutProviderData<T extends Page>(result: T): T {
  const { streams } = result
  return {
    ...result,
    page: result.page.map((message) => withoutInParts(without(message))),
    ...(streams?.kind === "list" ? { streams: { ...streams, messages: streams.messages.map(without) } } : {}),
    ...(streams?.kind === "deltas" ? { streams: { ...streams, deltas: streams.deltas.map(withoutInParts) } } : {}),
  }
}

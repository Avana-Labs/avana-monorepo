// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// One query that answers several public reads at once (edgeSnapshot.ts `reads`) loads each table once for all of them.
// Only a query that asked for it shares: a mutation reads its own writes.

const shared = new WeakMap<object, Map<string, Promise<unknown>>>();

export function shareReads(ctx: object): void {
  shared.set(ctx, new Map());
}

export function once<T>(ctx: object, name: string, read: () => Promise<T>): Promise<T> {
  const reads = shared.get(ctx);
  if (!reads) return read();
  let found = reads.get(name) as Promise<T> | undefined;
  if (!found) reads.set(name, (found = read()));
  return found;
}

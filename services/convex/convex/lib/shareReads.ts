// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

const shared = new WeakMap<object, Map<string, Promise<unknown>>>();

export function shareReads(ctx: object): void {
  shared.set(ctx, new Map());
}

export const sharesReads = (ctx: object): boolean => shared.has(ctx);

export function once<T>(ctx: object, name: string, read: () => Promise<T>): Promise<T> {
  const reads = shared.get(ctx);
  if (!reads) return read();
  let found = reads.get(name) as Promise<T> | undefined;
  if (!found) reads.set(name, (found = read()));
  return found;
}

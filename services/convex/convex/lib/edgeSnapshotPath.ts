// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

export function edgeSnapshotPath(name: string, args: Record<string, unknown>): string {
  const keys = Object.keys(args).sort();
  const suffix = keys.map((k) => `.${k}-${String(args[k])}`).join("");
  return `edge/${name.replace(":", "-")}${suffix}.json`;
}

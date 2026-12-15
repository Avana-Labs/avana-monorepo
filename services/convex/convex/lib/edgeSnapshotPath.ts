// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The Blob pathname of one public read's edge copy (edgeSnapshot.ts). The web app builds the same path
// (webapp/app/lib/convex/edge-queries.ts): keep the two in step.

export function edgeSnapshotPath(name: string, args: Record<string, unknown>): string {
  const keys = Object.keys(args).sort();
  const suffix = keys.map((k) => `.${k}-${String(args[k])}`).join("");
  return `edge/${name.replace(":", "-")}${suffix}.json`;
}

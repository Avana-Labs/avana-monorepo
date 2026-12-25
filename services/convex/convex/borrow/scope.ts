// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

import type { World } from "../model.ts";

export function borrowScope(w: World, slug: string): "pool" | "asset" | null {
  if (w.markets.some((m) => m.slug === slug)) return "pool";
  if (w.reserves.some((r) => r.slug === slug)) return "asset";
  return null;
}

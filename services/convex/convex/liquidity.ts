// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

import { query } from "./_generated/server";

export const listDeltaSnapshot = query({
  args: {},
  handler: async (): Promise<{ marketSlug: string; borrowedDeltaUsd: number; suppliedDeltaUsd: number; updatedAt: number }[]> => [],
});

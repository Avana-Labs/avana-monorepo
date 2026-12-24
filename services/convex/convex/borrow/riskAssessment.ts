// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The premium card of a pool page: the market's collateral risk premium.

import { v } from "convex/values";
import { query } from "../_generated/server";
import { loadWorldOf } from "../model.ts";
import { readRiskScored } from "../details.ts";

export const getRisk = query({ args: { slug: v.string() }, handler: async (ctx, { slug }) => readRiskScored(ctx, await loadWorldOf(ctx, { slugs: [slug] }), "pool", slug) });

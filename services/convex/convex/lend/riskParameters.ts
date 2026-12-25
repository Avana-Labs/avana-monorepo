// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

import { v } from "convex/values";
import { query } from "../_generated/server";
import { loadWorldOf } from "../model.ts";
import { readRiskParameters } from "../details.ts";

export const getRiskParameters = query({ args: { slug: v.string() }, handler: async (ctx, { slug }) => readRiskParameters(await loadWorldOf(ctx, { slugs: [slug] }), "lend", slug) });

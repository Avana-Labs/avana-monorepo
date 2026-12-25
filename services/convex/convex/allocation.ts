// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

import { v } from "convex/values";
import { query } from "./_generated/server";
import { readAllocationForAsset } from "./details.ts";
import { loadWorldOf } from "./model.ts";

export const getForAsset = query({ args: { slug: v.string() }, handler: async (ctx, { slug }) => readAllocationForAsset(await loadWorldOf(ctx, { slugs: [slug] }), slug) });

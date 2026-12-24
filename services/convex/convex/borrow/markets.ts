// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The identity a Borrow detail page falls back on.

import { v } from "convex/values";
import { query } from "../_generated/server";
import { loadWorldOf } from "../model.ts";
import { readSiloedMarket } from "../details.ts";
import { borrowScope } from "./scope.ts";

export const getMarket = query({
  args: { slug: v.string() },
  handler: async (ctx, { slug }) => {
    const w = await loadWorldOf(ctx, { slugs: [slug] });
    const scope = borrowScope(w, slug);
    return scope ? readSiloedMarket(w, scope, slug) : null;
  },
});

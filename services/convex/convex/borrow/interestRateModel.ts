// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The Hub rate curve shown on a Borrow asset page (the same Hub asset row as the Lend page).

import { v } from "convex/values";
import { query } from "../_generated/server";
import { loadWorldOf } from "../model.ts";
import { readInterestRateModel } from "../details.ts";

export const getInterestRateModel = query({ args: { slug: v.string() }, handler: async (ctx, { slug }) => readInterestRateModel(await loadWorldOf(ctx, { slugs: [slug] }), "asset", slug) });

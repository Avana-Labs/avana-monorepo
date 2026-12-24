// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// HTTP routes. `POST /keeper/v1/health`: the keeper's report of the accounts below a health factor of 2 after a pass,
// signed with KEEPER_HEALTH_SECRET (lib/keeperHealth.ts); alerts.ts turns it into health notifications. Without the
// secret the route answers 503 and reads nothing.

import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { MAX_HEALTH_ACCOUNTS, healthPages } from "./alerts";
import { MAX_BODY_BYTES, SIGNATURE_HEADER, TIMESTAMP_HEADER, parseHealthReport, verifyHealthRequest } from "./lib/keeperHealth.ts";

const http = httpRouter();

const answer = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

http.route({
  path: "/keeper/v1/health",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const secret = process.env.KEEPER_HEALTH_SECRET?.trim();
    if (!secret) return answer(503, { error: "health reports are not configured" });
    const length = Number(request.headers.get("content-length") ?? "0");
    if (length > MAX_BODY_BYTES) return answer(413, { error: "body too large" });
    const body = await request.text();
    if (body.length > MAX_BODY_BYTES) return answer(413, { error: "body too large" });
    const verified = await verifyHealthRequest(secret, { signature: request.headers.get(SIGNATURE_HEADER), timestamp: request.headers.get(TIMESTAMP_HEADER) }, body);
    if (!verified.ok) return answer(401, { error: verified.reason });
    const report = parseHealthReport(body);
    if (!report) return answer(400, { error: "malformed report" });
    if (report.accounts.length > MAX_HEALTH_ACCOUNTS) return answer(413, { error: "too many accounts" });
    // A page at a time: one mutation cannot read enough for 2,000 accounts. A page that fails fails the post, and the
    // keeper's next report covers it again.
    let notified = 0;
    for (const page of healthPages(report)) notified += (await ctx.runMutation(internal.alerts.applyHealth, page)).notified;
    return answer(200, { accounts: report.accounts.length, notified });
  }),
});

export default http;

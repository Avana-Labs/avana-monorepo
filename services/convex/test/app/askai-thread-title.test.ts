// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// S7-106: a chat's title is a few whole words that fit the Recents list, never a sentence cut with "…".
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { internal } from "../../convex/_generated/api";
import { THREAD_TITLE_MAX, titleFromModel, titleFromPrompt } from "../../convex/lib/askAI/threadTitle";
import schema from "../../convex/schema";

const modules = import.meta.glob("../../convex/**/*.*s");

describe("chat titles", () => {
  test.each([
    ["What is my health factor right now?", "Health factor"],
    ["Deposit 100 USDC", "Deposit 100 USDC"],
    ["Can you explain how liquidation works?", "How liquidation works"],
    ["Am I safe?", "Am I safe"],
    ["How can I lower the liquidation risk of my USDC/USDT position and by how much?", "Lower the liquidation risk"],
    ["Hi", "Hi"],
    ["Quelles positions ai-je ouvertes en ce moment sur Avana ?", "Quelles positions ai-je"],
    ["what is the cbBTC price?", "cbBTC price"],
    ["wstETH borrow rate", "wstETH borrow rate"],
  ])("%s", (prompt, title) => {
    expect(titleFromPrompt(prompt)).toBe(title);
  });

  test("T15: a model title keeps a token symbol's own casing as its first word", () => {
    expect(titleFromModel("cbBTC collateral")).toBe("cbBTC collateral");
    expect(titleFromModel("open positions")).toBe("Open positions");
  });

  test("a title always fits, in whole words, whatever the message", () => {
    for (const prompt of ["What positions do I have open right now", "x".repeat(200), "  \n?", "Borrow against my USDC/USDT Uniswap v4 LP and tell me what the fee is"]) {
      const title = titleFromPrompt(prompt);
      expect(title.length).toBeGreaterThan(0);
      expect(title.length).toBeLessThanOrEqual(THREAD_TITLE_MAX);
      expect(title).not.toContain("…");
    }
  });

  test("the model's title loses its quotes and label and still fits", () => {
    expect(titleFromModel('Title: "open positions."\nMore text')).toBe("Open positions");
    expect(titleFromModel("Everything about how the borrow limit is computed")!.length).toBeLessThanOrEqual(THREAD_TITLE_MAX);
    expect(titleFromModel(' "" ')).toBeNull();
  });

  test("the model's title replaces the first one, but never a name the owner typed", async () => {
    const t = convexTest(schema, modules);
    const id = await t.run((ctx) => ctx.db.insert("askAIThreads", { threadId: "a", ownerSubject: "s", title: "Positions", status: "active", createdAt: 1, updatedAt: 1 }));
    const title = () => t.run(async (ctx) => (await ctx.db.get(id))?.title);
    await t.mutation(internal.askAI.setThreadTitle, { threadId: "a", from: "Positions", title: "Open positions" });
    expect(await title()).toBe("Open positions");
    await t.mutation(internal.askAI.setThreadTitle, { threadId: "a", from: "Positions", title: "Something else" });
    expect(await title()).toBe("Open positions");
  });
});

// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The /onboarding steps of a wallet.

import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { api } from "../../convex/_generated/api"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")
const WALLET = "0x00000000000000000000000000000000000a11ce"

describe("onboarding", () => {
  test("walks a wallet from analysis to done and takes one seat", async () => {
    const t = convexTest(schema, modules)
    const me = t.withIdentity({ subject: WALLET })
    expect((await me.query(api.onboarding.getOnboardingGateState, { wallet: WALLET })).onboardingStep).toBe("wallet")

    expect(await me.mutation(api.onboarding.beginAnalysis, { wallet: WALLET })).toBe("analyzing")
    expect(await me.mutation(api.onboarding.startAnalysis, { wallet: WALLET })).toBe("eligible")
    expect(await me.mutation(api.onboarding.startTweet, { wallet: WALLET })).toBe("xPending")
    expect(await me.mutation(api.onboarding.confirmTweet, { wallet: WALLET, xHandle: "@avana", tweetUrl: "https://x.com/a/status/1" })).toBe("xConfirmed")
    expect(await me.mutation(api.onboarding.beginClaim, { wallet: WALLET })).toBe("claimPending")
    expect(await me.mutation(api.onboarding.claim, { wallet: WALLET })).toEqual({ status: "done", allocatedUsd: 1_000_000 })

    const gate = await me.query(api.onboarding.getOnboardingGateState, { wallet: WALLET })
    expect(gate).toMatchObject({ onboardingStep: "done", economy: null, profile: { xHandle: "avana", allocatedUsd: 1_000_000 } })
    expect(gate.profile?.eligibilityTier).toBeGreaterThanOrEqual(0.8)

    // A finished wallet stays finished and never takes a second seat.
    expect(await me.mutation(api.onboarding.beginAnalysis, { wallet: WALLET })).toBe("done")
    await me.mutation(api.onboarding.claim, { wallet: WALLET })
    const other = t.withIdentity({ subject: "0x00000000000000000000000000000000000000b0" })
    const seats = await other.query(api.onboarding.getOnboardingGateState, { wallet: "0x00000000000000000000000000000000000000b0" })
    expect(seats.economy).toEqual({ userCount: 1, perUserTargetUsd: 1_000_000 })
  })

  test("claims only on a network the app has", async () => {
    const t = convexTest(schema, modules)
    const me = t.withIdentity({ subject: WALLET })
    await expect(me.mutation(api.onboarding.claim, { wallet: WALLET, network: "x".repeat(100_000) as never })).rejects.toThrow(/[Vv]alidat/)
  })

  test("refuses another wallet or no sign-in", async () => {
    const t = convexTest(schema, modules)
    await expect(t.query(api.onboarding.getOnboardingGateState, { wallet: WALLET })).rejects.toThrow(/UNAUTHENTICATED/)
    const other = t.withIdentity({ subject: "0x00000000000000000000000000000000000000b0" })
    await expect(other.mutation(api.onboarding.beginAnalysis, { wallet: WALLET })).rejects.toThrow(/UNAUTHENTICATED/)
    await expect(other.mutation(api.onboarding.claim, { wallet: "0x00000000000000000000000000000000000000b0" })).rejects.toThrow(/NO_PROFILE/)
  })

  test("lets wallets in beyond the old 10,000-wallet cap and reopens a counter it closed", async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      await ctx.db.insert("onboardingEconomy", { userCount: 10_000, totalGrantedUsd: 10_000_000_000, status: "closed" })
    })
    const me = t.withIdentity({ subject: WALLET })
    await me.mutation(api.onboarding.beginAnalysis, { wallet: WALLET })
    await me.mutation(api.onboarding.startAnalysis, { wallet: WALLET })
    expect(await me.mutation(api.onboarding.claim, { wallet: WALLET, useExistingFunds: true })).toEqual({ status: "done", allocatedUsd: 0 })

    // The legacy starter grant is no longer capped either.
    const next = "0x00000000000000000000000000000000000000b1"
    const them = t.withIdentity({ subject: next })
    await them.mutation(api.onboarding.beginAnalysis, { wallet: next })
    await them.mutation(api.onboarding.startAnalysis, { wallet: next })
    expect(await them.mutation(api.onboarding.claim, { wallet: next })).toEqual({ status: "done", allocatedUsd: 1_000_000 })

    const economy = await t.run((ctx) => ctx.db.query("onboardingEconomy").first())
    expect(economy).toMatchObject({ userCount: 10_002, status: "open" })
  })

  test("lets a wallet waitlisted under the old cap enter, directly or through the whole setup again", async () => {
    const t = convexTest(schema, modules)
    const again = "0x00000000000000000000000000000000000000b2"
    await t.run(async (ctx) => {
      for (const wallet of [WALLET, again]) {
        await ctx.db.insert("onboardingProfiles", { wallet, createdAt: 1, seedVersion: 1, onboardingStep: "waitlisted", eligibilityTier: 1 })
      }
    })
    const me = t.withIdentity({ subject: WALLET })
    expect(await me.mutation(api.onboarding.claim, { wallet: WALLET, useExistingFunds: true })).toEqual({ status: "done", allocatedUsd: 0 })

    const them = t.withIdentity({ subject: again })
    expect(await them.mutation(api.onboarding.beginAnalysis, { wallet: again })).toBe("analyzing")
    expect(await them.mutation(api.onboarding.startAnalysis, { wallet: again })).toBe("eligible")
    expect(await them.mutation(api.onboarding.claim, { wallet: again, useExistingFunds: true })).toEqual({ status: "done", allocatedUsd: 0 })
  })

  test("names a skipped wallet check instead of failing with a bare server error", async () => {
    const t = convexTest(schema, modules)
    const me = t.withIdentity({ subject: WALLET })
    await me.mutation(api.onboarding.beginAnalysis, { wallet: WALLET })
    await expect(me.mutation(api.onboarding.claim, { wallet: WALLET, useExistingFunds: true })).rejects.toThrow(/SETUP_INCOMPLETE/)
  })

  test("tracks onboarding per network: a Sandbox entry still meets the Sepolia welcome", async () => {
    const t = convexTest(schema, modules)
    const me = t.withIdentity({ subject: WALLET })
    await me.mutation(api.onboarding.beginAnalysis, { wallet: WALLET })
    await me.mutation(api.onboarding.startAnalysis, { wallet: WALLET })
    await me.mutation(api.onboarding.claim, { wallet: WALLET, useExistingFunds: true, network: "sandbox" })
    const gate = (network: string) => me.query(api.onboarding.getOnboardingGateState, { wallet: WALLET, network })
    expect((await gate("sandbox")).onboardingStep).toBe("done")
    expect((await gate("ethereum-sepolia")).onboardingStep).toBe("eligible")

    // Entering on Sepolia adds that network and takes no second seat.
    expect(await me.mutation(api.onboarding.beginAnalysis, { wallet: WALLET })).toBe("done")
    await me.mutation(api.onboarding.claim, { wallet: WALLET, useExistingFunds: true, network: "ethereum-sepolia" })
    expect((await gate("ethereum-sepolia")).onboardingStep).toBe("done")
    expect((await gate("sandbox")).onboardingStep).toBe("done")
    const other = "0x00000000000000000000000000000000000000b0"
    const seats = await t.withIdentity({ subject: other }).query(api.onboarding.getOnboardingGateState, { wallet: other })
    expect(seats.economy?.userCount).toBe(1)
  })

  test("counts a legacy done with no network for Sandbox only", async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      await ctx.db.insert("onboardingProfiles", { wallet: WALLET, createdAt: 1, seedVersion: 1, onboardingStep: "done" })
    })
    const me = t.withIdentity({ subject: WALLET })
    expect((await me.query(api.onboarding.getOnboardingGateState, { wallet: WALLET, network: "sandbox" })).onboardingStep).toBe("done")
    expect((await me.query(api.onboarding.getOnboardingGateState, { wallet: WALLET, network: "ethereum-sepolia" })).onboardingStep).toBe("eligible")
    expect((await me.query(api.onboarding.getOnboardingGateState, { wallet: WALLET })).onboardingStep).toBe("done")
  })
})

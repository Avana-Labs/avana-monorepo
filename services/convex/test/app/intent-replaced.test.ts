// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A transaction the wallet replaced (a speed-up or a cancel) never lands under its first hash: `intents.replace`
// closes that intent as dropped with no "Transaction failed" notice, follows a speed-up's hash under the same kind, and
// leaves a hash the chain already mined alone.

import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import schema from "../../convex/schema";
import { api, internal } from "../../convex/_generated/api";

const modules = import.meta.glob("../../convex/**/*.*s");
const WALLET = "0x00000000000000000000000000000000000000a1";
const OTHER = "0x00000000000000000000000000000000000000b2";
const SENT = `0x${"ab".repeat(32)}`;
const FASTER = `0x${"cd".repeat(32)}`;


async function setup() {
  const t = convexTest(schema, modules);
  await t.mutation(internal.deployments.setDeployment, {
    chainId: 1,
    hubs: [{ address: OTHER, label: "Stable LP Hub", tier: 1 }],
    lendSpokes: [OTHER],
    cdpSpokes: [],
    marketRegistry: OTHER,
    timelock: OTHER,
    explorerUrl: "https://etherscan.io",
    nativeUsdFeed: OTHER,
    release: "v1.0.0",
  });
  const me = t.withIdentity({ subject: WALLET });
  const list = () => me.query(api.intents.listForWallet, { wallet: WALLET });
  const notices = () => t.run((ctx) => ctx.db.query("notifications").collect());
  return { t, me, list, notices };
}

describe("a transaction the wallet replaced", () => {
  test("a speed-up drops the first hash quietly and follows the new one under the same kind", async () => {
    const { me, list, notices } = await setup();
    await me.mutation(api.intents.submit, { wallet: WALLET, chainId: 1, txHash: SENT, kind: "claimFees" });
    expect(await me.mutation(api.intents.replace, { wallet: WALLET, chainId: 1, txHash: SENT, by: FASTER })).toEqual({ replaced: true });
    const rows = await list();
    expect(rows.find((r) => r.txHash === SENT)).toMatchObject({ status: "dropped", final: true });
    expect(rows.find((r) => r.txHash === FASTER)).toMatchObject({ status: "pending", kind: "claimFees" });
    // Nothing failed: no "Transaction failed" notice for the hash the wallet replaced.
    expect(await notices()).toEqual([]);
    // The caller recording the new hash itself changes nothing.
    await me.mutation(api.intents.submit, { wallet: WALLET, chainId: 1, txHash: FASTER, kind: "claimFees" });
    expect((await list()).filter((r) => r.txHash === FASTER)).toHaveLength(1);
  });

  test("a cancel drops the first hash and follows nothing in its place", async () => {
    const { me, list } = await setup();
    await me.mutation(api.intents.submit, { wallet: WALLET, chainId: 1, txHash: SENT, kind: "swap" });
    await me.mutation(api.intents.replace, { wallet: WALLET, chainId: 1, txHash: SENT });
    expect(await list()).toMatchObject([{ txHash: SENT, status: "dropped" }]);
  });

  test("a hash the chain already mined, or one never recorded, is left alone", async () => {
    const { t, me, list } = await setup();
    const { id } = await me.mutation(api.intents.submit, { wallet: WALLET, chainId: 1, txHash: SENT, kind: "borrow" });
    await t.mutation(internal.intents.apply, { id, expected: "pending", next: { status: "included", blockNumber: "12", blockHash: SENT } });
    expect(await me.mutation(api.intents.replace, { wallet: WALLET, chainId: 1, txHash: SENT, by: FASTER })).toEqual({ replaced: false });
    expect(await me.mutation(api.intents.replace, { wallet: WALLET, chainId: 1, txHash: FASTER })).toEqual({ replaced: false });
    expect(await list()).toMatchObject([{ txHash: SENT, status: "included" }]);
  });

  test("only the signed-in wallet replaces its own intents", async () => {
    const { t, me } = await setup();
    await me.mutation(api.intents.submit, { wallet: WALLET, chainId: 1, txHash: SENT, kind: "borrow" });
    const stranger = t.withIdentity({ subject: OTHER });
    await expect(stranger.mutation(api.intents.replace, { wallet: WALLET, chainId: 1, txHash: SENT })).rejects.toThrow(/WALLET_MISMATCH/);
    expect(await stranger.mutation(api.intents.replace, { wallet: OTHER, chainId: 1, txHash: SENT })).toEqual({ replaced: false });
  });
});

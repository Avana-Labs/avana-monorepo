// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Each feed's manifest heartbeat: its own from `listing.feed.heartbeats` (an address or a deployment reference), else
// the config's one `listing.feed.heartbeat`.

import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { feedHeartbeats } from "../src/manifest/produce.ts";

const A = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const world = { feeds: { USDT: { primary: A(0x11), alternate: A(0x12) }, WETH: { primary: A(0x21) } } };
const outputs = (file: string) => {
  if (file !== "world") throw new Error(`no output ${file}`);
  return world;
};

describe("feedHeartbeats", () => {
  it("gives a listed feed its own heartbeat and every other feed the config's", () => {
    const config = { listing: { feed: { heartbeat: 86_400, heartbeats: { "$world:.feeds.USDT.primary": 21_600, [A(0x21)]: 3_600 } } } };
    const hb = feedHeartbeats(config, outputs);
    expect(hb(A(0x11))).toBe(21_600);
    expect(hb(A(0x21))).toBe(3_600);
    expect(hb(A(0x12))).toBe(86_400);
  });

  it("keeps the one heartbeat when none is listed, and refuses a heartbeat that is not whole seconds", () => {
    expect(feedHeartbeats({ listing: { feed: { heartbeat: 86_400 } } }, outputs)(A(0x11))).toBe(86_400);
    expect(() => feedHeartbeats({ listing: { feed: { heartbeat: 1, heartbeats: { [A(0x11)]: 0 } } } }, outputs)).toThrow(/whole number/);
  });
});

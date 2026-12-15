import { describe, expect, it } from "vitest";
import { edgeSnapshotPath } from "../convex/lib/edgeSnapshotPath";

describe("edgeSnapshotPath", () => {
  it("names one file per read and argument set, the same way the web app does", () => {
    expect(edgeSnapshotPath("hubAssets:list", {})).toBe("edge/hubAssets-list.json");
    expect(edgeSnapshotPath("collateralMarkets:listForWallet", { chainId: 11155111 })).toBe("edge/collateralMarkets-listForWallet.chainId-11155111.json");
    expect(edgeSnapshotPath("x:y", { b: 2, a: 1 })).toBe("edge/x-y.a-1.b-2.json");
  });
});

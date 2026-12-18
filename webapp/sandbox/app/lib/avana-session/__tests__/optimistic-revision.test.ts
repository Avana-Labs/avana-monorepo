import { describe, expect, it } from "vitest"
import {
  captureHydratedRevisions,
  positionRevisionKey,
  seedRevisionFromReceipt,
  withExpectedRevision,
} from "@sandbox/app/lib/avana-session/optimistic-revision"

const SLUG = "uni-v3-bluechip-wbtc-weth"

// Sandbox, 18 Dec: Home Borrow pledged a wallet LP, then borrowed, in one click. A snapshot from before the pledge
// landed between the two saves and dropped the pledge's revision, so the borrow went with none: REVISION_REQUIRED.
describe("the second save of one click", () => {
  it("carries the revision the first save wrote, even past a snapshot from before it", () => {
    const map = new Map<string, number>()
    const key = positionRevisionKey("borrow", SLUG)
    seedRevisionFromReceipt(map, key, 0) // the pledge created the position
    captureHydratedRevisions(map, []) // a snapshot from before the pledge
    const { args } = withExpectedRevision({ marketSlug: SLUG }, "borrow", map)
    expect(args).toEqual({ marketSlug: SLUG, expectedRevision: 0 })
  })

  it("takes a newer revision from the snapshot (another tab wrote since)", () => {
    const map = new Map<string, number>([["borrow:" + SLUG, 1]])
    captureHydratedRevisions(map, [{ product: "borrow", marketSlug: SLUG, revision: 3 }])
    expect(map.get("borrow:" + SLUG)).toBe(3)
  })
})

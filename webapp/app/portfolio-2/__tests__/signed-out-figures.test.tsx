import { describe, expect, it, vi } from "vitest"

vi.mock("convex/react", () => ({
  useQuery: (_ref: unknown, args: unknown) => (args === "skip" ? undefined : []),
  useQueries: () => ({}),
}))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))
import { figuresScope } from "../use-portfolio-figures"

// The hero's net value, Supplied, Borrowed and Available stayed gray pills and the
// chart its loading wave. The guest's id ("guest-wallet") was waited on like a wallet's, and its skipped debt query
// read as "loading" for ever.
describe("the signed-out Portfolio", () => {
  it("keeps a wallet's figures behind its loading frame until they settle", () => {
    expect(figuresScope("sepolia", "0x00000000000000000000000000000000000000aa")).toBe("sepolia:0x00000000000000000000000000000000000000aa")
  })
})

import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { MAINNET_FEEDS } from "../oracle"

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..")
const forkTest = (name: string) => readFileSync(path.join(REPO_ROOT, "contracts/test/fork", name), "utf8")

describe("the mainnet feeds the Sandbox mirrors", () => {
  it("are the feeds the repo's fork tests record, address and heartbeat alike", () => {
    const chainlink = forkTest("ChainlinkFeeds.fork.t.sol")
    const listed = forkTest("ListedPoolPrices.fork.t.sol")
    // Feed("USDC/USD", 0x…, 86_400, true): the feed's address and heartbeat.
    const recorded = new Map(
      [...chainlink.matchAll(/Feed\("[A-Z]+\/USD", (0x[0-9a-fA-F]{40}), ([0-9_]+)/g)].map((m) => [
        m[1]!,
        Number(m[2]!.replaceAll("_", "")),
      ]),
    )
    for (const feeds of Object.values(MAINNET_FEEDS)) {
      for (const feed of Object.values(feeds)) {
        if (recorded.has(feed.address)) {
          expect(feed.heartbeatSeconds, feed.pair).toBe(recorded.get(feed.address))
          // TEST-117 asserts 8 decimals for every feed it lists.
          expect(feed.decimals, feed.pair).toBe(8)
        } else {
          expect(listed, feed.address).toContain(feed.address)
          expect(feed.heartbeatSeconds).toBeNull()
          expect(feed.decimals).toBeNull()
        }
      }
    }
    // The deviation thresholds ListedPoolPrices names.
    expect(listed).toContain("(0.5% ETH/USD and 0.25%")
    expect(listed).toContain("USDC/USD and USDT/USD on Ethereum, 0.15% ETH/USD and 0.3% USDT/USD on Base)")
    expect([MAINNET_FEEDS.ethereum.ETH?.deviationBps, MAINNET_FEEDS.ethereum.USDC?.deviationBps]).toEqual([50, 25])
    expect([MAINNET_FEEDS.ethereum.USDT?.deviationBps, MAINNET_FEEDS.base.ETH?.deviationBps]).toEqual([25, 15])
    expect(MAINNET_FEEDS.base.USDT?.deviationBps).toBe(30)
  })
})


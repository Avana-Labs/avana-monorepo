import { describe, expect, it, vi } from "vitest"
import { namedEarnToken, utilizationPageChart } from "../page-chart"

const POINTS = [{ t: 1, v: 33.8 }, { t: 2, v: 35.9 }]
const answer = (body: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => body }) as Response)

describe("the utilization line a tab sends Ask AI", () => {
  it("reads the named Earn market's line over the asked range, on the tab's network", async () => {
    const read = answer({ symbol: "USDC", points: POINTS })
    const chart = await utilizationPageChart("Show me a 30-day chart of USDC utilization", "ethereum-sepolia", read as never)
    expect(chart).toEqual({ metric: "utilization", symbol: "USDC", range: "30D", points: POINTS })
    expect(read).toHaveBeenCalledWith("/api/ask-utilization?network=ethereum-sepolia&token=usdc&range=30D")
  })

  it("reads nothing for a price chart, a market the network has not, or no network", async () => {
    const read = answer({ symbol: "USDC", points: POINTS })
    expect(await utilizationPageChart("Chart USDC over 30 days", "sandbox", read as never)).toBeNull()
    expect(await utilizationPageChart("Chart ZZZ utilization over 30 days", "sandbox", read as never)).toBeNull()
    expect(await utilizationPageChart("Chart USDC utilization over 30 days", null, read as never)).toBeNull()
    expect(read).not.toHaveBeenCalled()
  })

  it("sends nothing when the line cannot be read", async () => {
    expect(await utilizationPageChart("USDC utilization history", "sandbox", answer({}, false) as never)).toBeNull()
    expect(await utilizationPageChart("USDC utilization history", "sandbox", answer({ symbol: "USDC", points: [POINTS[0]] }) as never)).toBeNull()
  })

  it("names ETH's and BTC's markets by their wrapped tokens, in the question's order", () => {
    const tokens = new Set(["weth", "wbtc", "dai", "usdc"])
    expect(namedEarnToken("ETH utilization chart", tokens)).toBe("weth")
    expect(namedEarnToken("compare DAI and USDC utilization", tokens)).toBe("dai")
    expect(namedEarnToken("utilization chart", tokens)).toBeNull()
  })
})

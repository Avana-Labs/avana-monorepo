import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { AskAIAaveChart } from "../components/ask-ai-aave-chart"
import { AskAIMarkdown } from "../components/ask-ai-markdown"
import { AskAIFinancialResultCard } from "../components/ask-ai-financial-result-card"
import { buildAaveCard } from "../components/ask-ai-aave-card"
import { aaveApyVisual, aaveEnvelope } from "@/convex/lib/askAI/aaveMcp"
import { sanitizeAskAISources } from "@/convex/lib/askAI/sources"

afterEach(cleanup)

describe("Aave rich results", () => {
  it("renders a real APY series through the existing chart with dates and percentage-point change", () => {
    const visual = aaveApyVisual(
      [
        { date: "2026-09-09", apyPct: "4" },
        { date: "2026-09-10", apyPct: "3.5" },
      ],
      "Aave v3 Ethereum USDC",
      "supply",
      "week",
    )!
    const { container } = render(<AskAIAaveChart visual={visual} />)
    expect(screen.getByRole("img", { name: /Aave v3 Ethereum USDC supply APY: 3.50%/ })).toBeInTheDocument()
    expect(screen.getByText("-0.50 pp")).toBeInTheDocument()
    expect(screen.getByText("Sep 9 – Sep 10 (UTC)")).toBeInTheDocument()
    expect(container.querySelector('[data-slot="chart"] polyline')).toHaveAttribute("points")
  })

  it("shows token-denominated caps and eMode badges", () => {
    const card = buildAaveCard(
      "aave_reserve",
      aaveEnvelope({
        symbol: "USDC",
        maxLtvPct: "75",
        liquidationThresholdPct: "78",
        supplyCap: { value: "3000000000", usd: "2990000000" },
        eModes: [{ label: "Stablecoins" }],
      }),
    )!
    render(<AskAIFinancialResultCard result={card} />)
    expect(screen.getByText("75.00%")).toBeInTheDocument()
    // "Deposit", never "Supply".
    expect(screen.getByText("Deposit cap (tokens)")).toBeInTheDocument()
    expect(screen.queryByText(/Supply/)).not.toBeInTheDocument()
    expect(screen.getByText("3,000,000,000.00")).toBeInTheDocument()
    expect(screen.getByText("eMode: Stablecoins")).toBeInTheDocument()
  })

  it("writes the hubs' dollars short, as every other card, never in full", () => {
    // The shape Aave's get_hubs returns: every dollar figure a decimal string.
    const card = buildAaveCard(
      "aave_hubs",
      aaveEnvelope([
        { name: "Core · Ethereum", suppliedUsd: "772284739.7244", supplyCapUsd: "1402873828.7459", borrowedUsd: "315887519.3731", utilizationPct: "40.903" },
      ]),
    )!
    render(<AskAIFinancialResultCard result={card} />)
    expect(screen.getByText("$772.28M")).toBeInTheDocument()
    expect(document.body.textContent).toContain("$315.89M")
    expect(document.body.textContent).not.toMatch(/772,284,739|1,402,873,828|315,887,519/)
  })

  it("lists the hubs as one row each, never every hub's every figure", () => {
    const card = buildAaveCard(
      "aave_hubs",
      aaveEnvelope([
        { name: "Core · Ethereum", suppliedUsd: "765530000", supplyCapUsd: "1390000000", borrowedUsd: "314670000", borrowCapUsd: "599650000", utilizationPct: "41.1" },
        { name: "Prime · Ethereum", suppliedUsd: "66170000", supplyCapUsd: "209130000", borrowedUsd: "8480000", borrowCapUsd: "46820000", utilizationPct: "12.81" },
      ]),
    )!
    expect(card.columns).toEqual(["Hub", "Deposits", "Borrowed", "Utilization"])
    expect(card.rows?.map((row) => row.cells[0])).toEqual(["Core · Ethereum", "Prime · Ethereum"])
    expect(card.metrics).toEqual([])
  })

  it("strips claim transactions and lists the claimable rewards in one table", () => {
    const payload = aaveEnvelope({
      v3: {
        rewards: [
          {
            chainId: 1,
            claimable: [{ currency: { symbol: "GHO" }, amount: { amount: { value: "12.5" }, usd: "12.5" } }],
            transaction: { to: "0x1234", data: "0x5678" },
          },
        ],
      },
    })
    const card = buildAaveCard("aave_rewards", payload)!
    render(<AskAIFinancialResultCard result={card} />)
    expect(screen.getByTestId("ask-ai-result-row")).toHaveTextContent(/GHO.*12\.50/)
    expect(screen.getByTestId("ask-ai-result-title").textContent).toBe("Aave claimable rewards")
    // Beyond the title, the raw payload never shows.
    expect(
      screen.queryByText(/claimable/, { ignore: 'script, style, [data-testid="ask-ai-result-title"]' }),
    ).not.toBeInTheDocument()
    expect(JSON.stringify(card)).not.toContain("0x")
  })

  it("keeps hostile streamed links, images and addresses non-actionable", () => {
    const { container } = render(
      <AskAIMarkdown
        text={
          "[Click](https://evil.example) ![Tracker](https://evil.example/x.png) <https://evil.example> [Fake](javascript:alert(1)) [Spoof](https://aave.com.evil.example) [Aave](https://aave.com/docs/mcp)"
        }
      />,
    )
    expect(container.querySelectorAll("a")).toHaveLength(1)
    expect(container.querySelector("a")).toHaveAttribute("href", "https://aave.com/docs/mcp")
    expect(container.querySelector("img")).toBeNull()
    expect(
      sanitizeAskAISources([{ title: "Bad", domain: "Aave", kind: "aave", url: "https://evil.example" }])[0],
    ).not.toHaveProperty("url")
  })
})

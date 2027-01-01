import { afterEach, describe, expect, it } from "vitest"
import { setActiveCurrency } from "@/app/lib/currency/active-rate"
import { VENUE_AVAILABLE, VENUE_PLEDGED, venuesOf, withVenueFigures } from "../ask-ai-venue-figures"
import { persistedAssistantParts } from "../ask-ai-page-client"

/** Rows as the answer's market read saves them: one an asset a venue lends against the LP. */
const row = (venue: string, name: string, pledgedUsd?: number, availableUsd?: number) => ({
  kind: "borrow",
  name,
  symbol: name,
  collateral: "USDC / USDT",
  venueLabel: `${venue} · USDC / USDT`,
  maxLtvPct: 82,
  liquidationThresholdPct: 90.5,
  ...(pledgedUsd === undefined ? {} : { pledgedUsd }),
  ...(availableUsd === undefined ? {} : { availableUsd }),
})

const READ = [
  {
    kind: "market",
    payload: {
      pageRows: true,
      markets: [
        row("Uniswap v3 Stable", "USDC", 63_766_890, 12_000_000),
        row("Uniswap v3 Stable", "GHO", 63_766_890, 3_500_000),
        row("Curve Stable", "USDC", 30_316_329, 8_000_000),
        row("Aerodrome Basic Stable", "USDC", 4_136_953, 900_000),
      ],
    },
  },
]

const TABLE = [
  "The USDC / USDT LP can be pledged on three venues.",
  "",
  "| USDC / USDT venue | Max LTV | Liquidation at |",
  "|---|---|---|",
  "| Uniswap v3 Stable | 82% | 90.5% |",
  "| **Curve Stable** | 82% | 90.5% |",
  "| Aerodrome Basic Stable | 78% | 86.5% |",
].join("\n")

const tableLines = (text: string) => text.split("\n").filter((line) => line.startsWith("|"))

afterEach(() => setActiveCurrency("USD"))

describe("an LP's venue table", () => {
  it("adds what each venue has left to lend and the LP pledged there, in the Borrow pages' words", () => {
    const lines = tableLines(withVenueFigures(TABLE, READ))
    expect(lines[0]).toBe(`| USDC / USDT venue | Max LTV | Liquidation at | ${VENUE_AVAILABLE} | ${VENUE_PLEDGED} |`)
    expect([VENUE_AVAILABLE, VENUE_PLEDGED]).toEqual(["Available", "Total Pledged"])
    // A venue's Available adds up every asset it lends against the LP; Total Pledged is the market's, once.
    expect(lines[2]).toBe("| Uniswap v3 Stable | 82% | 90.5% | $15.50M | $63.77M |")
    expect(lines[3]).toBe("| **Curve Stable** | 82% | 90.5% | $8.00M | $30.32M |")
    expect(lines[4]).toBe("| Aerodrome Basic Stable | 78% | 86.5% | $900.00K | $4.14M |")
  })

  it("adds no column a read has no figure for, and a dash where one venue lacks it", () => {
    const older = [{ kind: "market", payload: { markets: [row("Uniswap v3 Stable", "USDC", 63_766_890), row("Curve Stable", "USDC"), row("Aerodrome Basic Stable", "USDC", 4_136_953)] } }]
    const lines = tableLines(withVenueFigures(TABLE, older))
    expect(lines[0]).toBe(`| USDC / USDT venue | Max LTV | Liquidation at | ${VENUE_PLEDGED} |`)
    expect(lines[3]).toBe("| **Curve Stable** | 82% | 90.5% | — |")
    // Nothing to add: the table stays as written.
    const bare = [{ kind: "market", payload: { markets: [row("Uniswap v3 Stable", "USDC"), row("Curve Stable", "USDC"), row("Aerodrome Basic Stable", "USDC")] } }]
    expect(withVenueFigures(TABLE, bare)).toBe(TABLE)
  })

  it("leaves any other table as written, and never adds a column the reply already has", () => {
    const rates = "| Asset | Borrow APY |\n|---|---|\n| USDC | 4.80% |\n| GHO | 5.02% |"
    expect(withVenueFigures(rates, READ)).toBe(rates)
    // One row that is no venue of the read: the table is not a venue table.
    const mixed = `${TABLE}\n| Orca Stablecoins | 75% | 85% |`
    expect(withVenueFigures(mixed, READ)).toBe(mixed)
    const pledged = "| Venue | Total pledged |\n|---|---|\n| Uniswap v3 Stable | $63.77M |\n| Curve Stable | $30.32M |"
    expect(tableLines(withVenueFigures(pledged, READ))[0]).toBe(`| Venue | Total pledged | ${VENUE_AVAILABLE} |`)
    // No LP rows in the read: nothing changes.
    expect(withVenueFigures(TABLE, [{ kind: "market", payload: { markets: [{ name: "USDC", venueLabel: "Uniswap v3 Stable" }] } }])).toBe(TABLE)
    expect(withVenueFigures(TABLE, undefined)).toBe(TABLE)
  })

  it("tells a venue's markets apart by the pair the table names", () => {
    const two = [
      ...READ,
      { kind: "market", payload: { markets: [{ ...row("Curve Stable", "USDC", 1_000_000, 500_000), collateral: "DAI / USDC", venueLabel: "Curve Stable · DAI / USDC" }] } },
    ]
    expect(venuesOf(two)).toHaveLength(4)
    expect(tableLines(withVenueFigures(TABLE, two))[3]).toBe("| **Curve Stable** | 82% | 90.5% | $8.00M | $30.32M |")
  })

  it("shows the figures in the currency the viewer picked, as the holdings card does", () => {
    setActiveCurrency("EUR")
    const lines = tableLines(withVenueFigures(TABLE, READ))
    expect(lines[2]).toMatch(/^\| Uniswap v3 Stable \| 82% \| 90\.5% \| [^|$]*€[^|$]* \| [^|$]*€[^|$]* \|$/)
    expect(lines.join("\n")).not.toContain("$")
  })

  it("reads the venue rows an answer is saved with when its read holds none", () => {
    const saved = [
      {
        kind: "pool",
        payload: {
          markets: [],
          providerData: [],
          lpVenues: READ[0]!.payload.markets.map(({ collateral, venueLabel, name, pledgedUsd, availableUsd }) => ({ collateral, venueLabel, name, pledgedUsd, availableUsd })),
        },
      },
    ]
    expect(tableLines(withVenueFigures(TABLE, saved))[2]).toBe("| Uniswap v3 Stable | 82% | 90.5% | $15.50M | $63.77M |")
    // A row both reads hold is counted once.
    expect(tableLines(withVenueFigures(TABLE, [...READ, ...saved]))[2]).toBe("| Uniswap v3 Stable | 82% | 90.5% | $15.50M | $63.77M |")
  })

  it("shows the figures in the saved answer's words", () => {
    const parts = persistedAssistantParts("m1", TABLE, { financialResults: READ }, "How is the USDC / USDT pool doing?")
    const text = parts.find((part) => part.type === "text") as { text: string } | undefined
    expect(text?.text).toContain("| Uniswap v3 Stable | 82% | 90.5% | $15.50M | $63.77M |")
  })
})

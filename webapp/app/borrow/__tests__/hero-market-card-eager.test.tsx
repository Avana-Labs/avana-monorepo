import { cleanup, render, within } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"
import { HeroMarketCard } from "@/app/borrow/borrow-hero-market-card"
import type { BorrowPoolRow } from "@/app/lib/data/borrow-domain"

afterEach(cleanup)

const visual = (symbol: string) => ({
  symbol,
  shortLabel: symbol,
  bgClassName: "",
  iconUrl: `/asset-icons/${symbol}.png`,
})
const row = (id: string) => ({
  id,
  href: `/borrow/collateral/${id}`,
  pool: { visuals: [visual("GHO"), visual("USDC")] } as unknown as BorrowPoolRow,
  title: "GHO / USDC",
  value: "90% LTV",
  delta: "1.44% Fees",
  deltaClassName: "",
})

// The first explore card's first row is the mobile LCP element on /borrow; lazy + low priority
// made Lighthouse flag it and pushed LCP out.
it("loads only the first row's icons eagerly at high priority when asked", () => {
  const { container } = render(<HeroMarketCard rows={[row("a"), row("b")]} eagerFirstRow />)
  const imgs = [...container.querySelectorAll("img")]
  expect(imgs.slice(0, 2).map((img) => img.getAttribute("loading"))).toEqual(["eager", "eager"])
  expect(imgs.slice(0, 2).map((img) => img.getAttribute("fetchpriority"))).toEqual(["high", "high"])
  expect(imgs.slice(2).every((img) => img.getAttribute("loading") === "lazy")).toBe(true)
})

// C9: two lines per pool, the pair, then one muted "90% LTV · 4.40% APR" line whose APR names the 24h fee APR in its tooltip.
it("shows each pool on two fixed-height lines: the pair, then LTV · APY", () => {
  const pool = { ...row("a"), delta: "4.40% APY", deltaTitle: "Fee APY (24h)", deltaClassName: "text-apy-positive" }
  const { getByRole } = render(<HeroMarketCard rows={[pool]} />)
  const link = getByRole("link")
  expect(link).toHaveClass("h-14")
  const lines = [...link.querySelectorAll(":scope > div:last-child > div")]
  expect(lines).toHaveLength(2)
  expect(lines[0]).toHaveTextContent("GHO / USDC")
  expect(lines[1]).toHaveTextContent("90% LTV·4.40% APY")
  expect(lines[1]).toHaveClass("text-muted-foreground")
  const apr = within(lines[1] as HTMLElement).getByText("4.40% APY")
  expect(apr).toHaveAttribute("title", "Fee APY (24h)")
  expect(apr).toHaveClass("text-apy-positive")
})

it("keeps every icon lazy by default", () => {
  const { container } = render(<HeroMarketCard rows={[row("a")]} />)
  expect([...container.querySelectorAll("img")].every((img) => img.getAttribute("loading") === "lazy")).toBe(true)
})

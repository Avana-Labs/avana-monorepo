import { describe, expect, it, vi } from "vitest"
import { render } from "@testing-library/react"

const trends = vi.hoisted(() => ({ value: undefined as Record<string, number[]> | undefined }))
vi.mock("@/app/lib/prices/use-price-trends", async (original) => ({
  ...(await original<typeof import("@/app/lib/prices/use-price-trends")>()),
  usePriceTrends: () => trends.value,
}))
vi.mock("@/app/lib/prices/token-prices-context", () => ({ useCanonicalPriceFor: () => () => 1 }))
vi.mock("@/app/lib/currency/use-currency", () => ({ useCurrency: () => ({ price: (usd: number) => `$${usd.toFixed(2)}` }) }))

import { usePickerPrices } from "@/app/components/home/picker-price"

function Row({ symbol }: { symbol: string }) {
  return <div>{usePickerPrices(true, [symbol])(symbol)}</div>
}

describe("a picker row's day change", () => {
  it("reads 0.00% for a flat day and a dash with no market line, never a blank", () => {
    trends.value = { usdt: [1, 1.00001], usdc: [1, 1.01] }
    expect(render(<Row symbol="USDT" />).container.textContent).toContain("0.00%")
    expect(render(<Row symbol="USDC" />).container.textContent).toContain("1.00%")
    expect(render(<Row symbol="TBTC" />).container.textContent).toContain("\u2014")
  })

  it("shows no change while the lines load", () => {
    trends.value = undefined
    const text = render(<Row symbol="USDT" />).container.textContent ?? ""
    expect(text).not.toContain("%")
    expect(text).not.toContain("\u2014")
  })
})

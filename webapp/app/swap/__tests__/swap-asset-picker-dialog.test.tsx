import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SwapAssetPickerDialog } from "@/app/swap/swap-asset-picker-dialog"
import type { SwapAsset } from "@/app/lib/swap-system"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (value: string) => value }),
}))

vi.mock("@/app/lib/currency/use-currency", () => ({
  useCurrency: () => ({
    exact: (value: number) => `$${value.toFixed(2)}`,
    price: (value: number) => `$${value.toFixed(2)}`,
  }),
}))

const display = vi.hoisted(() => ({ showDollarAmounts: true }))
vi.mock("@/app/components/display-preferences", () => ({
  useOptionalDisplayPreferences: () => ({ showDollarAmounts: display.showDollarAmounts }),
}))
vi.mock("@/app/lib/prices/token-prices-context", () => ({ useCanonicalPriceFor: () => () => 2 }))

afterEach(() => {
  cleanup()
  display.showDollarAmounts = true
})

const asset = (id: string, symbol: string, name: string): SwapAsset => ({
  id,
  chainId: 1,
  symbol,
  name,
  decimals: 18,
  assetType: "erc20",
  isNative: false,
  isLpToken: false,
  isSwapEnabled: true,
  priceUsd: 1,
  minimumSwapAmount: 0,
  maximumSwapAmount: 1,
})

function renderPicker(assets: SwapAsset[], balances: { assetId: string; amount: number }[] = [], title = "Sell") {
  return render(
    <SwapAssetPickerDialog
      open
      onOpenChange={() => {}}
      title={title}
      assets={assets}
      balances={balances.map((b) => ({ ...b, sourceType: "wallet" }) as never)}
      selectedAssetId={assets[0]?.id ?? ""}
      excludedAssetId=""
      onSelect={() => {}}
    />,
  )
}

describe("SwapAssetPickerDialog token icons", () => {
  it("renders a real logo image for mapped tokens", () => {
    const assets = [
      asset("eth", "ETH", "Ether"),
      asset("usdc", "USDC", "USD Coin"),
      asset("gho", "GHO", "GHO"),
      asset("wbtc", "WBTC", "Wrapped Bitcoin"),
      asset("aave", "AAVE", "Aave Token"),
    ]
    renderPicker(assets)

    const expectedSrc: Record<string, string> = {
      ETH: "/asset-icons/w128/eth.webp?v=5",
      USDC: "/asset-icons/w128/usdc.webp?v=5",
      GHO: "/asset-icons/w128/gho.webp?v=5",
      WBTC: "/asset-icons/w128/wbtc.webp?v=5",
      AAVE: "/asset-icons/w128/aave.webp?v=5",
    }

    for (const item of assets) {
      const option = screen.getByRole("option", { name: `${item.name} (${item.symbol})` })
      const img = option.querySelector("img")
      // Regression guard: these tokens previously rendered as blank gray circles
      // because the picker routed through next/image. They must now render the same
      // plain <img> logo the rest of the app uses.
      expect(img, `${item.symbol} should render a logo image`).not.toBeNull()
      expect(img?.getAttribute("src")).toBe(expectedSrc[item.symbol])
    }
  })

  it("falls back to a colored symbol badge when a token has no logo", () => {
    // A genuinely unmapped symbol — absent from both TOKEN_MAP and the local-asset
    // alias map (LINK/CRVUSD/etc. now resolve real logos via the alias fallback).
    renderPicker([asset("zzz", "ZZZ", "Zzz Token")])

    const option = screen.getByRole("option", { name: "Zzz Token (ZZZ)" })
    // No logo image for an unmapped symbol...
    expect(option.querySelector("img")).toBeNull()
    // ...and a symbol badge is shown instead of a blank circle.
    const badge = option.firstElementChild as HTMLElement
    expect(badge.textContent).toBe("ZZZ")
    expect(badge.className).toContain("rounded-full")
  })
})

describe("SwapAssetPickerDialog with Hide balances", () => {
  it("shows a held token's value and amount, or dots when balances are hidden", () => {
    const assets = [asset("usdc", "USDC", "USD Coin")]
    renderPicker(assets, [{ assetId: "usdc", amount: 5 }])
    expect(screen.getByRole("option", { name: "USD Coin (USDC)" }).textContent).toContain("$10.00")
    cleanup()
    display.showDollarAmounts = false
    renderPicker(assets, [{ assetId: "usdc", amount: 5 }])
    const option = screen.getByRole("option", { name: "USD Coin (USDC)" })
    expect(option.textContent).not.toContain("$10.00")
    expect(option.textContent).not.toContain("5")
    expect(option.textContent).toContain("••••")
  })
})

// Josue (24 Dec): the tokens you can sell show what you hold; the Buy list shows each token's price instead.
describe("SwapAssetPickerDialog on the Buy side", () => {
  it("shows the token's price, not what the wallet holds", () => {
    renderPicker([asset("usdc", "USDC", "USD Coin")], [{ assetId: "usdc", amount: 5 }], "Buy")
    const option = screen.getByRole("option", { name: "USD Coin (USDC)" })
    expect(option.textContent).toContain("$2.00")
    expect(option.textContent).not.toContain("$10.00")
  })
})

// Josue (21 Dec): the five quick picks spread across the width, each name on one line.
describe("SwapAssetPickerDialog layout", () => {
  it("spreads the quick picks and keeps each name on one line", () => {
    const assets = [
      asset("eth", "ETH", "Ether"),
      asset("usdc", "USDC", "USD Coin"),
      asset("wbtc", "WBTC", "Wrapped Bitcoin"),
    ]
    renderPicker(assets, [{ assetId: "wbtc", amount: 1 }])
    const pick = screen.getByRole("button", { name: "Pick ETH" })
    expect(pick.parentElement?.className).toContain("justify-evenly")
    const name = screen.getByText("Wrapped Bitcoin")
    expect(name.className).toContain("truncate")
  })
})

describe("SwapAssetPickerDialog text weight (S7-55)", () => {
  it("writes a token's name and value in the app's regular weight, not bolder than the rest", () => {
    renderPicker([asset("usdc", "USDC", "USD Coin")], [{ assetId: "usdc", amount: 5 }])
    for (const text of ["USD Coin", "$10.00"]) {
      const className = screen.getByText(text).className
      expect(className).toContain("font-normal")
      expect(className).not.toContain("font-medium")
    }
  })
})

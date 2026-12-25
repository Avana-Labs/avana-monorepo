import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SwapAssetPickerDialog } from "@/app/actions/swap/swap-asset-picker-dialog"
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

// The tokens you can sell show what you hold; the Buy list shows each token's price instead.
describe("SwapAssetPickerDialog on the Buy side", () => {
  it("shows the token's price, not what the wallet holds", () => {
    renderPicker([asset("usdc", "USDC", "USD Coin")], [{ assetId: "usdc", amount: 5 }], "Buy")
    const option = screen.getByRole("option", { name: "USD Coin (USDC)" })
    expect(option.textContent).toContain("$2.00")
    expect(option.textContent).not.toContain("$10.00")
  })
})

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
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
const network = vi.hoisted(() => ({ sandbox: false }))
vi.mock("@/app/lib/network-mode/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useIsSandbox: () => network.sandbox,
}))

afterEach(() => {
  cleanup()
  display.showDollarAmounts = true
  network.sandbox = false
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

// "Your tokens" shows what the wallet holds on either side; a token it does not hold shows its price.
describe("SwapAssetPickerDialog on the Buy side", () => {
  it("shows a held token's holding under Your tokens and another token's price", () => {
    renderPicker([asset("usdc", "USDC", "USD Coin"), asset("dai", "DAI", "Dai")], [{ assetId: "usdc", amount: 5 }], "Buy")
    const held = screen.getByRole("option", { name: "USD Coin (USDC)" })
    expect(held.textContent).toContain("$10.00")
    expect(held.textContent).toContain("5")
    expect(screen.getByRole("option", { name: "Dai (DAI)" }).textContent).toContain("$2.00")
  })
})

describe("SwapAssetPickerDialog in the Sandbox", () => {
  it("lists only the tokens the Sandbox prices", () => {
    network.sandbox = true
    renderPicker([asset("usdc", "USDC", "USD Coin"), asset("tbtc", "tBTC", "tBTC"), asset("usds", "USDS", "Sky Dollar")], [], "Buy")
    expect(screen.getByRole("option", { name: "USD Coin (USDC)" })).toBeTruthy()
    expect(screen.queryByRole("option", { name: "tBTC (tBTC)" })).toBeNull()
    expect(screen.queryByRole("option", { name: "Sky Dollar (USDS)" })).toBeNull()
  })
})

const ether: SwapAsset = { ...asset("eth", "ETH", "Ether"), isNative: true, assetType: "native" }

describe("SwapAssetPickerDialog with a gas-only token", () => {
  function renderGasOnly(balances: { assetId: string; amount: number }[], onSelect = vi.fn()) {
    render(
      <SwapAssetPickerDialog
        open
        onOpenChange={() => {}}
        title="Sell"
        assets={[ether, asset("usdc", "USDC", "USD Coin")]}
        balances={balances.map((b) => ({ ...b, sourceType: "wallet" }) as never)}
        selectedAssetId="usdc"
        excludedAssetId=""
        gasOnlyAssetIds={["eth"]}
        onSelect={onSelect}
      />,
    )
    return onSelect
  }

  it("lists held ETH under Your tokens, but it cannot be picked", () => {
    const onSelect = renderGasOnly([{ assetId: "eth", amount: 0.025 }])
    const option = screen.getByRole("option", { name: "Ether (ETH)" })
    expect(option).toHaveAttribute("aria-disabled", "true")
    expect(option.textContent).toContain("Gas only")
    expect(option.textContent).toContain("0.03 ETH")
    expect(screen.getByText("Your tokens")).toBeInTheDocument()
    fireEvent.click(option)
    expect(onSelect).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "Pick ETH" })).toBeNull()
  })

  it("leaves ETH out when the wallet holds none", () => {
    renderGasOnly([])
    expect(screen.queryByRole("option", { name: "Ether (ETH)" })).toBeNull()
  })
})

describe("SwapAssetPickerDialog while typing a search", () => {
  it("keeps one height and the quick picks, so the list never jumps", () => {
    renderPicker(
      [asset("usdc", "USDC", "USD Coin"), asset("usdt", "USDT", "Tether"), asset("gho", "GHO", "GHO")],
      [{ assetId: "usdc", amount: 5 }],
    )
    const dialog = screen.getByRole("dialog")
    expect(dialog.className).toMatch(/(^|\s)h-\[min\(/)
    expect(dialog.className).not.toMatch(/max-h-/)
    const picks = screen.getAllByRole("button", { name: /^Pick / }).length
    fireEvent.change(screen.getByRole("searchbox", { name: "Search tokens" }), { target: { value: "us" } })
    expect(screen.getAllByRole("button", { name: /^Pick / })).toHaveLength(picks)
    const list = screen.getByRole("listbox")
    expect(within(list).getByRole("option", { name: "USD Coin (USDC)" })).toBeInTheDocument()
    expect(within(list).queryByRole("option", { name: "GHO (GHO)" })).toBeNull()
  })

  it("finds a held token whose balance row spells its id in another case", () => {
    renderPicker([asset("usdc", "USDC", "USD Coin")], [{ assetId: "USDC", amount: 5 }])
    expect(screen.getByRole("option", { name: "USD Coin (USDC)" }).textContent).toContain("$10.00")
  })
})

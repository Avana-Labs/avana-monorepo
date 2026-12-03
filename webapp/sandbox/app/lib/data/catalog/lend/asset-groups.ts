import { getLocalAssetIcon } from "@sandbox/app/lib/local-asset-icons"

export type LendAssetRow = {
  symbol: string
  name: string
  apy: string
  apyValue: number
  totalDepositsPrimary: string
  totalDepositsSecondary: string
  totalDepositsValue: number
  availableLiquidityPrimary: string
  availableLiquiditySecondary: string
  availableLiquidityValue: number
  hub: string
  market: string
  logoSrc?: string
  logoAlt?: string
  apyAccent?: boolean
}

export type LendAssetGroup = {
  title: string
  subtitle?: string
  rows: LendAssetRow[]
}

/** The Sandbox's Lend markets: Avana's assets only (sandbox-data/avana-assets.ts), as the seed test checks. */
export const LEND_ASSET_GROUPS: LendAssetGroup[] = [
  {
    title: "Stablecoins",
    rows: [
      {
        symbol: "USDC",
        name: "USD Coin",
        apy: "4.85%",
        apyValue: 4.85,
        totalDepositsPrimary: "120.40M USDC",
        totalDepositsSecondary: "$120.40M",
        totalDepositsValue: 120400,
        availableLiquidityPrimary: "38.53M USDC",
        availableLiquiditySecondary: "$38.53M",
        availableLiquidityValue: 38530,
        logoSrc: getLocalAssetIcon("USDC"),
        logoAlt: "USDC logo",
        hub: "Circle",
        market: "Core",
      },
      {
        symbol: "USDT",
        name: "Tether USD",
        apy: "4.80%",
        apyValue: 4.8,
        totalDepositsPrimary: "98.20M USDT",
        totalDepositsSecondary: "$98.20M",
        totalDepositsValue: 98200,
        availableLiquidityPrimary: "31.27M USDT",
        availableLiquiditySecondary: "$31.27M",
        availableLiquidityValue: 31270,
        logoSrc: getLocalAssetIcon("USDT"),
        logoAlt: "USDT logo",
        hub: "Tether",
        market: "Core",
      },
      {
        symbol: "GHO",
        name: "GHO",
        apy: "0.21% - 2.99%",
        apyValue: 2.99,
        totalDepositsPrimary: "1.27M GHO",
        totalDepositsSecondary: "$1.27M",
        totalDepositsValue: 1270,
        availableLiquidityPrimary: "455.75K GHO",
        availableLiquiditySecondary: "$455.75K",
        availableLiquidityValue: 455.75,
        logoSrc: getLocalAssetIcon("GHO"),
        logoAlt: "GHO logo",
        hub: "Aave",
        market: "Prime",
      },
    ],
  },
  {
    title: "Ethereum-Based",
    rows: [
      {
        symbol: "ETH",
        name: "Ether",
        apy: "3.82%",
        apyValue: 3.82,
        totalDepositsPrimary: "31.50M ETH",
        totalDepositsSecondary: "$103.20M",
        totalDepositsValue: 31500,
        availableLiquidityPrimary: "12.18M ETH",
        availableLiquiditySecondary: "$39.89M",
        availableLiquidityValue: 12180,
        hub: "Ethereum",
        market: "Native",
      },
      {
        symbol: "wstETH",
        name: "Wrapped stETH",
        apy: "5.14%",
        apyValue: 5.14,
        totalDepositsPrimary: "8.40M wstETH",
        totalDepositsSecondary: "$27.53M",
        totalDepositsValue: 8400,
        availableLiquidityPrimary: "2.88M wstETH",
        availableLiquiditySecondary: "$9.44M",
        availableLiquidityValue: 2880,
        hub: "Lido",
        market: "Liquid Staking",
      },
    ],
  },
  {
    title: "Bitcoin Based",
    rows: [
      {
        symbol: "WBTC",
        name: "Wrapped Bitcoin",
        apy: "3.48%",
        apyValue: 3.48,
        totalDepositsPrimary: "0.90M WBTC",
        totalDepositsSecondary: "$60.65M",
        totalDepositsValue: 900,
        availableLiquidityPrimary: "0.29M WBTC",
        availableLiquiditySecondary: "$19.54M",
        availableLiquidityValue: 290,
        hub: "Wrapped BTC",
        market: "Wrapped",
      },
      {
        symbol: "cbBTC",
        name: "Coinbase Wrapped BTC",
        apy: "4.25%",
        apyValue: 4.25,
        totalDepositsPrimary: "2.10M cbBTC",
        totalDepositsSecondary: "$141.68M",
        totalDepositsValue: 2100,
        availableLiquidityPrimary: "0.77M cbBTC",
        availableLiquiditySecondary: "$51.88M",
        availableLiquidityValue: 770,
        hub: "Coinbase",
        market: "Wrapped",
      },
    ],
  },
  {
    title: "Other Assets",
    rows: [
      {
        symbol: "AAVE",
        name: "Aave",
        apy: "7.60%",
        apyValue: 7.6,
        totalDepositsPrimary: "4.70M AAVE",
        totalDepositsSecondary: "$449.46M",
        totalDepositsValue: 4700,
        availableLiquidityPrimary: "1.95M AAVE",
        availableLiquiditySecondary: "$186.57M",
        availableLiquidityValue: 1950,
        hub: "Aave",
        market: "Governance",
      },
    ],
  },
]

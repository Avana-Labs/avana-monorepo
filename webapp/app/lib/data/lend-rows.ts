// Row shapes of the Lend list page. Rows are built from the Hub assets services/convex reports
// (see lend-system/read-model.ts); there is no static catalog.

export type LendAssetRow = {
  symbol: string
  name: string
  apy: string
  apyValue: number
  unitPriceUsd?: number
  /** Its USD totals are the stated figures and its token amounts are worked out from them (the Sandbox): the USD never moves with a price. */
  usdTotals?: boolean
  totalDepositsPrimary: string
  totalDepositsSecondary: string
  totalDepositsValue: number
  availableLiquidityPrimary: string
  availableLiquiditySecondary: string
  availableLiquidityValue: number
  /** The row's Hub (address) and its label, for the Hubs filter. */
  hub: string
  hubLabel?: string
  chainId?: number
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

export type LendFeaturedAssetId = string

export type LendFeaturedAsset = {
  id: LendFeaturedAssetId
  symbol: string
  displayName: string
  eyebrow: string
  apy: number
  tone: "green" | "blue"
  iconUrl: string
  /** Sparkline path of the supply series; absent until series exist. */
  path?: string
  /** The supply APY (percent) at each point of `path`, oldest first. */
  values?: number[]
  /** Unix seconds at each recorded APY point. */
  timestamps?: number[]
}

/** Group titles of the Lend list, in display order. */
export const LEND_GROUP_TITLES = { stable: "Stablecoins", crypto: "Other Assets" } as const

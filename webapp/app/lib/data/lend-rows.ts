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
  path?: string
  /** The supply APY (percent) at each point of `path`, oldest first. */
  values?: number[]
  timestamps?: number[]
}

export const LEND_GROUP_TITLES = { stable: "Stablecoins", crypto: "Other Assets" } as const

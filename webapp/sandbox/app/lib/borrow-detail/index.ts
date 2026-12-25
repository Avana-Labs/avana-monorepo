
import { getDefaultWalletProfileId } from "@sandbox/app/lib/data/wallet/profiles"
import { buildMockBorrowSystemState } from "@sandbox/app/lib/borrow-system/mock"
import { listSpokeBorrowables } from "@sandbox/app/lib/borrow-system/registry"
import { selectBorrowMarketSummaries } from "@sandbox/app/lib/borrow-system/selectors"
import { resolveAssetDetailFromState, resolvePoolDetailFromState } from "@sandbox/app/lib/borrow-system/read-model"
import { normalizeBorrowAssetRouteId, normalizeBorrowMarketRouteId } from "@sandbox/app/lib/borrow-routes"
import type { AssetDetail, PoolDetail } from "./types"

const detailWalletId = getDefaultWalletProfileId()
const detailState = buildMockBorrowSystemState(detailWalletId)
const detailPoolRows = selectBorrowMarketSummaries(detailState, detailWalletId)
const detailAssets = listSpokeBorrowables()

export type { PoolDetail, AssetDetail } from "./types"
export type {
  AllocationRow,
  AboutCard,
  CashflowCard,
  CashflowTrend,
  ChartMetricId,
  KeyMetricId,
  PerfTab,
  PerfPeriod,
  PerfTabDataset,
  PoolDetailHero,
  AssetDetailHero,
  QuickStat,
  DeltaStat,
  RiskAssessment,
  RiskBreakdownItem,
  RiskLevel,
  RiskMetric,
  Series,
  Point,
  TimeRangeId,
  TxHistoryRow,
  AssetChartMetricId,
} from "./types"
export {
  ALL_TIME_RANGES,
  ALL_CHART_METRICS,
  ALL_KEY_METRICS,
  ALL_PERF_TABS,
  ALL_PERF_PERIODS,
  ALL_ASSET_CHART_METRICS,
} from "./types"
export {
  computeAssetAllocation,
  formatBpsAsPct,
  formatPct,
  riskLevelFromBps,
  riskLevelLabel,
  riskScoreFromBps,
} from "./allocation"
export {
  borrowAssetDetailPath,
  borrowMarketDetailPath,
  normalizeBorrowAssetRouteId,
  normalizeBorrowMarketRouteId,
} from "@sandbox/app/lib/borrow-routes"
export { HOME_POOL_TO_MARKET_ID as HOME_POOL_ID_MAP } from "@sandbox/app/lib/borrow-system/mock"

/**
 * Returns the detail view model for a pool id.
 *
 * Accepts:
 * - Catalog ids (e.g. `uni-v3-bluechip-weth-usdc`)
 * - Home-page ids (`eth-usdc`, `wbtc-eth`, `usdc-usdt`)
 * - `null`/unknown → `null` (caller should render `notFound()`).
 */
export function getPoolDetail(id: string): PoolDetail | null {
  return resolvePoolDetailFromState(detailState, detailWalletId, normalizeBorrowMarketRouteId(id))
}

/** Returns every (id, detail) that can be rendered. Used for warm-up / tests. */
export function listAllPoolDetails(): PoolDetail[] {
  return detailPoolRows
    .map((row) => resolvePoolDetailFromState(detailState, detailWalletId, row.id))
    .filter((detail): detail is PoolDetail => detail !== null)
}

/** Returns the detail view-model for a borrowable asset id. */
export function getAssetDetail(id: string): AssetDetail | null {
  return resolveAssetDetailFromState(normalizeBorrowAssetRouteId(id))
}

export function listAllAssetDetails(): AssetDetail[] {
  return detailAssets
    .map((asset) => resolveAssetDetailFromState(asset.id))
    .filter((detail): detail is AssetDetail => detail !== null)
}

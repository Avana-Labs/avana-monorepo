/**
 * Public types and helpers of the borrow / lend detail pages. UI imports from this module only;
 * the server builders that fill a page from services/convex live in `./convex-detail.ts`.
 */

export type { PoolDetail, AssetDetail } from "./types"
export type {
  AboutCard,
  QuickStat,
  RiskAssessment,
  RiskLevel,
  RiskModuleFactor,
  Series,
  TimeRangeId,
  TxHistoryRow,
} from "./types"
export {
  formatPct,
  riskLevelFromBps,
  riskLevelLabel,
  riskPremiumBpsOf,
  riskScoreFromBps,
} from "./allocation"
export {
  borrowMarketDetailPath,
} from "@/app/lib/borrow-routes"

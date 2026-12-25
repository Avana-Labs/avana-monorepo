// IMPORTANT: this barrel must stay recharts-FREE. Many engine/lib modules (chart-feeds,
// read-model, detail types, portfolio mappers) import only the lightweight utils/types below,
// and they sit on the app-entry (`/` Express) critical path. Re-exporting the recharts chart
// components here dragged all of recharts (~384KB) onto that path because barrels defeat
// tree-shaking. Import the chart components DIRECTLY from their files instead:
//   HeroAreaChart   → "@sandbox/app/components/charts/hero-area-chart"
//   MarketHeroChart → "@sandbox/app/components/charts/market-hero-chart"
//   HeroChartSection→ "@sandbox/app/components/charts/hero-chart-section"
export {
  buildRangeData,
  CHART_RANGE_LABELS,
} from "./chart-data"
export { formatChartPointLabel, formatChartValue } from "./format"
export type { ChartFeed, ChartPoint, ChartRangeData, ChartRangeOption, ChartValueFormat } from "@/app/components/charts/types"

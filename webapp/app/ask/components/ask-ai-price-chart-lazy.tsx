"use client"

import dynamic from "next/dynamic"
import { ChartSkeleton } from "@/app/components/charts/chart-skeleton"
import type { AskAIPriceChartData } from "./ask-ai-price-chart"

/** The chart's code loads with the first answer that has one, never with the Ask AI page. */
export const LazyAskAIPriceChart = dynamic(() => import("./ask-ai-price-chart").then((mod) => mod.AskAIPriceChart), {
  ssr: false,
  loading: () => (
    <div aria-hidden className="relative h-[300px] w-full">
      <ChartSkeleton />
    </div>
  ),
})

/** A `price_chart` widget with at least one series: what the chart draws. */
export function isPriceChartWidget(value: unknown): value is AskAIPriceChartData {
  const record = value as { type?: unknown; series?: unknown } | null
  return Boolean(record) && record!.type === "price_chart" && Array.isArray(record!.series) && record!.series.length > 0
}

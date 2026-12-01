import type { DataSourceMode } from "@sandbox/app/lib/data/core/source-runtime"
import { shouldUseMockDataSource } from "@sandbox/app/lib/test-mode"

export function resolveDataSourceMode(): DataSourceMode {
  return shouldUseMockDataSource() ? "mock" : "live"
}

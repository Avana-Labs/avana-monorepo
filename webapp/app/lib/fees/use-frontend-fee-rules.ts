import { useSyncExternalStore } from "react"
import { frontendFeeRules, subscribeFrontendFeeRules, type FeeRules } from "@/app/lib/fees/front-end-fee"

export function useFrontendFeeRules(): FeeRules {
  return useSyncExternalStore(subscribeFrontendFeeRules, frontendFeeRules, frontendFeeRules)
}

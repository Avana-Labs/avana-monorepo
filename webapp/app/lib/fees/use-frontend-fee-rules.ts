import { useSyncExternalStore } from "react"
import { frontendFeeRules, subscribeFrontendFeeRules, type FeeRules } from "@/app/lib/fees/front-end-fee"

/**
 * The fee rules in force; re-renders when they load or change. Kept apart from `front-end-fee-sync`, which imports the
 * Convex client, so the action cards on the guest home page do not pull Convex into its first load.
 */
export function useFrontendFeeRules(): FeeRules {
  return useSyncExternalStore(subscribeFrontendFeeRules, frontendFeeRules, frontendFeeRules)
}

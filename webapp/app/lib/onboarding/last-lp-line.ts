import { useSyncExternalStore } from "react"
import { DEX_SOURCES } from "./dex-sources"

/**
 * The line a wallet reads when it goes into the app while its last LP positions are still on their way: on the
 * onboarding's done screen, then on the funding toast in the app until they land.
 */

/** Who the line greets: the wallet's saved name and the DEXs it said it uses. */
export type LpGreeting = { name?: string; dexSources?: readonly string[] }

/** The DEX whose positions the faucet sends. The line names it only for a wallet that picked it, so it stays true. */
const GRANT_DEX = "uniswap"

/** By name and DEX for a wallet that gave both, plain otherwise. `t` translates; the name and the DEX are filled in. */
export function lastLpLine(t: (key: string) => string, greeting: LpGreeting | null | undefined): string {
  const name = greeting?.name?.trim()
  const dex = greeting?.dexSources?.includes(GRANT_DEX) ? DEX_SOURCES.find((entry) => entry.id === GRANT_DEX)?.label : undefined
  if (!name || !dex) return t("One more second, your last LP is on its way.")
  return t("Spoken like an LP, {name}. Your last {dex} position is on its way.").replace("{name}", name).replace("{dex}", dex)
}

// The greeting of the wallet that left the onboarding with LPs still coming, for the toast in the app. In memory: after
// a reload the toast says the plain "Sending test funds to your wallet…" again.
let remembered: LpGreeting | null = null
const listeners = new Set<() => void>()

export function rememberLpGreeting(greeting: LpGreeting | null) {
  remembered = greeting
  for (const listener of [...listeners]) listener()
}

/** The remembered greeting, or null when the wallet did not come from the onboarding on this page load. */
export function useLpGreeting(): LpGreeting | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => remembered,
    () => null,
  )
}

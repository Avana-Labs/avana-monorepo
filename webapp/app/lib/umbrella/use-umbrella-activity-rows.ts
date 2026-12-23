"use client"

import { useMemo } from "react"
import { useQueries } from "convex/react"
import { makeFunctionReference } from "convex/server"
import { isAddress } from "viem"
import { api } from "@/convex/_generated/api"
import { useIntentTokenHints } from "@/app/lib/activity/intent-token-hints"
import {
  mapUmbrellaActivityRows,
  type DetailTransactionRow,
  type UmbrellaIntentItem,
  type UmbrellaSandboxItem,
} from "@/app/lib/detail-page/transaction-history"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { SANDBOX_WALLET_ADDRESS } from "@/app/lib/sandbox-mode/identity"
import { useSiweToken } from "@/app/lib/siwe/use-siwe-auth"

/** The Sandbox wallet's own actions, Umbrella's among them (the read Portfolio's Activity makes, so one subscription). */
const sandboxActivityRef = makeFunctionReference<"query">("sandbox/transactions:getActivity")

export type UmbrellaActivityTarget = {
  marketId: string
  assetSymbol: string
  priceUsd?: number
  walletAddress?: string
}

const NO_ROWS: DetailTransactionRow[] = []

/**
 * The wallet's Umbrella stakes, cooldowns, unstakes and claims on one asset, as its Earn page's Activity History rows
 * (`mapUmbrellaActivityRows`). Needs a Convex client above it (the table's SiweConvexProvider); pass null to read
 * nothing. A read that fails (a wallet not signed in yet, a deployment without the query) reads as no rows: it never
 * takes the page down, which is why this reads with `useQueries` (errors returned, not thrown).
 */
export function useUmbrellaActivityRows(target: UmbrellaActivityTarget | null): DetailTransactionRow[] {
  const sandbox = useIsSandbox()
  const signedWallet = useSiweToken()?.wallet
  const chainWallet = !sandbox && signedWallet && isAddress(signedWallet, { strict: false }) ? signedWallet : null
  const hints = useIntentTokenHints()
  const { language } = useTranslation()

  const enabled = target !== null
  const queries = useMemo((): Parameters<typeof useQueries>[0] => {
    if (!enabled) return {}
    if (sandbox) {
      return { sandbox: { query: sandboxActivityRef, args: { wallet: SANDBOX_WALLET_ADDRESS, limit: 200 } } }
    }
    // The same read (and limit) as the Activity list's in-flight rows, so the page opens no second subscription.
    return chainWallet ? { intents: { query: api.intents.listForWallet, args: { wallet: chainWallet, limit: 100 } } } : {}
  }, [chainWallet, enabled, sandbox])
  const results = useQueries(queries) as Record<string, unknown>

  const sandboxItems = Array.isArray(results.sandbox) ? (results.sandbox as UmbrellaSandboxItem[]) : undefined
  const intents = Array.isArray(results.intents) ? (results.intents as UmbrellaIntentItem[]) : undefined
  const marketId = target?.marketId
  const assetSymbol = target?.assetSymbol
  const priceUsd = target?.priceUsd
  const walletAddress = target?.walletAddress

  return useMemo(() => {
    if (!marketId || !assetSymbol || (!sandboxItems && !intents)) return NO_ROWS
    return mapUmbrellaActivityRows({
      sandboxItems,
      intents,
      hints,
      marketId,
      assetSymbol,
      priceUsd,
      walletAddress: walletAddress ?? (sandbox ? SANDBOX_WALLET_ADDRESS : (chainWallet ?? undefined)),
      language,
    })
  }, [assetSymbol, chainWallet, hints, intents, language, marketId, priceUsd, sandbox, sandboxItems, walletAddress])
}

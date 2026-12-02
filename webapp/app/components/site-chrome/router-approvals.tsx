"use client"

import { useEffect, useMemo, useState } from "react"
import type { Address } from "viem"
import { api } from "@/convex/_generated/api"
import { useSharedQuery } from "@/app/lib/convex/shared-client-query"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { chainIds } from "@/app/lib/chains"
import { useActiveChainKey } from "@/app/lib/web3/active-chain"
import type { RouterAddresses } from "@/app/lib/routers/router-addresses"
import { readRouterAllowances, revokeRouterAllowance, type RouterAllowance } from "@/app/lib/routers/router-allowances"
import { isUserRejection } from "@/app/lib/routers/user-rejection"

const ROUTER_LABELS = { borrow: "Borrow router", action: "Action router" } as const

type Catalog = {
  markets: readonly { chainId: number; tokens: readonly string[] }[]
  debtReserves: readonly { chainId: number; asset: string }[]
}

const rowKey = (row: Pick<RouterAllowance, "token" | "spender">) => `${row.token.toLowerCase()}:${row.spender.toLowerCase()}`

/**
 * Settings → Transactions, with One approval per token off: the allowances the wallet still gives the Avana routers on
 * the selected network, each with Revoke. Nothing is read until Check is pressed; the tokens are the listed markets'
 * pool tokens and debt assets, the ones a router pull can have been approved for.
 */
export function RouterApprovals({ wallet }: { wallet: Address }) {
  const { t } = useTranslation()
  const chainId = chainIds()[useActiveChainKey()]
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<RouterAllowance[] | null>(null)
  const [status, setStatus] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const routerList = useSharedQuery(api.deployments.routers, open ? {} : "skip") as readonly RouterAddresses[] | null | undefined
  const catalog = useSharedQuery(api.wallet.positions.borrowCatalog, open ? {} : "skip") as Catalog | null | undefined
  const routers = routerList?.find((entry) => entry.chainId === chainId) ?? null
  const tokens = useMemo(
    () =>
      catalog
        ? [
            ...catalog.markets.filter((m) => m.chainId === chainId).flatMap((m) => m.tokens),
            ...catalog.debtReserves.filter((r) => r.chainId === chainId).map((r) => r.asset),
          ].filter((token): token is Address => /^0x[0-9a-fA-F]{40}$/.test(token))
        : null,
    [catalog, chainId],
  )

  useEffect(() => {
    if (!open) return
    if (routerList !== undefined && !routers) {
      setRows([])
      return
    }
    if (!routers || !tokens) return
    let live = true
    setRows(null)
    void (async () => {
      try {
        const [{ chainPublicClient }, { viemRouterChain }] = await Promise.all([
          import("@/app/lib/chain/public-client"),
          import("@/app/lib/borrow-system/chain-execution-viem"),
        ])
        const client = chainPublicClient(chainId)
        if (!client) throw new Error("no client")
        const found = await readRouterAllowances({ read: viemRouterChain(client).readContract, owner: wallet, routers, tokens })
        if (live) setRows(found)
      } catch {
        if (live) setStatus(t("Could not read approvals."))
      }
    })()
    return () => {
      live = false
    }
  }, [chainId, open, routerList, routers, t, tokens, wallet])

  const revoke = async (row: RouterAllowance) => {
    if (busy) return
    setBusy(rowKey(row))
    setStatus("")
    try {
      const [{ chainPublicClient }, { connectedBorrowWallet, viemRouterChain }] = await Promise.all([
        import("@/app/lib/chain/public-client"),
        import("@/app/lib/borrow-system/chain-execution-viem"),
      ])
      const signer = await connectedBorrowWallet(row.chainId)
      if (signer?.account.toLowerCase() !== wallet.toLowerCase()) throw new Error(t("Connect this wallet on this network."))
      const client = chainPublicClient(row.chainId)
      if (!client) throw new Error(t("This network is not available."))
      await revokeRouterAllowance({ chain: viemRouterChain(client), wallet: signer, token: row.token, spender: row.spender })
      setRows((current) => current?.filter((r) => rowKey(r) !== rowKey(row)) ?? null)
      setStatus(t("Approval revoked."))
    } catch (error) {
      setStatus(isUserRejection(error) ? t("You rejected the transaction.") : error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="px-3 py-1">
      <div className="flex min-h-9 items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="mb-0 text-[13px] text-muted-foreground">{t("Router approvals")}</p>
          <p className="mb-0 mt-0.5 text-[11px] leading-snug text-muted-foreground/80">{t("Not needed while this setting is off.")}</p>
        </div>
        {open ? null : (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="h-7 shrink-0 rounded-md border border-border px-2.5 text-[12px] text-foreground hover:bg-hover"
          >
            {t("Check")}
          </button>
        )}
      </div>
      {open ? (
        rows === null ? (
          <p className="mb-0 py-1 text-[12px] text-muted-foreground">{t("Loading…")}</p>
        ) : rows.length === 0 ? (
          <p className="mb-0 py-1 text-[12px] text-muted-foreground">{t("None on this network.")}</p>
        ) : (
          <ul className="mb-0 space-y-1 py-1">
            {rows.map((row) => (
              <li key={rowKey(row)} className="flex items-center justify-between gap-3 text-[12px]">
                <span className="min-w-0 truncate text-foreground">
                  {row.symbol} <span className="text-muted-foreground">· {t(ROUTER_LABELS[row.router])}</span>
                </span>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void revoke(row)}
                  className="h-7 shrink-0 rounded-md border border-border px-2.5 text-destructive hover:bg-hover disabled:opacity-60"
                >
                  {busy === rowKey(row) ? t("Revoking…") : t("Revoke")}
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
      {status ? (
        <p role="status" className="mb-0 pb-1 text-[12px] text-muted-foreground">
          {status}
        </p>
      ) : null}
    </div>
  )
}

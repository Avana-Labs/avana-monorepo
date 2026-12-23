"use client"

import { useEffect, useState } from "react"
import type { Address } from "viem"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { chainIds } from "@/app/lib/chains"
import { useActiveChainKey } from "@/app/lib/web3/active-chain"
import { revokeRouterAllowance, type RouterAllowance } from "@/app/lib/routers/router-allowances"
import { cachedRouterApprovals, loadRouterApprovals, setCachedRouterApprovals } from "@/app/lib/routers/router-approvals-cache"
import { isUserRejection } from "@/app/lib/routers/user-rejection"

const ROUTER_LABELS = { borrow: "Borrow router", action: "Action router" } as const

const rowKey = (row: Pick<RouterAllowance, "token" | "spender">) => `${row.token.toLowerCase()}:${row.spender.toLowerCase()}`

/**
 * Settings → Transactions, with Exact approvals (oneApprovalPerToken) off: the allowances the wallet still gives the Avana routers on
 * the selected network, each with Revoke. The header reads them once per wallet and network when the page is idle
 * (router-approvals-cache), so the list shows at once; without that read, Check reads them. The tokens are the listed
 * markets' pool tokens and debt assets, the ones a router pull can have been approved for.
 */
export function RouterApprovals({ wallet }: { wallet: Address }) {
  const { t } = useTranslation()
  const chainId = chainIds()[useActiveChainKey()]
  // Open from the start when the idle read already has this wallet's rows: no Check press, no loading line.
  const [open, setOpen] = useState(() => cachedRouterApprovals(wallet, chainId) !== undefined)
  const key = `${wallet.toLowerCase()}:${chainId}`
  const [read, setRead] = useState<{ key: string; rows: RouterAllowance[] } | null>(null)
  const [status, setStatus] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  // Rows the header already read once the page was idle show at once; otherwise this wallet's own read fills them.
  const rows = read?.key === key ? read.rows : (cachedRouterApprovals(wallet, chainId) ?? null)

  useEffect(() => {
    if (!open) return
    let live = true
    loadRouterApprovals(wallet, chainId).then(
      (found) => {
        if (live) setRead({ key: `${wallet.toLowerCase()}:${chainId}`, rows: found })
      },
      () => {
        if (live) setStatus(t("Could not read approvals."))
      },
    )
    return () => {
      live = false
    }
  }, [chainId, open, t, wallet])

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
      const remaining = (rows ?? []).filter((r) => rowKey(r) !== rowKey(row))
      setCachedRouterApprovals(wallet, row.chainId, remaining)
      setRead({ key: `${wallet.toLowerCase()}:${row.chainId}`, rows: remaining })
      setStatus(t("Approval revoked."))
    } catch (error) {
      setStatus(isUserRejection(error) ? t("You rejected the transaction.") : error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  // The line under the label carries the read's result or the last revoke's outcome, so the row stays 2 lines.
  const hint =
    status ||
    (open && rows === null ? t("Loading…") : open && rows?.length === 0 ? t("None on this network.") : t("Not needed now"))

  return (
    <div className="px-3 py-1">
      <div className="flex min-h-9 items-center justify-between gap-3">
        <div className="min-w-0">
          {/* A label and one short line, each cut to one line: a Settings row never stacks 3 lines. */}
          <p className="mb-0 truncate text-[13px] text-muted-foreground">{t("Router approvals")}</p>
          <p role="status" className="mb-0 mt-0.5 truncate text-[11px] leading-snug text-muted-foreground/80">
            {hint}
          </p>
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
      {open && rows !== null && rows.length > 0 ? (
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
      ) : null}
    </div>
  )
}

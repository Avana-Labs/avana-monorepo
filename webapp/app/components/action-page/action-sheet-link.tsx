"use client"

import { useLayoutEffect, useState, type ComponentProps, type MouseEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { actionOfHref, resolveActionCloseHref, type ActionRef } from "@/app/lib/action-system/contracts"
import { resolveActionLink } from "@/app/lib/action-system/action-links"
import { addressNetworkOfMode } from "@/app/lib/market-address/book"
import { currentNetworkMode } from "@/app/lib/network-mode/client"
import { ActionInSheetContext } from "@/app/components/action-page/action-page-shell"
import { Dialog } from "@/components/ui/dialog"
import { SheetContent } from "@/components/ui/sheet"

type ActionPageClientType = typeof import("@/app/components/action-page/action-page-client").ActionPageClient

let loadedClient: ActionPageClientType | null = null
let loadingClient: Promise<ActionPageClientType> | null = null
function loadActionPageClient(): Promise<ActionPageClientType> {
  loadingClient ??= import("@/app/components/action-page/action-page-client").then(
    (mod) => (loadedClient = mod.ActionPageClient),
    (error: unknown) => {
      loadingClient = null
      throw error
    },
  )
  return loadingClient
}

type ParsedAction = ActionRef & { query: URLSearchParams }

/** The action a link opens and the params it opens with: a readable address's pool and what its link carries, or an old link's query. */
export function parseActionHref(href: string): ParsedAction | null {
  const readable = resolveActionLink(href, addressNetworkOfMode(currentNetworkMode()) ?? "sepolia")
  if (readable) return { product: readable.product, kind: readable.kind, query: readable.query }
  const action = actionOfHref(href)
  return action && { ...action, query: new URL(href, "https://avana.local").searchParams }
}

const isPhone = () => typeof window.matchMedia === "function" && !window.matchMedia("(min-width: 768px)").matches

export function ActionSheetLink({
  href,
  onClick,
  onTouchStart,
  onPointerEnter,
  onFocus,
  ...props
}: ComponentProps<typeof Link> & { href: string }) {
  const router = useRouter()
  const [open, setOpen] = useState<ParsedAction | null>(null)
  const [visible, setVisible] = useState(false)
  const [Client, setClient] = useState<ActionPageClientType | null>(() => loadedClient)
  useLayoutEffect(() => () => setVisible(false), [])
  const warm = () => {
    if (!loadedClient && isPhone() && parseActionHref(href)) void loadActionPageClient().catch(() => undefined)
  }
  const show = (action: ParsedAction, client: ActionPageClientType) => {
    setClient(() => client)
    setOpen(action)
    setVisible(true)
  }
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event)
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
    if (!isPhone()) return
    const action = parseActionHref(href)
    if (!action) return
    event.preventDefault()
    if (loadedClient) {
      show(action, loadedClient)
      return
    }
    loadActionPageClient().then(
      (client) => show(action, client),
      () => router.push(href),
    )
  }
  const get = (key: string) => open?.query.get(key) ?? undefined
  const closeOnLink = (event: MouseEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null
    const linkHref = link?.getAttribute("href")
    if (!link || !linkHref || (link.getAttribute("target") ?? "_self") !== "_self") return
    if (isPhone() && parseActionHref(linkHref)) return
    setVisible(false)
  }
  return (
    <>
      <Link
        href={href}
        onClick={handleClick}
        onTouchStart={(event) => {
          onTouchStart?.(event)
          warm()
        }}
        onPointerEnter={(event) => {
          onPointerEnter?.(event)
          warm()
        }}
        onFocus={(event) => {
          onFocus?.(event)
          warm()
        }}
        {...props}
      />
      {open && Client ? (
        <Dialog open={visible} onOpenChange={setVisible}>
          <SheetContent title={open.kind} data-testid="action-sheet" onClick={closeOnLink}>
            <ActionInSheetContext.Provider value>
              <Client
                product={open.product}
                kind={open.kind}
                closeHref={resolveActionCloseHref(open.product, get("return"))}
                initialAssetId={get("asset")}
                initialMarketId={get("market")}
                initialAmount={get("amount")}
                initialPositionId={get("position")}
                initialDebtId={get("debt")}
                initialLeverage={get("leverage")}
              />
            </ActionInSheetContext.Provider>
          </SheetContent>
        </Dialog>
      ) : null}
    </>
  )
}

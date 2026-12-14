"use client"

import { useState, type ComponentProps, type MouseEvent } from "react"
import Link from "next/link"
import dynamic from "next/dynamic"
import { isValidAction, resolveActionCloseHref, type ActionKind, type ActionProduct } from "@/app/lib/action-system/contracts"
import { Dialog } from "@/components/ui/dialog"
import { SheetContent } from "@/components/ui/sheet"

/** The page shell drops its full height, top padding, side padding and Close inside a sheet (as Ask AI's cards do). */
export const ACTION_IN_SHEET_CLASS =
  "[&_[data-testid=action-page-close-row]]:hidden [&_[data-testid=action-page-shell]]:!min-h-0 [&_[data-testid=action-page-shell]]:!px-0 [&_[data-testid=action-page-shell]]:!pt-0 [&_[data-testid=action-page-shell]]:bg-transparent [&_[data-testid=action-page-shell]>header]:hidden [&_[data-testid=action-page-shell]_h1]:hidden [&_[data-testid=action-page-shell]_div:has(>h1:only-child)]:hidden"

// Loaded on the first tap, so the portfolio's bundle does not carry every action form.
const ActionPageClient = dynamic(() => import("@/app/components/action-page/action-page-client").then((mod) => mod.ActionPageClient), {
  ssr: false,
})

type ParsedAction = { product: ActionProduct; kind: ActionKind; query: URLSearchParams }

/** `/actions/{product}/{kind}?…` → the action and its query; anything else → null. */
export function parseActionHref(href: string): ParsedAction | null {
  const url = new URL(href, "https://avana.local")
  const match = /^\/actions\/([^/]+)\/([^/]+)\/?$/.exec(url.pathname)
  if (!match) return null
  const [, product, kind] = match
  if (!isValidAction(product as ActionProduct, kind as ActionKind)) return null
  return { product: product as ActionProduct, kind: kind as ActionKind, query: url.searchParams }
}

/**
 * A link to an action page. On phones (below md) a tap opens the action's own form in the app's bottom sheet instead
 * of leaving the page; on desktop, and for any other link, it navigates as usual.
 */
export function ActionSheetLink({ href, onClick, ...props }: ComponentProps<typeof Link> & { href: string }) {
  const [open, setOpen] = useState<ParsedAction | null>(null)
  // Kept after close so the sheet plays its slide-out before it unmounts.
  const [visible, setVisible] = useState(false)
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event)
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
    if (typeof window.matchMedia !== "function" || window.matchMedia("(min-width: 768px)").matches) return
    const action = parseActionHref(href)
    if (!action) return
    event.preventDefault()
    setOpen(action)
    setVisible(true)
  }
  const get = (key: string) => open?.query.get(key) ?? undefined
  return (
    <>
      <Link href={href} onClick={handleClick} {...props} />
      {open ? (
        <Dialog open={visible} onOpenChange={setVisible}>
          <SheetContent title={open.kind} className={ACTION_IN_SHEET_CLASS} data-testid="action-sheet">
            <ActionPageClient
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
          </SheetContent>
        </Dialog>
      ) : null}
    </>
  )
}

"use client"

import { useLayoutEffect, useState, type ComponentProps, type MouseEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { actionOfHref, resolveActionCloseHref, type ActionRef } from "@/app/lib/action-system/contracts"
import { ActionInSheetContext } from "@/app/components/action-page/action-page-shell"
import { Dialog } from "@/components/ui/dialog"
import { SheetContent } from "@/components/ui/sheet"

type ActionPageClientType = typeof import("@/app/components/action-page/action-page-client").ActionPageClient

// Loaded on the first touch of an action link, so the portfolio's bundle does not carry every action form. The sheet
// opens only once the form is here: opened before it, the sheet slid up empty and then grew to the form.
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

/** `/actions/{word}?…` → the action and its query; anything else → null. */
export function parseActionHref(href: string): ParsedAction | null {
  const action = actionOfHref(href)
  return action && { ...action, query: new URL(href, "https://avana.local").searchParams }
}

const isPhone = () => typeof window.matchMedia === "function" && !window.matchMedia("(min-width: 768px)").matches

/**
 * A link to an action page. On phones (below md) a tap opens the action's own form in the app's bottom sheet instead
 * of leaving the page; on desktop, and for any other link, it navigates as usual. The form's code starts loading at the
 * first touch, and the sheet opens with the form in it, in one motion at its final height.
 */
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
  // Kept after close so the sheet plays its slide-out before it unmounts.
  const [visible, setVisible] = useState(false)
  const [Client, setClient] = useState<ActionPageClientType | null>(() => loadedClient)
  // The page stays mounted while hidden: a sheet left open by a link inside it ("Swap for AAVE") was still over the
  // page on the way back. It closes when the page is hidden.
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
    // The form could not load: go to its page instead.
    loadActionPageClient().then(
      (client) => show(action, client),
      () => router.push(href),
    )
  }
  const get = (key: string) => open?.query.get(key) ?? undefined
  // A link followed from inside the sheet closes it with the tap. An action link on a phone opens its own sheet, and a
  // link to a new tab leaves this page as it is, so both keep it open.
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

"use client"

import { usePathname, useSearchParams } from "next/navigation"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { ActionLoadingPanel, LoopLoadingPanel } from "@/app/components/action-page/action-session-loading"
import type { ActionKind, ActionProduct } from "@/app/lib/action-system/contracts"
import { getActionDescriptor, resolveActionCloseHref } from "@/app/lib/action-system/contracts"
import { actionOfPageWord } from "@/app/lib/action-system/action-words"

/** An action page before its form: its title, the amount card and the button, where the form will be. */
export function ActionLinkReading({ product, kind, closeHref }: { product: ActionProduct; kind: ActionKind; closeHref: string }) {
  const descriptor = getActionDescriptor(product, kind)
  return (
    <div aria-busy="true" data-testid="action-link-reading">
      <ActionPageShell title={descriptor.title} closeHref={closeHref} mode="page" flowHeaderStage="configure">
        {product === "loop" ? (
          <LoopLoadingPanel kind={kind === "deleverage" || kind === "close" ? kind : "loop"} page />
        ) : (
          <ActionLoadingPanel label={descriptor.primaryVerb} page />
        )}
      </ActionPageShell>
    </div>
  )
}

/**
 * The action an address names with `?action=<word>` on a market page's path, or null. An action's address shares its
 * market page's path, so a frame drawn for the path alone (the market page's loading frame) asks this first and draws the
 * action's frame in its place: the market page never shows on the way to an action.
 */
export function useAddressedAction(): { product: ActionProduct; kind: ActionKind; closeHref: string } | null {
  const pathname = usePathname() ?? ""
  const search = useSearchParams()
  const word = search?.get("action")
  if (!word) return null
  const action = actionOfPageWord(pathname.split("/")[1] ?? "", word)
  return action ? { ...action, closeHref: resolveActionCloseHref(action.product, search?.get("return") ?? undefined) } : null
}
